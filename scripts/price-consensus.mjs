// One price per token, shared by the Trenches / Graduated cards and the token page header, so the two can never show
// different numbers for the same token. No single provider is trusted: every source that knows the token is read
// (Jupiter on Solana, GeckoTerminal and DexScreener everywhere) and the answer is the middle of the sources that agree.
// A source far from the others (a dust pool, a dead curve pair, a stale cache) is dropped instead of shown.
import {isEvm, geckoNetwork, dexscreenerNetwork} from '../shared/chains.mjs';

const TOLERANCE = 0.25;                       // sources within +-25% of the median agree
const PRIORITY = ['jupiter', 'geckoterminal', 'dexscreener']; // used only when no two sources agree (measured closest to the chart first)
const num = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
const median = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Same as consensus(), but a source without its own supply (Jupiter) borrows another source's supply. */
export function consensusOf(quotes) {
  const supply = (quotes || []).map(q => num(q.supply)).find(Boolean);
  return consensus((quotes || []).map(q => ({...q, supply: q.supply || supply})));
}

/** quotes: [{source, price, supply?}] -> {price, supply, marketCap, sources, confidence} or null. */
export function consensus(quotes) {
  const valid = (quotes || []).map(q => ({...q, price: num(q.price), supply: num(q.supply)})).filter(q => q.price);
  if (!valid.length) return null;
  let used, confidence;
  if (valid.length === 1) { used = valid; confidence = 'single'; }
  else {
    const m = median(valid.map(q => q.price));
    const near = valid.filter(q => Math.abs(q.price / m - 1) <= TOLERANCE);
    if (near.length >= 2) { used = near; confidence = near.length === valid.length ? 'agree' : 'majority'; }
    else { // nobody agrees: the highest-priority source speaks alone
      used = [[...valid].sort((a, b) => PRIORITY.indexOf(a.source) - PRIORITY.indexOf(b.source))[0]]; confidence = 'disputed';
    }
  }
  const price = median(used.map(q => q.price));
  const supplies = valid.map(q => q.supply).filter(Boolean);
  const supply = supplies.length ? median(supplies) : null;
  return {price, supply, marketCap: supply ? price * supply : null, sources: used.map(q => q.source), confidence};
}

const get = async (url, init = {}) => {
  const r = await fetch(url, {signal: AbortSignal.timeout(7000), headers: {accept: 'application/json'}, ...init});
  if (!r.ok) throw Error(String(r.status));
  return r.json();
};

/** Jupiter (Solana only, up to 50 mints per call): {mint: price}. */
export async function jupiterPrices(mints) {
  const out = new Map();
  if (!mints.length) return out;
  try {
    const data = await get('https://lite-api.jup.ag/price/v3?ids=' + mints.slice(0, 50).join(','));
    for (const [mint, v] of Object.entries(data || {})) { const p = num(v?.usdPrice); if (p) out.set(mint, p); }
  } catch { /* the other sources still answer */ }
  return out;
}

/** GeckoTerminal token batch (up to 30 per call): {address: {price, supply}}. */
export async function geckoPrices(chain, addresses, init = {}) {
  const out = new Map();
  const net = geckoNetwork(chain);
  if (!net || !addresses.length) return out;
  try {
    const data = await get(`https://api.geckoterminal.com/api/v2/networks/${net}/tokens/multi/${addresses.slice(0, 30).join(',')}`, init);
    for (const t of data?.data || []) {
      const a = t.attributes, price = num(a?.price_usd), cap = num(a?.market_cap_usd) || num(a?.fdv_usd);
      if (price) out.set(isEvm(chain) ? String(a.address).toLowerCase() : a.address, {price, supply: cap ? cap / price : null});
    }
  } catch { /* rate limited or unknown token */ }
  return out;
}

/** DexScreener pair -> quote (its own supply guess = market cap / price). Pairs without a live pool are not quotes. */
export const dexQuote = pair => {
  const price = num(pair?.priceUsd), cap = num(pair?.marketCap) || num(pair?.fdv);
  return price ? {source: 'dexscreener', price, supply: cap ? cap / price : null} : null;
};

const cache = new Map();
/** Live price of one token for the token page (cached 4s): reads every source in parallel. */
export async function tokenPrice(chain, address) {
  const addr = isEvm(chain) ? String(address).toLowerCase() : String(address);
  const key = chain + ':' + addr, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 4000) return hit.value;
  const quotes = [];
  // Sources queue behind the background fills in api-gate.mjs, so the answer takes whatever has arrived by the deadline
  // (a late source still lands in `quotes` but not in this answer; the next poll, 5s later, has it).
  const tasks = [
    chain === '501' ? jupiterPrices([addr]).then(m => { if (m.has(addr)) quotes.push({source: 'jupiter', price: m.get(addr)}); }) : null,
    geckoPrices(chain, [addr], {gatePriority: true, signal: AbortSignal.timeout(15000)}).then(m => { const q = m.get(addr); if (q) quotes.push({source: 'geckoterminal', ...q}); }),
    get(`https://api.dexscreener.com/tokens/v1/${dexscreenerNetwork(chain)}/${addr}`, {gatePriority: true, signal: AbortSignal.timeout(15000)}).then(pairs => {
      const live = (Array.isArray(pairs) ? pairs : []).filter(p => Number(p.liquidity?.usd) > 0).sort((a, b) => Number(b.liquidity.usd) - Number(a.liquidity.usd))[0];
      const q = live && dexQuote(live); if (q) quotes.push(q);
    }).catch(() => {}),
  ].filter(Boolean);
  await Promise.race([Promise.allSettled(tasks), new Promise(r => setTimeout(r, 3500))]);
  const value = consensusOf(quotes);
  cache.set(key, {at: Date.now(), value});
  return value;
}
