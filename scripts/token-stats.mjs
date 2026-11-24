// Token page header stats when OKX (price-info) is unavailable: free sources only.
//  - DexScreener (most liquid pair): price, liquidity, 24h volume, market cap, 5m / 1h / 24h change
//  - 4h change: from the chart's own 1H candles when DexScreener has none (it reports 6h, not 4h)
//  - supply: totalSupply() on EVM, getTokenSupply on Solana
// Unknown values stay undefined (shown as "—"), never 0.
import {EVM_CHAINS, isEvm, dexscreenerNetwork} from '../shared/chains.mjs';
import {CURVE_PAIR} from './terminal-free.mjs';
import {pumpCurveStats} from './pump-quote.mjs';
const cache = new Map();
const supplyCache = new Map();
export async function supplyOf(chain, address) {
 const key = chain + ':' + address;
 if (supplyCache.has(key)) return supplyCache.get(key);
 let supply;
 try {
  if (isEvm(chain)) {
   const url = EVM_CHAINS[chain].rpc(process.env);
   const post = async data => (await (await fetch(url, {method: 'POST', signal: AbortSignal.timeout(8000), headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{to: address, data}, 'latest']})})).json()).result;
   const [raw, dec] = await Promise.all([post('0x18160ddd'), post('0x313ce567')]);
   if (raw && raw !== '0x' && dec && dec !== '0x') supply = Number(BigInt(raw)) / 10 ** Number(BigInt(dec));
  } else {
   const endpoints = new Set([process.env.SOLANA_RPC_URL, 'https://api.mainnet-beta.solana.com'].filter(Boolean));
   for (const endpoint of endpoints) {
    try {
     const response = await fetch(endpoint, {method: 'POST', signal: AbortSignal.timeout(2400),
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [address]})});
     if (!response.ok) continue;
     const {result} = await response.json();
     supply = Number(result?.value?.uiAmountString ?? result?.value?.uiAmount);
     if (supply > 0) break;
    } catch { /* try the next RPC */ }
   }
  }
 } catch { /* unknown */ }
 if (supply > 0) supplyCache.set(key, supply);
 return supply > 0 ? supply : undefined;
}
const s = v => v === undefined || v === null || !Number.isFinite(Number(v)) ? undefined : String(v);
/** MarketStats-shaped row, or null when no free source knows the token. `card` = the token's Trenches card. */
export function withPumpReserve(chain, address, row, card) {
 if (chain !== '501' || Number(row.bondingPercent ?? card?.bondingPercent) >= 100 ||
     (!address.endsWith('pump') && card?.protocolName !== 'Pump.fun')) return row;
 const curve = pumpCurveStats(address);
 const streamSupply = card?.source === 'pumpfun' && Number(card.supply) > 0
  ? String(Number(card.supply) / 1e6) : undefined;
 return {
  ...row,
  circSupply: Number(row.circSupply) > 0 ? row.circSupply : curve.circSupply ?? streamSupply,
  ...(Number(row.liquidity) > 0 || curve.curveLiquidity == null
   ? {} : {liquidity: undefined, curveLiquidity: curve.curveLiquidity}),
 };
}
export async function fallbackStats(chain, address, card, candles) {
 const key = chain + ':' + address, hit = cache.get(key);
 if (hit && Date.now() - hit.at < 10000) return hit.row;
 let pair = null;
 try {
  const pairs = await (await fetch(`https://api.dexscreener.com/token-pairs/v1/${dexscreenerNetwork(chain)}/${address}`, {signal: AbortSignal.timeout(8000), gatePriority: true})).json();
  const target = isEvm(chain) ? address.toLowerCase() : address;
  // DEX pool first; a launchpad curve pair only while the token is still on its curve (after graduation it is frozen).
  const graduated = Number(card?.bondingPercent) >= 100;
  const rank = p => (CURVE_PAIR.test(String(p.dexId || '')) ? 0 : 1e15) + (Number(p.liquidity?.usd) || 0);
  for (const p of Array.isArray(pairs) ? pairs : []) {
   const base = isEvm(chain) ? String(p.baseToken?.address || '').toLowerCase() : p.baseToken?.address;
   if (base !== target || (graduated && (CURVE_PAIR.test(String(p.dexId || '')) || !(Number(p.liquidity?.usd) > 0)))) continue;
   if (!pair || rank(p) > rank(pair)) pair = p;
  }
 } catch { /* none */ }
 const supply = await supplyOf(chain, isEvm(chain) ? address.toLowerCase() : address);
 let change4h, lastClose;
 try {
  const rows = candles ? await candles() : [];
  if (rows?.length) lastClose = Number(rows[rows.length - 1][4]);
  if (rows?.length >= 2) { const last = Number(rows[rows.length - 1][4]), base = Number(rows[Math.max(0, rows.length - 5)][1]); if (last > 0 && base > 0) change4h = (last / base - 1) * 100; }
 } catch { /* none */ }
 // A token that left the Trenches feed and isn't on DexScreener yet (fresh pump.fun / curve tokens): the chart's own
 // last trade price x on-chain supply still gives the real price and market cap.
 if (!pair && !card && !(lastClose > 0 && supply > 0)) return null;
 const cardCap = Number(card?.market?.marketCapUsd) > 0 ? Number(card.market.marketCapUsd) : undefined;
 const cap = Number(pair?.marketCap) || Number(pair?.fdv) || cardCap || (lastClose > 0 && supply > 0 ? lastClose * supply : undefined);
 const price = Number(pair?.priceUsd) > 0 ? Number(pair.priceUsd) : cap > 0 && supply > 0 ? cap / supply : lastClose > 0 ? lastClose : undefined;
 const row = {
  price: s(price),
  marketCap: s(cap),
  liquidity: s(Number(pair?.liquidity?.usd) > 0 ? pair.liquidity.usd : undefined),
  volume24H: s(pair?.volume?.h24),
  circSupply: s(supply),
  holders: card?.tags?.totalHolders,
  audit: card?.tags,
  bondingPercent: card?.bondingPercent,
  priceChange5M: s(pair?.priceChange?.m5), priceChange1H: s(pair?.priceChange?.h1), priceChange4H: s(change4h), priceChange24H: s(pair?.priceChange?.h24),
  source: 'dexscreener',
 };
 cache.set(key, {at: Date.now(), row});
 if (cache.size > 5000) cache.delete(cache.keys().next().value);
 return row;
}
