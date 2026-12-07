// Token page data from free sources (no OKX): chart candles and recent trades from GeckoTerminal's public pool API
// (pool = the token's most liquid DexScreener pair), Solana holder list from the configured RPC
// (getTokenLargestAccounts), token metadata from DexScreener + the chain. GeckoTerminal's free API allows ~30
// calls/min per IP, so calls go through one paced lane (1 per 2.2s), are cached, and pause on 429.
import {EVM_CHAINS, isEvm, dexscreenerNetwork, geckoNetwork} from '../shared/chains.mjs';
const norm = (chain, a) => isEvm(chain) ? String(a).toLowerCase() : String(a);

// ---- most liquid pool per token (DexScreener) ----------------------------------------------------------
const pairCache = new Map(), pairPending = new Map();
export const CURVE_PAIR = /^(pumpfun|fourmeme|four.meme|flap|flapsh|moonshot|launchlab|raydium-launchlab|meteora-dbc|dbc|believe|letsbonk|bonk|heaven|zora|pons|clanker-curve)$/i;
export async function bestPair(chain, address) {
 const key = chain + ':' + norm(chain, address), hit = pairCache.get(key);
 if (hit && Date.now() - hit.at < (hit.pair ? 600000 : 15000)) return hit.pair;
 if (pairPending.has(key)) return pairPending.get(key);
 const pending = lookupPair(chain,address,key).finally(() => pairPending.delete(key));
 pairPending.set(key,pending);
 return pending;
}

async function lookupPair(chain, address, key) {
 let pair = null;
 try {
  const pairs = await (await fetch(`https://api.dexscreener.com/token-pairs/v1/${dexscreenerNetwork(chain)}/${address}`, {signal: AbortSignal.timeout(8000), gatePriority: true})).json();
  // A DEX pool with liquidity beats a launchpad curve pair (dead after graduation, frozen price), whatever the order.
  const rank = p => (CURVE_PAIR.test(String(p.dexId || '')) ? 0 : 1e15) + (Number(p.liquidity?.usd) || 0);
  for (const p of Array.isArray(pairs) ? pairs : []) {
   if (norm(chain, p.baseToken?.address || '') !== norm(chain, address)) continue;
   if (!pair || rank(p) > rank(pair)) pair = p;
  }
 } catch { /* none */ }
 pairCache.set(key, {at: Date.now(), pair});
 if (pairCache.size > 5000) pairCache.delete(pairCache.keys().next().value);
 return pair;
}

// ---- GeckoTerminal paced lane ---------------------------------------------------------------------------
// Spacing, priority (the token page being viewed goes first) and 429 pauses are handled by api-gate.mjs for the whole
// process, so requests go straight to fetch; a gate refusal (synthetic 429) resolves null and the caller falls back.
async function gecko(path, priority = false) {
 const r = await fetch('https://api.geckoterminal.com/api/v2' + path, {signal: AbortSignal.timeout(15000), headers: {accept: 'application/json'}, gatePriority: priority});
 if (r.status === 429) throw Error('rate limited');
 return r.ok ? r.json() : null;
}
const geckoCache = new Map();
export async function cachedGecko(path, ttl, priority = false) {
 const hit = geckoCache.get(path);
 if (hit && Date.now() - hit.at < ttl) return hit.data;
 const stale = hit && hit.data != null && Date.now() - hit.at < 30 * 60_000;
 // Stale-while-revalidate: the paced lane can take many seconds, so a recent answer is served at once while a
 // refresh waits its turn (trades/candles of an open token page no longer stall behind other calls).
 if (hit?.pending) return stale ? hit.data : hit.pending;
 // Background refreshes of a cached answer do not take the priority lane: a token opened just now (cold miss) goes first.
 const pending = gecko(path, priority && !stale).then(data => { geckoCache.set(path, {at: Date.now(), data: data ?? hit?.data ?? null}); return data ?? hit?.data ?? null; })
  .catch(() => { if (hit?.data != null) geckoCache.set(path, {at: hit.at, data: hit.data}); else geckoCache.delete(path); return hit?.data ?? null; });
 geckoCache.set(path, {...hit, pending});
 if (geckoCache.size > 3000) geckoCache.delete(geckoCache.keys().next().value);
 if (stale) return hit.data;
 // Cold miss: answer within 5 s even when the lane is backed up (a request held for a minute ties up one of the
 // browser's 6 connections to the site); the call keeps its place and fills the cache for the page's next poll.
 return Promise.race([pending, new Promise(res => setTimeout(() => res(null), 5000))]);
}

// ---- trades -------------------------------------------------------------------------------------------
/** Recent trades in the page's Trade shape, newest first, or null. */
export async function freeTrades(chain, address) {
 const pair = await bestPair(chain, address);
 if (!pair?.pairAddress) return null;
 const body = await cachedGecko(`/networks/${geckoNetwork(chain)}/pools/${pair.pairAddress}/trades?token=${address}`, 15000, true);
 const rows = body?.data;
 if (!Array.isArray(rows) || !rows.length) return null;
 return rows.slice(0, 100).map(t => {
  const a = t.attributes || {}, buy = a.kind === 'buy';
  const amount = buy ? a.to_token_amount : a.from_token_amount, price = buy ? a.price_to_in_usd : a.price_from_in_usd;
  return {id: t.id, type: buy ? 'buy' : 'sell', price: String(price ?? ''), volume: String(a.volume_in_usd ?? ''), time: String(Date.parse(a.block_timestamp) || ''),
   userAddress: a.tx_from_address || '', txHashUrl: a.tx_hash, changedTokenInfo: [{amount: String(amount ?? ''), tokenContractAddress: address}]};
 });
}

// ---- candles ------------------------------------------------------------------------------------------
// Page bars -> GeckoTerminal timeframe/aggregate (minute 1/5/15, hour 1/4/12, day 1) + client-side grouping.
const BARS = {'1s': ['minute', 1, 60], '15s': ['minute', 1, 60], '30s': ['minute', 1, 60], '1m': ['minute', 1, 60], '3m': ['minute', 1, 180], '5m': ['minute', 5, 300], '15m': ['minute', 15, 900],
 '30m': ['minute', 15, 1800], '1H': ['hour', 1, 3600], '2H': ['hour', 1, 7200], '4H': ['hour', 4, 14400], '6H': ['hour', 1, 21600], '12H': ['hour', 12, 43200], '1D': ['day', 1, 86400], '1W': ['day', 1, 604800], '1M': ['day', 1, 2592000]};
// token=<our address>, never token=base: GeckoTerminal can order a pool's two sides differently from DexScreener, and
// token=base then drew the OTHER token's price (a chart ending at 0.0002 while the token traded at 0.0011).
function poolCandlePath(chain,address,pair,frame,aggregate) {
 return '/networks/' + geckoNetwork(chain) + '/pools/' + pair.pairAddress + '/ohlcv/' + frame + '?aggregate=' + aggregate + '&limit=1000&currency=usd&token=' + address;
}

export function cachedMinuteCandles(chain,address,seconds) {
 if (seconds < 60 || seconds % 60) return null;
 const pair = pairCache.get(chain + ':' + norm(chain,address))?.pair;
 if (!pair?.pairAddress) return null;
 const hit = geckoCache.get(poolCandlePath(chain,address,pair,'minute',1));
 return hit?.data && Date.now() - hit.at < 60000 ? normalizePoolCandles(hit.data,seconds) : null;
}

/** Candles in the OKX row shape [ms, o, h, l, c, vol, volUsd, '1'], oldest first, or null. */
export async function freeCandles(chain,address,bar,priority = true) {
 const pair = await bestPair(chain,address);
 if (!pair?.pairAddress) return null;
 const [frame,aggregate,seconds] = BARS[bar] || BARS['1m'];
 const body = await cachedGecko(poolCandlePath(chain,address,pair,frame,aggregate),frame === 'minute' ? 15000 : 60000,priority);
 return normalizePoolCandles(body,seconds);
}

function normalizePoolCandles(body,seconds) {
 const list = body?.data?.attributes?.ohlcv_list;
 if (!Array.isArray(list) || !list.length) return null;
 const rows = [];
 for (const [ts, o, h, l, c, v] of [...list].sort((x, y) => x[0] - y[0])) {
  const start = Math.floor(ts / seconds) * seconds * 1000, last = rows[rows.length - 1];
  if (last && last[0] === start) { last[2] = Math.max(last[2], h); last[3] = Math.min(last[3], l); last[4] = c; last[6] += v; }
  else rows.push([start, o, h, l, c, 0, v]);
 }
 return rows.map(r => [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), String(r[6]), '1']);
}

// ---- holders (Solana: largest accounts via the configured RPC) -------------------------------------------
const holderCache = new Map();
export async function freeHolders(chain, address) {
 if (isEvm(chain)) return null;
 const hit = holderCache.get(address);
 if (hit && Date.now() - hit.at < 60000) return hit.rows;
 const url = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
 const rpc = async (method, params) => { const b = await (await fetch(url, {method: 'POST', signal: AbortSignal.timeout(10000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})})).json(); if (b.error) throw Error(b.error.message); return b.result; };
 try {
  const [supply, largest] = await Promise.all([rpc('getTokenSupply', [address]), rpc('getTokenLargestAccounts', [address])]);
  const total = Number(supply.value.uiAmount), accounts = largest.value || [];
  const info = await rpc('getMultipleAccounts', [accounts.map(a => a.address), {encoding: 'jsonParsed'}]);
  const rows = accounts.map((a, i) => ({holderWalletAddress: info.value[i]?.data?.parsed?.info?.owner || a.address, holdAmount: String(a.uiAmount), holdPercent: String(Number(a.uiAmount) / total * 100), totalPnlUsd: ''}));
  holderCache.set(address, {at: Date.now(), rows});
  return rows;
 } catch { return null; }
}

// ---- token metadata (symbol, name, logo, decimals) -----------------------------------------------------
export async function freeQuoteMetadata(chain, address) {
 const pair = await bestPair(chain, address);
 let decimals, symbol = pair?.baseToken?.symbol, name = pair?.baseToken?.name;
 try {
  if (isEvm(chain)) {
   const url = EVM_CHAINS[chain].rpc(process.env);
   const call = async data => (await (await fetch(url, {method: 'POST', signal: AbortSignal.timeout(8000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{to: address, data}, 'latest']})})).json()).result;
   const dec = await call('0x313ce567');
   if (dec && dec !== '0x') decimals = Number(BigInt(dec));
   if (!symbol) { const h = await call('0x95d89b41'); const raw = String(h || '').slice(2); if (raw.length >= 128) { const n = Number(BigInt('0x' + raw.slice(64, 128))); symbol = Buffer.from(raw.slice(128, 128 + n * 2), 'hex').toString('utf8'); } }
  } else {
   const b = await (await fetch(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {method: 'POST', signal: AbortSignal.timeout(8000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [address]})})).json();
   decimals = b.result?.value?.decimals;
  }
 } catch { /* unknown */ }
 if (decimals === undefined || !symbol) return null;
 return {symbol, name: name || symbol, logo: pair?.info?.imageUrl || null, decimals, address};
}
