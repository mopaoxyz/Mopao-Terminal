// USD prices without OKX: Binance public tickers for native coins (DexScreener wrapped-native pool as backup),
// DexScreener token endpoint for everything else. Unknown prices stay null, never 0.
import {EVM_CHAINS, SOLANA, dexscreenerNetwork, geckoNetwork, isEvm} from '../shared/chains.mjs';

const WSOL = 'So11111111111111111111111111111111111111112';
const nativeSymbol = chain => chain === SOLANA ? 'SOL' : ['BNB', 'HYPE'].includes(EVM_CHAINS[chain]?.native) ? EVM_CHAINS[chain].native : 'ETH';
export const wrappedNative = chain => chain === SOLANA ? WSOL : EVM_CHAINS[chain]?.wrapped;
const cache = new Map();
function cached(key, ttl, load) {
 const hit = cache.get(key);
 if (hit && Date.now() - hit.time < ttl) return hit.promise;
 const entry = {time: Date.now(), promise: load()};
 cache.set(key, entry);
 if (cache.size > 500) cache.delete(cache.keys().next().value);
 entry.promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
 return entry.promise;
}
async function json(url) {
 const r = await fetch(url, {signal: AbortSignal.timeout(10000), headers: {accept: 'application/json'}});
 if (!r.ok) throw Error(`Price source unavailable (${r.status})`);
 return r.json();
}
const positive = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null;
let lastNative = {};

/** USD price of the chain's native coin (SOL / BNB / ETH / HYPE): Binance, then the wrapped native on DexScreener, then
 *  DefiLlama coins. Falls back to the last good value for 10 minutes. */
export async function nativeUsd(chain) {
 const symbol = nativeSymbol(String(chain));
 try {
  return await cached('native:' + symbol, 30000, async () => {
   let price = null;
   try { price = positive((await json(`https://api.binance.com/api/v3/ticker/price?symbol=${symbol}USDT`)).price); } catch { /* try DexScreener */ }
   if (!price) price = (await tokenPricesUsd(String(chain), [wrappedNative(String(chain))])).get(key(String(chain), wrappedNative(String(chain))))?.price ?? null;
   if (!price) try { const id = `${chain === SOLANA ? 'solana' : EVM_CHAINS[chain].key}:${wrappedNative(String(chain))}`; price = positive((await json(`https://coins.llama.fi/prices/current/${id}`)).coins?.[id]?.price); } catch { /* none left */ }
   if (!price) throw Error('Native price unavailable');
   lastNative[symbol] = {price, time: Date.now()};
   return price;
  });
 } catch (error) {
  const last = lastNative[symbol];
  if (last && Date.now() - last.time < 600000) return last.price;
  throw error;
 }
}

const key = (chain, address) => isEvm(chain) ? String(address).toLowerCase() : String(address);
// Launchpad curve pairs on DexScreener: live while the token is on its curve, frozen at the graduation price after it.
const CURVE_PAIR = /^(pumpfun|fourmeme|four.meme|flap|flapsh|moonshot|launchlab|raydium-launchlab|meteora-dbc|dbc|believe|letsbonk|bonk|heaven|zora|pons|clanker-curve)$/i;
/** DexScreener prices for up to N tokens (batched by 30). Picks the most liquid pair per token. `dexOnly` (graduated
 *  tokens): only DEX pools with liquidity count; tokens without one are priced by GeckoTerminal (its top pool). */
export async function tokenPricesUsd(chain, addresses, {dexOnly = false} = {}) {
 const unique = [...new Set(addresses.filter(Boolean).map(a => key(chain, a)))];
 const out = new Map();
 for (let i = 0; i < unique.length; i += 30) {
  const batch = unique.slice(i, i + 30);
  const pairs = await cached(`dex:${chain}:${batch.join(',')}`, 20000, () => json(`https://api.dexscreener.com/tokens/v1/${dexscreenerNetwork(chain)}/${batch.join(',')}`)).catch(() => []);
  for (const pair of Array.isArray(pairs) ? pairs : []) {
   const base = key(chain, pair.baseToken?.address || ''), price = positive(pair.priceUsd), liquidity = Number(pair.liquidity?.usd) || 0;
   if (!batch.includes(base) || !price) continue;
   if (dexOnly && (CURVE_PAIR.test(String(pair.dexId || '')) || !(liquidity > 0))) continue;
   const old = out.get(base);
   if (!old || liquidity > old.liquidity) out.set(base, {price, liquidity, logo: pair.info?.imageUrl || null, symbol: pair.baseToken?.symbol || null});
  }
 }
 // Bonding-curve tokens are often missing on DexScreener; GeckoTerminal prices those too.
 const missing = unique.filter(a => !out.has(a));
 for (let i = 0; i < missing.length; i += 30) {
  const batch = missing.slice(i, i + 30);
  const body = await cached(`gt:${chain}:${batch.join(',')}${dexOnly ? ':dex' : ''}`, 30000, () => json(`https://api.geckoterminal.com/api/v2/simple/networks/${geckoNetwork(chain)}/token_price/${batch.join(',')}`)).catch(() => null);
  for (const [address, value] of Object.entries(body?.data?.attributes?.token_prices || {})) {
   const price = positive(value);
   if (price && batch.includes(key(chain, address))) out.set(key(chain, address), {price, liquidity: 0, logo: null, symbol: null});
  }
 }
 return out;
}
