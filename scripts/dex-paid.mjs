// DexScreener "Dex Paid" status per token for every Trenches card (all chains), like BasedBot's DEX Paid cell.
// Source: api.dexscreener.com/orders/v1/{chain}/{token} (approved tokenProfile order = paid). That endpoint allows
// ~60 requests/min, so checks go through one paced lane, newest cards first; results are cached (paid for 30 min,
// unpaid re-checked every 5 min). Unknown = undefined (the card shows "—", never a guessed "No").
import {dexscreenerNetwork} from '../shared/chains.mjs';
const cache = new Map(), queue = new Map();
// Budget: ~50 orders calls/min shared by every card of 5 chains, so unpaid answers are re-checked every 15 min and the
// latest-profiles feed below marks fresh payments within seconds.
const PAID_TTL = 30 * 60000, UNPAID_TTL = 15 * 60000, GAP = 1100;
const keyOf = (chain, address) => chain + ':' + (chain === '501' ? String(address) : String(address).toLowerCase());
let listener = () => {};
export const setDexPaidListener = fn => { listener = fn; };
/** Cached status (true/false) or undefined; `want` queues a (re)check when missing or stale ('once' = only when never checked). */
export function dexPaid(chain, address, want = true) {
 const key = keyOf(chain, address), hit = cache.get(key);
 const stale = !hit || Date.now() - hit.at > (hit.paid ? PAID_TTL : UNPAID_TTL);
 // want === 'once': cards beyond the first ones get one check (then their cached answer), first cards stay fresh.
 const ask = want === 'once' ? !hit : want && stale;
 if (ask && !queue.has(key)) { queue.set(key, {chain, address, priority: want !== 'once'}); if (queue.size > 4000) queue.delete(queue.keys().next().value); }
 return hit?.paid;
}
setInterval(async () => {
 // Newest request first: the most recently queued card is the one being looked at.
 const keys = [...queue.keys()];
 const last = keys.findLast(k => queue.get(k).priority) ?? keys.pop();
 if (!last) return;
 const {chain, address} = queue.get(last);
 queue.delete(last);
 try {
  const r = await fetch(`https://api.dexscreener.com/orders/v1/${dexscreenerNetwork(chain)}/${encodeURIComponent(address)}`, {signal: AbortSignal.timeout(6000)});
  if (r.status === 429) { queue.set(last, {chain, address, priority: true}); return; }
  if (!r.ok) return;
  const body = await r.json(), orders = Array.isArray(body) ? body : body?.orders;
  if (!Array.isArray(orders)) return;
  const paid = orders.some(o => o.type === 'tokenProfile' && o.status === 'approved');
  const old = cache.get(last);
  cache.set(last, {paid, at: Date.now()});
  if (cache.size > 50000) cache.delete(cache.keys().next().value);
  if (old?.paid !== paid) listener(chain);
 } catch { /* retried when the card asks again */ }
}, GAP).unref?.();

// DexScreener's latest token profiles (a profile = a paid DEX listing), polled every 30s: tokens that just paid show
// "Paid" right away, before their turn in the orders lane.
const PROFILE_CHAINS = {solana: '501', bsc: '56', base: '8453', ethereum: '1', robinhood: '4663', elysium: '99901'};
setInterval(async () => {
 try {
  const r = await fetch('https://api.dexscreener.com/token-profiles/latest/v1', {signal: AbortSignal.timeout(8000)});
  if (!r.ok) return;
  const changed = new Set();
  for (const p of await r.json()) {
   const chain = PROFILE_CHAINS[p.chainId];
   if (!chain || !p.tokenAddress) continue;
   const key = keyOf(chain, p.tokenAddress);
   if (cache.get(key)?.paid !== true) { cache.set(key, {paid: true, at: Date.now()}); changed.add(chain); }
  }
  for (const chain of changed) listener(chain);
 } catch { /* next round */ }
}, 30000).unref?.();
