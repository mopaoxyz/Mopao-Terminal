// RunItUp (runitup.gg / runitup.family): multichain launchpad (Robinhood, BNB, Base, Ethereum, Arc) that launches
// straight into a Uniswap v4 / PancakeSwap Infinity pool with hook-based taxes (no curve: curveState is null, nothing
// graduates). Its public token list (www.runitup.family/api/tokens) names these launches and adds holders, top-holder
// and creator shares, 1h volume and images; market caps come from the DEX like any pool token.
const CHAINS = new Set(['1', '56', '8453', '4663']);
const DAY = 86400000;
let snap = {at: 0, rows: [], loading: false};
let listener = () => {};
export const setRunItUpListener = fn => { listener = fn; };
async function refresh() {
 const r = await fetch('https://www.runitup.family/api/tokens', {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
 const body = await r.json();
 const rows = [];
 for (const t of body.tokens || []) {
  const chain = String(t.chainId), a = String(t.address || '').toLowerCase();
  if (!CHAINS.has(chain) || !/^0x[0-9a-f]{40}$/.test(a) || t.stealth) continue;
  const pct = v => Number.isFinite(Number(v)) ? String(Number(v)) : undefined;
  rows.push({chainIndex: chain, tokenAddress: a, tokenContractAddress: a, name: t.name || t.ticker, symbol: t.ticker || '?', logoUrl: t.imageUrl || '',
   createdTimestamp: String(Date.parse(t.launchedAt) || ''), protocolName: 'RunItUp', protocolId: 'api:runitup', protocolLogo: null, creatorAddress: String(t.creatorAddress || '').toLowerCase() || undefined,
   venue: t.ammVenue === 'uniswap-v4' ? 'Uniswap V4' : 'PancakeSwap', hook: t.hookAddress ? String(t.hookAddress).toLowerCase() : undefined,
   market: {...(Number(t.volume1hUsdc) > 0 ? {volumeUsd1h: String(t.volume1hUsdc)} : {})},
   tags: Object.fromEntries(Object.entries({totalHolders: Number(t.holderCount) > 0 ? String(t.holderCount) : undefined, top10HoldingsPercent: pct(t.topHolderPct), devHoldingsPercent: pct(t.creatorHoldingPct)}).filter(([, v]) => v !== undefined)),
   social: Object.fromEntries(Object.entries(t.socials || {}).filter(([k, v]) => ['x', 'website', 'telegram'].includes(k) && typeof v === 'string' && /^https?:/.test(v))), source: 'runitup'});
 }
 snap = {at: Date.now(), rows, loading: false};
 for (const c of CHAINS) listener(c);
}
/** RunItUp launches: New only (no curve, no graduation). */
export function runItUpRows(chain, stage) {
 if (!CHAINS.has(chain) || stage !== 'NEW') return [];
 if (Date.now() - snap.at > 60000 && !snap.loading) { snap.loading = true; refresh().catch(() => { snap.loading = false; }); }
 const now = Date.now();
 return snap.rows.filter(t => t.chainIndex === chain && now - Number(t.createdTimestamp || 0) <= DAY);
}

// ---- pickhooks (pickhooks.com, BNB): "coins with rules", launched through Flap's Portal / VaultPortal with its own
// modes/vault factories, seeded into a PancakeSwap Infinity pool. Public list: pickhooks.com/api/coins (soldPct = share of
// the pool's token inventory bought, mcapUsd, holders). Launch-pool rule: Final Stretch >= 10% (<= 2 days old),
// Graduated when the inventory is sold out (>= 95%), dated only when that was observed.
let pick = {at: 0, rows: [], loading: false};
const pickOpen = new Set(), pickDone = new Map();
async function refreshPick() {
 const r = await fetch('https://pickhooks.com/api/coins', {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
 const now = Date.now(), rows = [];
 for (const c of (await r.json()).coins || []) {
  const a = String(c.token || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a)) continue;
  const sold = Number(c.soldPct), done = sold >= 15; // launch pool rule: 15% sold = graduated, 3% = final stretch
  if (Number.isFinite(sold) && !done) pickOpen.add(a);
  if (done && pickOpen.has(a) && !pickDone.has(a)) pickDone.set(a, now);
  const created = Number(c.createdAt) > 1e12 ? Number(c.createdAt) : Number(c.createdAt) * 1000;
  rows.push({chainIndex: '56', tokenAddress: a, tokenContractAddress: a, name: c.name || c.symbol, symbol: c.symbol || '?', logoUrl: c.image || '',
   createdTimestamp: String(created || ''), protocolName: 'pickhooks', protocolId: 'api:pickhooks', protocolLogo: null, creatorAddress: String(c.creator || '').toLowerCase() || undefined,
   venue: 'PancakeSwap Infinity', launchPool: true, bondingPercent: Number.isFinite(sold) ? String(done ? 100 : Math.max(0, sold)) : undefined,
   migratedEndTimestamp: pickDone.has(a) ? String(pickDone.get(a)) : undefined, launchUnknown: done && !pickDone.has(a) ? true : undefined,
   market: {marketCapUsd: Number(c.mcapUsd) > 0 ? String(c.mcapUsd) : undefined}, tags: Number(c.holders) > 0 ? {totalHolders: String(c.holders)} : {}, social: {}, source: 'pickhooks'});
 }
 pick = {at: now, rows, loading: false};
 listener('56');
}
export function pickhooksRows(chain, stage) {
 if (chain !== '56') return [];
 if (Date.now() - pick.at > 60000 && !pick.loading) { pick.loading = true; refreshPick().catch(() => { pick.loading = false; }); }
 const now = Date.now(), age = t => now - Number(t.createdTimestamp || 0);
 if (stage === 'NEW') return pick.rows.filter(t => t.bondingPercent !== '100' && age(t) <= DAY);
 if (stage === 'MIGRATING') return pick.rows.filter(t => t.bondingPercent !== '100' && Number(t.bondingPercent) >= 3 && age(t) <= 7 * DAY) // client keeps <= 2 days, older ones only top up quiet chains;
 return pick.rows.filter(t => t.bondingPercent === '100');
}
