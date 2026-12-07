// Live quotes for every registry stock token, fetched once on the server and cached, so visitors never call the
// free market APIs themselves (one refresh serves everyone, however many open the page).
// Each field (price, 24h change, liquidity, volume) comes from the first source that has it:
//   1. DexScreener, the deepest pair whose base token is the stock token;
//   2. GeckoTerminal, the token's price and the 24h change of its deepest top pool (only when the token is that
//      pool's base, otherwise the change would be of another asset);
//   3. the last value a source gave, up to MAX_AGE old, flagged stale with its time.
// Nothing is invented: a field no source has stays null.
import registry from '../shared/stock-registry.json' with { type: 'json' };
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const DEX = { '501': 'solana', '56': 'bsc', '8453': 'base', '1': 'ethereum', '4663': 'robinhood', '99901': 'elysium' };
const GECKO = { ...DEX, '1': 'eth' };
// Both APIs take at most 30 addresses per call, and DexScreener answers with at most 30 pairs whatever was asked.
const BATCH = 30;
const PAIR_CAP = 30;
const REFRESH = 60_000;
const MAX_AGE = 12 * 3_600_000;
// GeckoTerminal allows ~30 calls a minute per IP, shared with Spot discovery, so a refresh makes at most this many
// calls (gaps left over wait for the next refresh, the last good value covering them meanwhile) ...
const GECKO_PER_REFRESH = 3;
// ... and a token it could not fill either (most often a registry token with no pool at all) rests this long.
const GECKO_MISS_TTL = 6 * 3_600_000;
const FIELDS = ['price', 'change', 'liquidity', 'volume'];
const FILE = new URL('../.cache/stock-quotes.json', import.meta.url);

export const quoteKey = (chain, address) => `${chain}:${chain === '501' ? address : String(address).toLowerCase()}`;
const number = value => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const fetcher = (...args) => globalThis.fetch(...args); // read at call time: api-gate wraps fetch after import

/** DexScreener quotes keyed by token. A full answer may have cut a token's deepest pair off, so it is asked again
 *  in halves until every answer is below the cap. `stats.dex` counts the calls. */
export async function dexQuotes(chain, addresses, get = fetcher, stats = { dex: 0 }) {
  stats.dex++;
  const response = await get(`https://api.dexscreener.com/tokens/v1/${DEX[chain]}/${addresses.join(',')}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`dexscreener ${response.status}`);
  const pairs = await response.json();
  if (!Array.isArray(pairs)) throw new Error('dexscreener answer');
  const quotes = {};
  const keep = (key, quote) => { if (!quotes[key] || quotes[key].liquidity < quote.liquidity) quotes[key] = quote; };
  for (const pair of pairs) {
    const price = number(pair.priceUsd);
    if (price == null || !pair.baseToken?.address) continue;
    keep(quoteKey(chain, pair.baseToken.address), { price, change: number(pair.priceChange?.h24), liquidity: number(pair.liquidity?.usd), volume: number(pair.volume?.h24) });
  }
  if (pairs.length >= PAIR_CAP && addresses.length > 1) {
    const half = Math.ceil(addresses.length / 2);
    for (const part of [addresses.slice(0, half), addresses.slice(half)]) {
      // A failed half keeps what the full answer had for it.
      const more = await dexQuotes(chain, part, get, stats).catch(() => ({}));
      for (const [key, quote] of Object.entries(more)) keep(key, quote);
    }
  }
  return quotes;
}

/** GeckoTerminal quotes keyed by token, the 24h change from the deepest top pool the token is the base of. */
export async function geckoQuotes(chain, addresses, get = fetcher, stats = { gecko: 0 }) {
  stats.gecko++;
  const response = await get(`https://api.geckoterminal.com/api/v2/networks/${GECKO[chain]}/tokens/multi/${addresses.join(',')}?include=top_pools`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`geckoterminal ${response.status}`);
  const body = await response.json();
  const pools = new Map((body.included ?? []).filter(item => item.type === 'pool').map(pool => [pool.id, pool]));
  const quotes = {};
  for (const token of body.data ?? []) {
    const price = number(token.attributes?.price_usd);
    if (price == null) continue;
    const own = (token.relationships?.top_pools?.data ?? [])
      .map(ref => pools.get(ref.id))
      .filter(pool => pool && pool.relationships?.base_token?.data?.id === token.id)
      .sort((a, b) => (number(b.attributes?.reserve_in_usd) ?? 0) - (number(a.attributes?.reserve_in_usd) ?? 0));
    quotes[quoteKey(chain, token.attributes.address)] = {
      price,
      change: number(own[0]?.attributes?.price_change_percentage?.h24),
      liquidity: number(token.attributes.total_reserve_in_usd),
      volume: number(token.attributes.volume_usd?.h24),
    };
  }
  return quotes;
}

/** Registry addresses per chain. */
export function tokensByChain(stocks = registry) {
  const chains = {};
  for (const stock of stocks) for (const token of stock.tokens) if (DEX[token.chain]) (chains[token.chain] ??= []).push(token.address);
  return chains;
}

const batches = list => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH));

/**
 * One refresh of every token. `previous` is the last result ({quotes, geckoMiss}); its values fill what no source
 * has now. Calls run one at a time so they never fill the rate gate's queue.
 */
export async function refreshQuotes({ stocks = registry, get = fetcher, previous = {}, now = Date.now(), geckoBudget = GECKO_PER_REFRESH } = {}) {
  const stats = { dex: 0, gecko: 0, dexFailed: 0, geckoFailed: 0 };
  const geckoMiss = Object.fromEntries(Object.entries(previous.geckoMiss ?? {}).filter(([, at]) => at > now - GECKO_MISS_TTL));
  const chains = tokensByChain(stocks);
  const dex = {};
  // Who still needs GeckoTerminal, most urgent first: DexScreener failed, then a field it lacked, then no pair.
  const wants = [[], [], []];
  for (const [chain, addresses] of Object.entries(chains)) {
    for (const batch of batches(addresses)) {
      const answer = await dexQuotes(chain, batch, get, stats).catch(() => { stats.dexFailed++; return null; });
      for (const address of batch) {
        const key = quoteKey(chain, address);
        const quote = answer?.[key];
        if (quote) dex[key] = quote;
        if (quote && FIELDS.every(field => quote[field] != null)) continue;
        if (answer && key in geckoMiss) continue;
        wants[!answer ? 0 : quote ? 1 : 2].push({ chain, address, key });
      }
    }
  }
  const gecko = {};
  let calls = 0;
  for (const rank of wants) {
    for (const [chain] of Object.entries(chains)) {
      for (const batch of batches(rank.filter(item => item.chain === chain))) {
        if (calls >= geckoBudget) break;
        calls++;
        try {
          Object.assign(gecko, await geckoQuotes(chain, batch.map(item => item.address), get, stats));
          for (const { key } of batch) {
            const merged = [dex[key], gecko[key]].filter(Boolean);
            if (!FIELDS.every(field => merged.some(source => source[field] != null))) geckoMiss[key] = now;
          }
        } catch { stats.geckoFailed++; }
      }
    }
  }
  const quotes = {};
  const status = {};
  for (const [chain, addresses] of Object.entries(chains)) {
    let fresh = 0;
    let any = 0;
    for (const address of addresses) {
      const key = quoteKey(chain, address);
      const sources = [dex[key], gecko[key]].filter(Boolean);
      const old = previous.quotes?.[key];
      const quote = { at: now };
      let stale = false;
      for (const field of FIELDS) {
        const live = sources.find(source => source[field] != null);
        if (live) { quote[field] = live[field]; continue; }
        const oldAt = old?.times?.[field] ?? old?.at;
        if (old?.[field] != null && oldAt > now - MAX_AGE) { quote[field] = old[field]; stale = true; (quote.times ??= {})[field] = oldAt; }
        else quote[field] = null;
      }
      if (quote.price == null) continue;
      if (stale) quote.stale = true;
      if (sources.length) fresh++;
      any++;
      quotes[key] = quote;
    }
    status[chain] = fresh ? 'live' : any ? 'stale' : 'down';
  }
  return { observedAt: now, quotes, chains: status, stats, geckoMiss };
}

let state = null;
let running = null;

function load() {
  try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch { return null; }
}
function save(value) {
  try {
    mkdirSync(new URL('./', FILE), { recursive: true });
    writeFileSync(FILE + '.tmp', JSON.stringify(value));
    renameSync(FILE + '.tmp', FILE);
  } catch { /* the next refresh writes again */ }
}

async function refresh() {
  running ??= refreshQuotes({ previous: state ?? {} })
    .then(next => {
      state = next;
      save(next);
      const { dex, gecko, dexFailed, geckoFailed } = next.stats;
      console.log(`[stock-quotes] ${Object.keys(next.quotes).length} quotes, calls dex=${dex} gecko=${gecko}, failed dex=${dexFailed} gecko=${geckoFailed}`);
    })
    .catch(error => console.error('[stock-quotes]', error.message))
    .finally(() => { running = null; });
  return running;
}

/** Starts the refresh loop; the last saved result answers right away after a restart. */
export function startStockQuotes() {
  state = load();
  const loop = async () => { await refresh(); setTimeout(loop, REFRESH).unref(); };
  loop();
}

/** What the page receives. Waits for the first refresh when nothing is cached yet. */
export async function stockQuotes() {
  if (!state) await (running ?? refresh());
  if (!state) return null;
  const { observedAt, quotes, chains } = state;
  return { observedAt, quotes, chains };
}
