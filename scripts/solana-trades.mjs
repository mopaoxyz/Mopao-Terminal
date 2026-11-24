// Recent trades of any Solana token from the chain, for the token page (LaunchLab, Meteora DBC, Bags, PumpSwap, ...;
// pump.fun curves come from the stream's own TradeEvents). One Helius Enhanced Transactions call per refresh
// (api.helius.xyz/v0/addresses/<mint>/transactions, same key as SOLANA_RPC_URL, server side only) returns the latest
// parsed transactions touching the mint: the fee payer's token transfer of the mint gives side + amount, its largest
// quote transfer (SOL / WSOL, or USDC / USDT / USD1) gives the value. Tips and fees are left out by taking the largest
// quote leg, dust and outliers (> 20x off the median price) are dropped. Cached 5s per mint.
import {nativeUsd} from './native-prices.mjs';

const WSOL = 'So11111111111111111111111111111111111111112';
const STABLE = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB']);
const cache = new Map();
const apiKey = () => { try { return new URL(process.env.SOLANA_RPC_URL || '').searchParams.get('api-key') || null; } catch { return null; } };

async function read(mint) {
 const key = apiKey();
 if (!key) return null;
 const r = await fetch(`https://api.helius.xyz/v0/addresses/${encodeURIComponent(mint)}/transactions?api-key=${key}&limit=60`, {signal: AbortSignal.timeout(8000)});
 if (!r.ok) return null;
 const txs = await r.json();
 if (!Array.isArray(txs)) return null;
 const sol = await nativeUsd('501').catch(() => null);
 const rows = [];
 for (const tx of txs) {
  if (tx.transactionError) continue;
  const payer = tx.feePayer;
  let tokens = 0, solLeg = 0, stableLeg = 0;
  const side = t => t.fromUserAccount === payer ? -1 : t.toUserAccount === payer ? 1 : 0;
  for (const t of tx.tokenTransfers || []) {
   const s = side(t), amount = Number(t.tokenAmount) || 0;
   if (!s || !amount) continue;
   if (t.mint === mint) tokens += s * amount;
   else if (t.mint === WSOL) solLeg = Math.max(solLeg, amount);
   else if (STABLE.has(t.mint)) stableLeg = Math.max(stableLeg, amount);
  }
  if (!tokens) continue;
  for (const n of tx.nativeTransfers || []) if (side(n)) solLeg = Math.max(solLeg, (Number(n.amount) || 0) / 1e9);
  const usd = stableLeg > 0 ? stableLeg : sol ? solLeg * sol : 0;
  if (!(usd >= 0.5)) continue; // dust / transfers without a swap leg
  rows.push({id: tx.signature, type: tokens > 0 ? 'buy' : 'sell', tokens: Math.abs(tokens), usd, price: usd / Math.abs(tokens), time: (tx.timestamp || 0) * 1000, wallet: payer, tx: tx.signature});
 }
 if (!rows.length) return [];
 const sorted = rows.map(r => r.price).sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
 return rows.filter(r => r.price < median * 20 && r.price > median / 20).sort((a, b) => b.time - a.time);
}

/** Latest trades of a Solana token in the token page's row shape (newest first), or null when unavailable. */
export async function solanaChainTrades(mint) {
 const hit = cache.get(mint);
 if (hit && Date.now() - hit.at < 5000) return hit.rows;
 if (hit?.pending) return hit.pending;
 const pending = read(mint).catch(() => null).then(trades => {
  const rows = trades ? trades.slice(0, 100).map(t => ({id: t.id, type: t.type, price: String(t.price), volume: String(t.usd), time: String(t.time), userAddress: t.wallet, txHashUrl: t.tx,
   changedTokenInfo: [{amount: String(t.tokens), tokenContractAddress: mint}]})) : null;
  cache.set(mint, {at: Date.now(), rows});
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return rows;
 });
 cache.set(mint, {...hit, pending});
 return pending;
}
