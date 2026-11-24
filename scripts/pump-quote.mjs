// pump.fun curves are no longer all quoted in SOL: some trade against another SPL token (seen 2026-11-13: SPX6900,
// 8 decimals). The quote mint sits in the BondingCurve account at byte 83 (32 zero bytes = SOL). Reading reserves as
// lamports for those curves inflated market caps ~25x ($79K shown for a $3.5K token), so every pump.fun price/MC/volume
// goes through this: {mint, decimals, usd} of the curve's quote, or undefined until known (the card shows "—" for a
// second instead of a wrong number).
// Curve accounts are read in batches (getMultipleAccounts, 100 per call) every 700ms; non-SOL quote prices come from
// Jupiter's price API (cached 60s) with DexScreener as the fallback.
import {PublicKey} from '@solana/web3.js';
import bs58 from 'bs58';
import {nativeUsd} from './native-prices.mjs';

const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const SOL = 'So11111111111111111111111111111111111111112';
const quoteOf = new Map();   // mint -> quote mint (SOL for classic curves)
const meta = new Map();      // quote mint -> {decimals, usd, at}
const pending = new Set();
const reserves = new Map();
let solUsd = null, listener = () => {};
export const setPumpQuoteListener = fn => { listener = fn; };
const rpcUrl = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
async function rpc(method, params) {
 for (const endpoint of new Set([rpcUrl(), 'https://api.mainnet-beta.solana.com'])) {
  try {
   const r = await fetch(endpoint, {method: 'POST', signal: AbortSignal.timeout(4000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})});
   if (!r.ok) continue;
   const body = await r.json();
   if (body.result != null) return body.result;
  } catch { /* try the next RPC */ }
 }
 throw Error('Solana RPC unavailable');
}
/** Quote mint from a BondingCurve account's data (Buffer). */
export function curveQuoteMint(data) {
 if (!data || data.length < 115) return SOL;
 const raw = data.subarray(83, 115);
 return raw.every(b => b === 0) ? SOL : bs58.encode(raw);
}
/** Remember a curve's quote mint learned elsewhere (e.g. pump-curve.mjs reading the same account). */
export function learnPumpQuote(mint, quote) { if (!quoteOf.has(mint)) { quoteOf.set(mint, quote); ensureMeta(quote); } }
/** {mint, decimals, usd} for a pump.fun token's curve quote, or undefined (queued). */
export function pumpQuote(mint) {
 const q = quoteOf.get(mint);
 if (!q) { pending.add(mint); return undefined; }
 if (q === SOL) return solUsd ? {mint: SOL, decimals: 9, usd: solUsd} : undefined;
 const m = meta.get(q);
 ensureMeta(q);
 return m?.usd ? {mint: q, decimals: m.decimals, usd: m.usd} : undefined;
}
export function pumpCurveStats(mint) {
 const reserve = reserves.get(mint);
 if (!reserve || Date.now() - reserve.at >= 15_000) {
  pending.add(mint);
  if (!reserve) return {};
 }
 const quote = reserve.raw === undefined ? undefined : pumpQuote(mint);
 return {
  circSupply: reserve.supply,
  curveLiquidity: quote && Date.now() - reserve.at < 15_000
   ? String(Number(reserve.raw) / 10 ** quote.decimals * quote.usd) : undefined,
 };
}
const metaLoading = new Set();
function ensureMeta(q) {
 if (q === SOL || metaLoading.has(q)) return;
 const m = meta.get(q);
 if (m && Date.now() - m.at < 60_000) return;
 metaLoading.add(q);
 (async () => {
  let decimals = m?.decimals, usd;
  try {
   const r = await fetch('https://lite-api.jup.ag/price/v3?ids=' + q, {signal: AbortSignal.timeout(8000)});
   const p = (await r.json())?.[q];
   if (p?.usdPrice > 0) usd = Number(p.usdPrice);
   if (Number.isInteger(p?.decimals)) decimals = p.decimals;
  } catch { /* fallback below */ }
  if (!usd) try {
   const r = await fetch('https://api.dexscreener.com/tokens/v1/solana/' + q, {signal: AbortSignal.timeout(8000)});
   const pairs = await r.json();
   const best = (Array.isArray(pairs) ? pairs : []).filter(x => x.baseToken?.address === q && Number(x.priceUsd) > 0).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
   if (best) usd = Number(best.priceUsd);
  } catch { /* unknown */ }
  if (!Number.isInteger(decimals)) decimals = await rpc('getTokenSupply', [q]).then(v => v.value.decimals).catch(() => undefined);
  if (usd && Number.isInteger(decimals)) { const changed = !m || m.usd !== usd; meta.set(q, {decimals, usd, at: Date.now()}); if (changed) listener(); }
 })().finally(() => metaLoading.delete(q));
}
const refreshSolUsd = () => { void nativeUsd('501').then(price => { solUsd = price; }).catch(() => {}); };
refreshSolUsd();
setInterval(refreshSolUsd, 30_000).unref?.();
setInterval(async () => {
 if (!pending.size) return;
 const mints = [...pending].slice(0, 100);
 for (const m of mints) pending.delete(m);
 let keys;
 try { keys = mints.map(m => PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(m).toBuffer()], PUMP)[0].toBase58()); } catch { return; }
 try {
  const res = await rpc('getMultipleAccounts', [keys, {encoding: 'base64'}]);
  let learned = false;
  (res?.value || []).forEach((acc, i) => {
   const data = acc?.owner === PUMP.toBase58() ? Buffer.from(acc.data[0], 'base64') : null;
   const active = data && data.length >= 49 && data[48] === 0;
   reserves.set(mints[i], {at: Date.now(), raw: active ? data.readBigUInt64LE(32) : undefined,
    supply: active ? String(Number(data.readBigUInt64LE(40)) / 1e6) : undefined});
   if (!data) return;
   const q = curveQuoteMint(data);
   quoteOf.set(mints[i], q); learned = true;
   ensureMeta(q);
  });
  if (quoteOf.size > 50000) quoteOf.delete(quoteOf.keys().next().value);
  while (reserves.size > 3000) reserves.delete(reserves.keys().next().value);
  if (learned) listener();
 } catch { for (const m of mints) pending.add(m); }
}, 700).unref?.();
