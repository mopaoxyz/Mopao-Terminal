// Live market data for Graduated cards (all chains). After migration a token trades on its DEX pool (PumpSwap,
// PancakeSwap, Uniswap...), which the launch streams no longer follow, so their numbers froze at the moment of
// graduation (every bundled pump.fun launch read MC ~$33.5K / 7 TX). DexScreener's token endpoint gives the live
// pool: market cap, 24h volume, 24h buys/sells, liquidity. Batched (30 tokens per call), refreshed every 15s for
// the lists being shown; tokens DexScreener doesn't know yet keep their own values.
import {dexscreenerNetwork, isEvm, geckoNetwork} from '../shared/chains.mjs';
import {cachedGecko} from './terminal-free.mjs';
import {consensusOf, dexQuote, jupiterPrices, geckoPrices} from './price-consensus.mjs';
import {pairSocialLinks, rememberTokenLinks} from './token-socials.mjs';
const cache = new Map(), want = new Map(), pairsChecked = new Map(), deepStats = {};
const keyOf = (chain, a) => chain + ':' + (isEvm(chain) ? String(a).toLowerCase() : String(a));
let listener = () => {};
export const setGraduatedListener = fn => { listener = fn; };
/** Live market for a graduated token (or undefined); queues it for the next refresh. */
// DexScreener dex ids of bonding curves (a pair there is not a DEX migration).
const CURVE_DEX = /^(pumpfun|fourmeme|four.meme|flap|flapsh|moonshot|launchlab|raydium-launchlab|meteora-dbc|dbc|believe|letsbonk|bonk|heaven|zora|pons|clanker-curve)$/i;
// A graduated token's price comes from its DEX pool only: a curve pair (dead after migration, its price frozen at the
// graduation moment) or a pair without liquidity is never used. DexScreener's batch endpoint sometimes returns only
// that dead curve pair (seen: Flap BSC token, "flapsh" pair at $45.5K while the PancakeSwap pool was at $6.1K):
// those tokens are priced from GeckoTerminal's token endpoint (top pools), else keep no DexScreener market.
const livePair = p => !CURVE_DEX.test(String(p.dexId || '')) && Number(p.liquidity?.usd) > 0;
/** DEX pool creation time (ms) = migration time, or undefined. */
export const graduatedTime = (chain, address) => cache.get(keyOf(chain, address))?.migratedAt;
/** `priority`: Graduated cards (their only live price source after migration) go before New / Final Stretch fills. */
export function graduatedMarket(chain, address, priority = false) {
 const key = keyOf(chain, address);
 want.set(key, {chain, address: isEvm(chain) ? String(address).toLowerCase() : String(address), at: Date.now(), priority: priority || want.get(key)?.priority});
 return cache.get(key)?.market;
}
const chainBusy = new Set(); // a chain still reading skips the next tick; the other chains keep their own pace
setInterval(async () => {
 const now = Date.now(), byChain = new Map();
 for (const [key, w] of want) {
  if (now - w.at > 60000) { want.delete(key); continue; }
  const hit = cache.get(key);
  if (hit && now - hit.at < 30000) continue;
  (byChain.get(w.chain) || byChain.set(w.chain, []).get(w.chain)).push(w.address);
 }
 // Chains run independently: one slow chain (Solana's per-token reads, a paused GeckoTerminal lane) must not leave the
 // others unread (BNB / Base Graduated cards stayed at their frozen graduation price).
 for (const [chain, list] of byChain) { if (chainBusy.has(chain)) continue; chainBusy.add(chain); (async () => {
  let changed = false;
  // Least recently refreshed first (never-read tokens before everything), at most 4 batches (120 tokens) per chain per
  // round: DexScreener's budget is shared (api-gate.mjs). Newest-first starved older Graduated cards on busy chains
  // (their numbers stayed frozen at the graduation price).
  const prio = a => want.get(keyOf(chain, a))?.priority ? 0 : 1;
  list.sort((x, y) => prio(x) - prio(y) || (cache.get(keyOf(chain, x))?.at || 0) - (cache.get(keyOf(chain, y))?.at || 0));
  const geckoNeed = [], weak = [];
  for (let i = 0; i < Math.min(list.length, 120); i += 30) {
   const batch = list.slice(i, i + 30);
   try {
    // Batches holding Graduated cards go through the gate's priority lane (a full background queue refuses them otherwise).
    const pairs = await (await fetch(`https://api.dexscreener.com/tokens/v1/${dexscreenerNetwork(chain)}/${batch.join(',')}`, {signal: AbortSignal.timeout(8000), gatePriority: batch.some(a => prio(a) === 0)})).json();
    const best = new Map(), deadOnly = new Set();
    { const st = (deepStats[chain] ||= {weak: 0, tried: 0, ok: 0, refused: 0, noLive: 0, set: 0, last: ""}); st.batches = (st.batches || 0) + 1; st.pairsType = Array.isArray(pairs) ? "array:" + pairs.length : typeof pairs; }
    for (const p of Array.isArray(pairs) ? pairs : []) {
     const a = isEvm(chain) ? String(p.baseToken?.address || '').toLowerCase() : p.baseToken?.address;
     if (!batch.includes(a)) continue;
     if (rememberTokenLinks(chain,a,pairSocialLinks(p))) changed = true;
     if (!livePair(p)) { deadOnly.add(a); continue; }
     const old = best.get(a);
     if (!old || (Number(p.liquidity?.usd) || 0) > (Number(old.liquidity?.usd) || 0)) best.set(a, p);
    }
    // Other providers for the same tokens (Jupiter on Solana, GeckoTerminal for the first 30 of the round): the card's market cap is
    // the consensus of all of them, the same number the token page header shows (price-consensus.mjs).
    const extra = new Map();
    { const [jup, gk] = await Promise.all([chain === '501' ? jupiterPrices(batch) : new Map(), i === 0 ? geckoPrices(chain, batch) : new Map()]);
      for (const a of batch) extra.set(a, [...(jup.has(a) ? [{source: 'jupiter', price: jup.get(a)}] : []), ...(gk.has(a) ? [{source: 'geckoterminal', ...gk.get(a)}] : [])]); }
    for (const a of batch) {
     const p = best.get(a), key = keyOf(chain, a);
     const old = cache.get(key);
     if (!p || Number(p.liquidity?.usd) < 1000) weak.push(a);
     // A price read from the token's deepest pool (token-pairs / GeckoTerminal) stays until a deeper batch pick replaces
     // it: the batch endpoint's single pair (often the dead curve pair or a dust pool) must not overwrite it.
     if (old?.deep && (!p || Number(p.liquidity?.usd) < Number(old.market?.liquidityUsd || 0))) { cache.set(key, {...old, at: Date.now()}); continue; }
     if (!p) { if (deadOnly.has(a)) geckoNeed.push(a); cache.set(key, {at: Date.now(), market: deadOnly.has(a) ? undefined : old?.market}); continue; }
     // The card's V / TX are 1-hour figures: DexScreener's h1 window (24h numbers here would overstate activity).
     const agreed = consensusOf([...(extra.get(a) || []), dexQuote(p)].filter(Boolean));
     const cap = agreed?.marketCap || Number(p.marketCap) || Number(p.fdv), vol = Number(p.volume?.h1), buys = p.txns?.h1?.buys, sells = p.txns?.h1?.sells;
     const market = {
      ...(cap > 0 ? {marketCapUsd: String(cap)} : {}),
      ...(Number.isFinite(vol) ? {volumeUsd1h: String(vol)} : {}),
      ...(Number.isFinite(buys) && Number.isFinite(sells) ? {buyTxCount1h: String(buys), sellTxCount1h: String(sells), txCount1h: String(buys + sells)} : {}),
      ...(Number(p.liquidity?.usd) > 0 ? {liquidityUsd: String(p.liquidity.usd)} : {}),
     };
     const prev = JSON.stringify(cache.get(key)?.market);
     // Migration time = creation of the token's DEX pool (curve venues are not a migration).
     const dexPool = [p, ...[...(Array.isArray(pairs) ? pairs : [])].filter(x => x !== p && (isEvm(chain) ? String(x.baseToken?.address || '').toLowerCase() : x.baseToken?.address) === a)].find(x => !CURVE_DEX.test(String(x.dexId || '')) && Number(x.pairCreatedAt) > 0);
     cache.set(key, {at: Date.now(), market, migratedAt: dexPool ? Number(dexPool.pairCreatedAt) : undefined, logo: p.info?.imageUrl, paid: Boolean(p.info && (p.info.imageUrl || p.info.websites?.length || p.info.socials?.length))});
     if (prev !== JSON.stringify(market)) changed = true;
    }
   } catch (e) { const st = (deepStats[chain] ||= {weak: 0, tried: 0, ok: 0, refused: 0, noLive: 0, set: 0, last: ""}); st.batchErr = (st.batchErr || 0) + 1; st.lastBatchErr = String(e?.message || e).slice(0, 120); /* next round */ }
  }
  // DexScreener's batch endpoint returns one pair per token, not always its main pool (seen: an o1 token priced off a
  // $70 USDC pool while its ETH pool held $6K). Weak picks (no live pair, or < $1K liquidity) are re-read through
  // token-pairs (every pair of the token), at most 25 per chain per round, and priced by the deepest live DEX pool.
  weak.sort((x, y) => prio(x) - prio(y));
  geckoNeed.sort((x, y) => prio(x) - prio(y));
  for (const a of weak.filter(a => !(Date.now() - (pairsChecked.get(keyOf(chain, a)) || 0) < 120000)).slice(0, 25)) {
   const key = keyOf(chain, a);
   const r = await fetch(`https://api.dexscreener.com/token-pairs/v1/${dexscreenerNetwork(chain)}/${a}`, {signal: AbortSignal.timeout(8000), gatePriority: prio(a) === 0}).catch(() => null);
   const st = (deepStats[chain] ||= {weak: 0, tried: 0, ok: 0, refused: 0, noLive: 0, set: 0, last: ''}); st.tried++; st.weak = weak.length;
   if (!r?.ok) { st.refused++; st.last = String(r?.status); continue; } // gate busy / provider limit: retried next round, not marked as checked
   st.ok++;
   pairsChecked.set(key, Date.now());
   const pairs = await r.json().catch(() => []);
   const p = (Array.isArray(pairs) ? pairs : []).filter(livePair).sort((x, y) => Number(y.liquidity.usd) - Number(x.liquidity.usd))[0];
   if (!p) { deepStats[chain].noLive++; continue; }
   if (rememberTokenLinks(chain,a,pairSocialLinks(p))) changed = true;
   deepStats[chain].set++;
   const cap = Number(p.marketCap) || Number(p.fdv), vol = Number(p.volume?.h1), buys = p.txns?.h1?.buys, sells = p.txns?.h1?.sells;
   if (!(cap > 0)) continue;
   const market = {marketCapUsd: String(cap), liquidityUsd: String(p.liquidity.usd), ...(Number.isFinite(vol) ? {volumeUsd1h: String(vol)} : {}), ...(Number.isFinite(buys) && Number.isFinite(sells) ? {buyTxCount1h: String(buys), sellTxCount1h: String(sells), txCount1h: String(buys + sells)} : {})};
   const prev = JSON.stringify(cache.get(key)?.market);
   cache.set(key, {...cache.get(key), at: Date.now(), market, deep: true, migratedAt: cache.get(key)?.migratedAt || Number(p.pairCreatedAt) || undefined});
   geckoNeed.splice(geckoNeed.indexOf(a) >>> 0, geckoNeed.includes(a) ? 1 : 0);
   if (prev !== JSON.stringify(market)) changed = true;
  }
  // Tokens DexScreener only knows by their dead curve pair: GeckoTerminal prices them from their DEX pools.
  for (let i = 0; i < geckoNeed.length && geckoNetwork(chain); i += 30) {
   const batch = geckoNeed.slice(i, i + 30);
   const body = await cachedGecko(`/networks/${geckoNetwork(chain)}/tokens/multi/${batch.join(',')}`, 30000).catch(() => null);
   for (const t of body?.data || []) {
    const x = t.attributes || {}, a = isEvm(chain) ? String(x.address || '').toLowerCase() : x.address, cap = Number(x.fdv_usd) || Number(x.market_cap_usd);
    if (!batch.includes(a) || !(cap > 0) || !(Number(x.total_reserve_in_usd) > 0)) continue;
    const key = keyOf(chain, a), prev = JSON.stringify(cache.get(key)?.market);
    const market = {marketCapUsd: String(cap), liquidityUsd: String(x.total_reserve_in_usd)};
    cache.set(key, {...cache.get(key), at: Date.now(), market, deep: true});
    if (prev !== JSON.stringify(market)) changed = true;
   }
  }
  if (changed) listener(chain);
 })().catch(() => {}).finally(() => chainBusy.delete(chain)); }
 if (cache.size > 20000) cache.delete(cache.keys().next().value);
}, 5000).unref?.();
/** DexScreener paid profile from the pair data: true = profile set (paid), false = pair listed without one. */
export function pairPaid(chain, address) {
 const key = keyOf(chain, address);
 // Keeps a Graduated card's priority (this is asked for every card, after the market).
 want.set(key, {chain, address: isEvm(chain) ? String(address).toLowerCase() : String(address), at: Date.now(), priority: want.get(key)?.priority});
 return cache.get(key)?.paid;
}
/** Diagnostics: cached entry and queue state of one token (no queueing). */
export const graduatedState = (chain, address) => ({entry: cache.get(keyOf(chain, address)) || null, wanted: want.get(keyOf(chain, address)) || null, wantSize: want.size, deep: deepStats[chain], checkedAgoS: Math.round((Date.now() - (pairsChecked.get(keyOf(chain, address)) || 0)) / 1000)});
export const graduatedLogo = (chain, address) => cache.get(keyOf(chain, address))?.logo;
