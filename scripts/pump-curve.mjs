// pump.fun bonding-curve state read straight from the chain for cards whose source has no market cap
// (DexScreener reports no marketCap for many pump curves; the stream only knows tokens it saw trading).
// BondingCurve account (PDA ["bonding-curve", mint]): virtual_token_reserves u64 @8, virtual_sol_reserves u64 @16,
// real_token_reserves u64 @24, real_sol_reserves u64 @32, token_total_supply u64 @40, complete bool @48, creator pubkey @49.
// MC = price in SOL x total supply x SOL/USD; bonding = sold share of the 793.1M curve tokens.
// Batched getMultipleAccounts (100 per call) on SOLANA_RPC_URL every 10s for the cards being shown; cached 15s.
import {PublicKey} from '@solana/web3.js';
import bs58 from 'bs58';
import {nativeUsd} from './native-prices.mjs';
import {curveQuoteMint, learnPumpQuote, pumpQuote} from './pump-quote.mjs';
const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const CURVE_TOKENS = 793100000000000n;
const cache = new Map(), want = new Set();
let listener = () => {};
export const setPumpCurveListener = fn => { listener = fn; };
/** Creator wallet of a pump.fun mint (from its curve account), or undefined; queues a read. */
export function pumpCreator(mint) {
 want.add(mint);
 return cache.get(mint)?.creator;
}
/** {marketCapUsd, bondingPercent, complete} for a pump.fun mint, or undefined; queues a read. */
export function pumpCurve(mint) {
 want.add(mint);
 return cache.get(mint)?.state;
}
setInterval(async () => {
 const now = Date.now(), todo = [...want].filter(m => !cache.has(m) || now - cache.get(m).at > 15000).slice(0, 200);
 want.clear();
 if (!todo.length) return;
 const sol = await nativeUsd('501').catch(() => null);
 if (!sol) return;
 let changed = false;
 for (let i = 0; i < todo.length; i += 100) {
  const part = todo.slice(i, i + 100);
  let keys;
  try { keys = part.map(m => PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(m).toBuffer()], PUMP)[0].toBase58()); } catch { continue; }
  try {
   const r = await (await fetch(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {method: 'POST', signal: AbortSignal.timeout(10000), headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [keys, {encoding: 'base64'}]})})).json();
   (r.result?.value || []).forEach((acc, j) => {
    if (!acc) { cache.set(part[j], {at: now, state: undefined}); return; }
    const d = Buffer.from(acc.data[0], 'base64');
    if (d.length < 49) return;
    const vToken = d.readBigUInt64LE(8), vSol = d.readBigUInt64LE(16), realToken = d.readBigUInt64LE(24), supply = d.readBigUInt64LE(40), complete = d[48] === 1;
    const creator = d.length >= 81 ? bs58.encode(d.subarray(49, 81)) : undefined;
    if (vToken === 0n) { cache.set(part[j], {at: now, state: undefined, creator}); return; }
    // Quote of this curve (SOL or another SPL token, byte 83): its decimals + USD price, unknown = no number.
    learnPumpQuote(part[j], curveQuoteMint(d));
    const q = pumpQuote(part[j]);
    if (!q) return;
    const state = {marketCapUsd: String(Number(vSol) / 10 ** q.decimals / (Number(vToken) / 1e6) * (Number(supply) / 1e6) * q.usd),
     bondingPercent: String(complete ? 100 : Math.max(0, Math.min(100, Number(CURVE_TOKENS - realToken) / Number(CURVE_TOKENS) * 100))), complete};
    if (JSON.stringify(cache.get(part[j])?.state) !== JSON.stringify(state)) changed = true;
    cache.set(part[j], {at: now, state, creator});
   });
  } catch { /* next round */ }
 }
 if (cache.size > 20000) cache.delete(cache.keys().next().value);
 if (changed) listener('501');
}, 10000).unref?.();
