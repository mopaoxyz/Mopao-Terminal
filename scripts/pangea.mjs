// Pangea (pangea.trade) — omnichain launch pools: every launch opens a single-sided Uniswap v4 pool on each chain with
// a per-chain supply. Its public API (www.pangea.trade/api/pools, no key) lists every launch with each chain's pool:
// token address, tokenReserves (token still in the launch pool), priceUsd, listing time.
//   progress = (per-chain supply - tokenReserves) / per-chain supply
// Same launch-pool rule as o1: Final Stretch >= 10% (token <= 2 days old), Graduated = launch pool sold out (>= 95%), dated
// only when the sell-out was observed.
const CHAIN = {ethereum: '1', base: '8453', robinhood: '4663', bsc: '56'};
// Launch pools (no curve, one token-side range) never migrate on-chain. Like BasedBot's Base / Ethereum columns, a
// launch pool with >= 3% of its seeded inventory bought is in Final Stretch and with >= 15% bought it counts as graduated.
const STRETCH = 3, DONE = 15, DAY = 86400000;
let snap = {at: 0, rows: [], loading: false};
let listener = () => {};
export const setPangeaListener = fn => { listener = fn; };
const seenOpen = new Set(), soldAt = new Map();
async function refresh() {
 const r = await fetch('https://www.pangea.trade/api/pools', {headers: {'user-agent': 'Mozilla/5.0', accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
 const body = await r.json();
 const now = Date.now(), rows = [];
 for (const l of body.launches || []) {
  if (l.test || !(l.listedAt > 0)) continue;
  for (const p of l.pools || []) {
   const chain = CHAIN[p.chain], token = String(p.token || '').toLowerCase();
   if (!chain || !/^0x[0-9a-f]{40}$/.test(token)) continue;
   const supply = Number(l.supply?.perChain?.[p.chain]) || Number(p.localSupply) || 0, left = Number(p.tokenReserves);
   const progress = supply > 0 && Number.isFinite(left) ? Math.max(0, Math.min(100, (supply - left) / supply * 100)) : undefined;
   const key = chain + ':' + token, done = progress >= DONE;
   if (progress !== undefined && !done) seenOpen.add(key);
   if (done && seenOpen.has(key) && !soldAt.has(key)) soldAt.set(key, now);
   const price = Number(p.priceUsd), mc = price > 0 && supply > 0 ? price * supply : undefined;
   rows.push({chainIndex: chain, tokenAddress: token, tokenContractAddress: token, name: l.onChainName || l.name || l.symbol, symbol: l.onChainSymbol || l.symbol || '?',
    logoUrl: '', metadataUri: l.metadataURI, launchpadUrl: l.slug ? `https://www.pangea.trade/app/t/${encodeURIComponent(l.slug)}` : undefined, createdTimestamp: String(l.listedAt * 1000), protocolName: 'Pangea', protocolId: 'api:pangea', protocolLogo: null,
    venue: 'Uniswap V4', launchPool: true, bondingPercent: progress === undefined ? undefined : String(done ? 100 : progress),
    migratedEndTimestamp: soldAt.has(key) ? String(soldAt.get(key)) : undefined, launchUnknown: done && !soldAt.has(key) ? true : undefined, quoteSymbol: p.quoteSymbol,
    market: {marketCapUsd: mc ? String(mc) : undefined, ...(Number(p.reservesUsd) > 0 ? {liquidityUsd: String(p.reservesUsd)} : {})}, tags: {}, social: {}, source: 'pangea'});
  }
 }
 snap = {at: now, rows, loading: false};
 for (const chain of Object.values(CHAIN)) listener(chain);
}
/** Pangea cards of one chain for one column. */
export function pangeaRows(chain, stage) {
 if (Date.now() - snap.at > 60000 && !snap.loading) { snap.loading = true; refresh().catch(() => { snap.loading = false; }); }
 const now = Date.now(), rows = snap.rows.filter(t => t.chainIndex === chain), age = t => now - Number(t.createdTimestamp);
 if (stage === 'NEW') return rows.filter(t => age(t) <= DAY && t.bondingPercent !== '100');
 if (stage === 'MIGRATING') return rows.filter(t => t.bondingPercent !== '100' && Number(t.bondingPercent) >= STRETCH && age(t) <= 7 * DAY) // client keeps <= 2 days, older ones only top up quiet chains;
 return rows.filter(t => t.bondingPercent === '100');
}
