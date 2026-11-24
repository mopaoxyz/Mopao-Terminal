// Gang (gang.fun, BNB Chain agent launchpad; github.com/gangfun/gang-launchpad). Its discovery indexer is public:
// GET https://gang.fun/api/tokens?sort=new|progress|graduated&limit=N -> address, name, symbol, createdAt, graduated,
// graduatedAt, progressPct (curve, graduates at ~15 BNB into PancakeSwap V2), fdvUsd, holders, trades24h, socials.
const STRETCH = 10, DAY = 86400000;
let snap = {at: 0, rows: [], loading: false};
let listener = () => {};
export const setGangListener = fn => { listener = fn; };
const get = async sort => {
 const r = await fetch(`https://gang.fun/api/tokens?sort=${sort}&limit=100`, {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
 return r.ok ? (await r.json()).items || [] : [];
};
const sec = v => Number(v) > 0 ? String(Number(v) * 1000) : undefined;
async function refresh() {
 const lists = await Promise.allSettled([get('new'), get('progress'), get('graduated')]);
 const seen = new Set(), rows = [];
 for (const l of lists) for (const x of l.status === 'fulfilled' ? l.value : []) {
  const a = String(x.address || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a) || seen.has(a)) continue;
  seen.add(a);
  const fdv = Number(x.fdvUsd), progress = Number(x.progressPct);
  rows.push({chainIndex: '56', tokenAddress: a, tokenContractAddress: a, name: x.name || x.symbol, symbol: x.symbol || '?', logoUrl: '',
   createdTimestamp: sec(x.createdAt), protocolName: 'Gang', protocolId: 'api:gang', protocolLogo: null, creatorAddress: String(x.creator || '').toLowerCase() || undefined,
   venue: x.graduated ? 'PancakeSwap' : 'Bonding curve', bondingPercent: x.graduated ? '100' : Number.isFinite(progress) ? String(Math.min(100, progress)) : undefined,
   migratedEndTimestamp: x.graduated ? sec(x.graduatedAt) : undefined, quoteTokenAddress: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
   market: {marketCapUsd: fdv > 0 ? String(fdv) : undefined}, tags: Number(x.holders) > 0 ? {totalHolders: String(x.holders)} : {},
   social: Object.fromEntries(Object.entries({website: x.website, x: x.twitter}).filter(([, v]) => typeof v === 'string' && /^https?:/.test(v))), source: 'gang'});
 }
 snap = {at: Date.now(), rows, loading: false};
 listener('56');
}
export function gangRows(chain, stage) {
 if (chain !== '56') return [];
 if (Date.now() - snap.at > 60000 && !snap.loading) { snap.loading = true; refresh().catch(() => { snap.loading = false; }); }
 const now = Date.now(), age = t => now - Number(t.createdTimestamp || 0);
 if (stage === 'NEW') return snap.rows.filter(t => t.bondingPercent !== '100' && age(t) <= DAY);
 if (stage === 'MIGRATING') return snap.rows.filter(t => t.bondingPercent !== '100' && Number(t.bondingPercent) >= STRETCH && age(t) <= 7 * DAY) // client keeps <= 2 days, older ones only top up quiet chains;
 return snap.rows.filter(t => t.bondingPercent === '100');
}
