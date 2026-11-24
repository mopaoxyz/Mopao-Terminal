// Last-resort market cap for any card whose own sources gave none (all chains): live price (DexScreener, then
// GeckoTerminal simple price; see native-prices.mjs) x total supply read from the chain. Batched every 8s for the
// cards being shown, cached 30s. A card only shows "—" when no free source prices the token at all.
import {tokenPricesUsd} from './native-prices.mjs';
import {supplyOf} from './token-stats.mjs';
import {isEvm} from '../shared/chains.mjs';
const cache = new Map(), want = new Map();
const keyOf = (chain, a) => chain + ':' + (isEvm(chain) ? String(a).toLowerCase() : String(a));
let listener = () => {};
export const setMarketFillListener = fn => { listener = fn; };
export function fallbackCap(chain, address) {
 const key = keyOf(chain, address);
 want.set(key, {chain, address: isEvm(chain) ? String(address).toLowerCase() : String(address)});
 return cache.get(key)?.cap;
}
setInterval(async () => {
 const byChain = new Map(), now = Date.now();
 for (const [key, w] of want) { const hit = cache.get(key); if (!hit || now - hit.at > 30000) (byChain.get(w.chain) || byChain.set(w.chain, []).get(w.chain)).push(w.address); }
 want.clear();
 for (const [chain, list] of byChain) {
  const batch = list.slice(0, 90);
  const prices = await tokenPricesUsd(chain, batch).catch(() => new Map());
  let changed = false;
  for (const a of batch) {
   const p = prices.get(a)?.price, supply = p ? await supplyOf(chain, a).catch(() => undefined) : undefined;
   const cap = p && supply ? String(p * supply) : undefined;
   if (cap && cache.get(keyOf(chain, a))?.cap !== cap) changed = true;
   cache.set(keyOf(chain, a), {at: now, cap});
  }
  if (changed) listener(chain);
 }
 if (cache.size > 20000) cache.delete(cache.keys().next().value);
}, 8000).unref?.();
