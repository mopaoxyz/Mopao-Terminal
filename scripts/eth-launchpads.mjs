// Ethereum launchpads with their own public APIs (found in open-source launch terminals, read 2026-11-13). They give the
// launchpad's own view: curve / launch-pool progress, graduation flag and time, market cap. Used for all three columns
// on Ethereum next to the on-chain stream (which only names these tokens by factory/hook):
//  - Sender (sender.family/api/markets): every market; progress = quote in pool / graduationThreshold, FDV in quote units.
//  - Stockereum (stockereum.com/api/board): tokens paired with tokenized stocks or ETH; progress 0..1, graduatedAt.
//  - EtherStreet (etherstreet.fun/api/launched-tokens): newest launches (pairs with ETH, PEPE, SHIB, stocks); MC in ETH.
import {nativeUsd} from './native-prices.mjs';

const UA = {'user-agent': 'Mozilla/5.0', accept: 'application/json'};
const getJson = async url => { const r = await fetch(url, {headers: UA, signal: AbortSignal.timeout(15000)}); if (!r.ok) throw Error(url + ' ' + r.status); return r.json(); };
const sec = v => Number(v) > 0 ? Number(v) * 1000 : undefined;
const s = v => v === undefined || v === null || !Number.isFinite(Number(v)) ? undefined : String(v);
function card({address, name, symbol, image, createdMs, protocolName, marketCap, bonding, graduated, migratedMs, holders, creator, volume24, quote, metadataUri}) {
 return {chainIndex: '1', tokenAddress: address.toLowerCase(), tokenContractAddress: address.toLowerCase(), name: name || symbol || '?', symbol: symbol || '?', logoUrl: image || '',
  createdTimestamp: s(createdMs), protocolName, protocolId: 'api:' + protocolName.toLowerCase(), protocolLogo: null, creatorAddress: creator?.toLowerCase(),
  venue: graduated ? 'Uniswap V4' : 'Bonding curve', bondingPercent: s(graduated ? 100 : bonding), migratedEndTimestamp: s(graduated ? migratedMs : undefined),
  launchUnknown: graduated && !migratedMs ? true : undefined, quoteSymbol: quote, metadataUri,
  market: {marketCapUsd: s(Number(marketCap) > 0 ? marketCap : undefined), ...(volume24 !== undefined ? {} : {})},
  tags: {...(Number(holders) > 0 ? {totalHolders: String(holders)} : {})}, social: {}, source: 'api'};
}
async function sender() {
 const body = await getJson('https://sender.family/api/markets');
 return (body.markets || []).filter(m => /^0x[0-9a-fA-F]{40}$/.test(m.address || '')).map(m => {
  const usd = Number(m.quoteUsd) || 0, thr = Number(m.graduationThreshold);
  return card({address: m.address, name: m.name, symbol: m.symbol, image: m.image, createdMs: sec(m.createdAt), protocolName: 'Sender', creator: m.creator,
   marketCap: m.fdvKnown && usd ? Number(m.analyticsFdv) * usd : undefined, bonding: thr > 0 && Number.isFinite(Number(m.ethInPool)) ? Math.min(100, Number(m.ethInPool) / thr * 100) : undefined,
   graduated: Boolean(m.graduated), holders: m.holders, quote: m.quoteSymbol, metadataUri: /^https?:/.test(m.description || '') ? m.description : undefined});
 });
}
// Newest first, page by page until launches are older than the 2-day Final Stretch window (20 pages max = 240 tokens);
// graduated tokens past that window stay in Graduated from earlier snapshots only while < 5 days old.
async function stockereum(pages = 20) {
 const out = [];
 for (let p = 1; p <= pages; p++) {
  const body = await getJson(`https://stockereum.com/api/board?sort=new&page=${p}`).catch(() => null);
  for (const x of body?.items || []) {
   if (!/^0x[0-9a-fA-F]{40}$/.test(x.token || '')) continue;
   out.push(card({address: x.token, name: x.name, symbol: x.symbol, image: x.image, createdMs: sec(x.openedAt), protocolName: 'Stockereum', marketCap: x.marketCapUsd,
    bonding: Number.isFinite(Number(x.progress)) ? Math.min(100, Number(x.progress) * 100) : undefined, graduated: Boolean(x.graduated), migratedMs: sec(x.graduatedAt), quote: x.quoteSymbol}));
  }
  if (!body?.items?.length) break;
  // The board pins its own token (STOCKER) on page 1: judge the page by its last (oldest) row.
  const last = Number(body.items[body.items.length - 1]?.openedAt) * 1000;
  if (last && Date.now() - last > 5 * 86400000) break;
 }
 return out;
}
async function etherStreet() {
 const body = await getJson('https://etherstreet.fun/api/launched-tokens?limit=50&offset=0');
 const eth = await nativeUsd('1').catch(() => null);
 return (Array.isArray(body) ? body : []).filter(x => /^0x[0-9a-fA-F]{40}$/.test(x.address || '')).map(x => card({address: x.address, name: x.name, symbol: x.symbol, createdMs: sec(x.launchedAt),
  protocolName: 'EtherStreet', creator: x.deployer, marketCap: eth && Number(x.mcapEth) > 0 ? Number(x.mcapEth) * eth : undefined, quote: x.quoteSymbol,
  metadataUri: x.metadataURI, graduated: false}));
}
// One cached snapshot of all three (30s), split per column on read.
let snap = {at: 0, rows: [], loading: null};
let listener = () => {};
export const setEthLaunchpadsListener = fn => { listener = fn; };
export async function refreshEthLaunchpads() {
 if (snap.loading) return snap.loading;
 snap.loading = Promise.allSettled([sender(), stockereum(), etherStreet()]).then(r => {
  const rows = r.flatMap(x => x.status === 'fulfilled' ? x.value : []);
  if (rows.length) { snap = {at: Date.now(), rows, loading: null}; listener('1'); } else snap.loading = null;
  return snap.rows;
 }).finally(() => { snap.loading = null; });
 return snap.loading;
}
const DAY = 86400000;
/** Cards for one column. New = launched in the last 24h; Final Stretch = not graduated, progress >= 10%, token <= 2d old;
 *  Graduated = graduated (newest first by graduation time when known). */
export function ethLaunchpadRows(stage) {
 if (Date.now() - snap.at > 30000) refreshEthLaunchpads().catch(() => {});
 const now = Date.now(), age = t => now - Number(t.createdTimestamp || 0);
 if (stage === 'NEW') return snap.rows.filter(t => t.bondingPercent !== '100' && age(t) <= DAY);
 if (stage === 'MIGRATING') return snap.rows.filter(t => t.bondingPercent !== '100' && Number(t.bondingPercent) >= 3 && age(t) <= 7 * DAY) // client keeps <= 2 days, older ones only top up quiet chains;
 return snap.rows.filter(t => t.bondingPercent === '100');
}
