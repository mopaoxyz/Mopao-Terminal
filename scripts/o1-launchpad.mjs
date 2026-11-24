// o1 Launchpad (launch.o1.exchange) — Base's busiest launchpad. Its site reads a public Convex backend
// (exciting-fox-990.convex.cloud, HTTP query API, no key): dashboard:feedFirstPage with tab "new" (newest launches) and
// "volume24h" (most traded). o1 has no curve: the whole fixed supply opens as single-sided Uniswap v4 liquidity
// (github.com/o1exchange/o1-launch-contracts), so its launch-pool progress is read on-chain:
//   progress = (totalSupply - token balance held by the PoolManager) / totalSupply
// Final Stretch = progress >= 3% (token <= 2 days old); Graduated = peak progress >= 15%, time = first seen crossing.
import {EVM_CHAINS} from '../shared/chains.mjs';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {encodeFunctionData, decodeFunctionResult, parseAbi} from 'viem';

// o1 shows two products: crypto-paired launches ("O1 Launchpad") and stock-paired ones ("O1 Stocks", its "Stocks" filter:
// quote = a tokenized stock such as NVDA / META / TSLAB). Anything not quoted in a known crypto asset is a stock pair.
const CRYPTO_QUOTES = new Set(['ETH', 'WETH', 'CBBTC', 'WBTC', 'BTC', 'USDC', 'USDT', 'USDG', 'USD1', 'WSTO', 'O1', 'BNB', 'WBNB', 'VVV', 'BASECAT', 'CBHYPE', 'HYPE', 'VIRTUAL', 'ZORA', 'DEGEN', 'AERO', 'EURC']);
export const o1Brand = quoteSymbol => quoteSymbol && !CRYPTO_QUOTES.has(String(quoteSymbol).toUpperCase()) ? 'O1 Stocks' : 'O1 Launchpad';
const CONVEX = 'https://exciting-fox-990.convex.cloud/api/query';
const POOL_MANAGER = {'8453': '0x498581ff718922c3f8e6a244956af099b2652b2b', '4663': '0x8366a39cc670b4001a1121b8f6a443a643e40951', '56': '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df'};
// Launch pools (no curve, one token-side range) never migrate on-chain. Like BasedBot's Base column (which lists o1 tokens
// such as BELLY at ~18% sold under Migrated), a launch pool with >= 3% of its inventory bought is in Final Stretch and one
// that has traded >= $5K in its life or reached >= 15% bought (highest share seen, kept on disk so a later dump doesn't un-graduate it) counts as graduated.
const STRETCH = 3, DONE = 15, DONE_VOLUME = 5000, DAY = 86400000;
const PEAK_FILE = '.cache/o1-peaks.json';
const peaks = new Map(Object.entries((() => { try { return JSON.parse(readFileSync(PEAK_FILE, 'utf8')); } catch { return {}; } })()));
let peaksDirty = false;
const savePeaks = () => { if (!peaksDirty) return; peaksDirty = false; const cut = Date.now() - 30 * DAY; for (const [k, v] of peaks) if (v.at < cut) peaks.delete(k);
 try { mkdirSync('.cache', {recursive: true}); writeFileSync(PEAK_FILE, JSON.stringify(Object.fromEntries(peaks))); } catch {} };
// mainnet.base.org answers "request limit reached" to bursts: publicnode first for these reads.
const READ_RPC = {'8453': 'https://base-rpc.publicnode.com', '56': 'https://bsc-rpc.publicnode.com'};
const rpcFor = chain => READ_RPC[chain] || EVM_CHAINS[chain].rpc(process.env);
async function feed(chainId, tab, marketScope = 'all') {
 const bucket = Math.floor(Date.now() / 300000);
 const args = tab === 'new' ? {chainId, feedSnapshotVersion: 2, marketScope, numItems: 100, quoteNativeReadVersion: 1, snapshotReadBucket: bucket, tab}
  : {chainId, marketScope: 'all', numItems: 100, quoteNativeReadVersion: 1, rankingEpochReadBucket: bucket, rankingEpochVersion: 1, tab};
 const r = await fetch(CONVEX, {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(12000), body: JSON.stringify({path: 'dashboard:feedFirstPage', args, format: 'json'})});
 const j = await r.json();
 if (j.status !== 'success') throw Error('o1 feed ' + (j.errorMessage || r.status));
 return j.value?.page || [];
}
// Older launches: dashboard:feedPage pages the "new" tab with a cursor (100 per page, ~1.5 days per page on Base).
// Walked every 2 minutes until launches are > 5.5 days old (4 pages max), so 1-5 day old o1 tokens reach Final Stretch /
// Graduated like on BasedBot, not only the newest 100.
const deep = new Map(); // chain -> {at, items}
async function deepPages(chainId) {
 const d = deep.get(chainId);
 if (d && Date.now() - d.at < 120000) return d.items;
 const items = [];
 let cursor = null;
 for (let i = 0; i < 4; i++) {
  const r = await fetch(CONVEX, {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(12000), body: JSON.stringify({path: 'dashboard:feedPage', args: {chainId, marketScope: 'all', tab: 'new', paginationOpts: {numItems: 100, cursor}}, format: 'json'})});
  const j = await r.json();
  if (j.status !== 'success') break;
  const page = j.value?.page || [];
  items.push(...page);
  cursor = j.value?.continueCursor;
  if (j.value?.isDone || !cursor || !page.length || Date.now() - Number(page.at(-1)?.launch?.createdAt) > 5.5 * DAY) break;
 }
 if (items.length) deep.set(chainId, {at: Date.now(), items});
 return items.length ? items : d?.items || [];
}
// All reads in one eth_call through Multicall3 (same address on Base, BSC, Ethereum, Robinhood).
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const AGG3 = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
export async function batchCall(chain, calls) {
 const out = [];
 for (let i = 0; i < calls.length; i += 200) {
  const part = calls.slice(i, i + 200);
  const data = encodeFunctionData({abi: AGG3, functionName: 'aggregate3', args: [part.map(([target, callData]) => ({target, allowFailure: true, callData}))]});
  const r = await fetch(rpcFor(chain), {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(15000), body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{to: MULTICALL3, data}, 'latest']})});
  const j = await r.json();
  if (!j.result) continue;
  decodeFunctionResult({abi: AGG3, functionName: 'aggregate3', data: j.result}).forEach((x, k) => { out[i + k] = x.success ? x.returnData : undefined; });
 }
 return out;
}
let listener = () => {};
export const setO1Listener = fn => { listener = fn; };
const state = new Map(); // chain -> {at, rows, loading}
// Identity (logo / name) of every o1 token seen in any feed, kept 3 days: o1 launches B20 tokens faster than the
// 100-row "new" page turns over, so cards that left the page (or graduated) still get their logo.
const identities = new Map(); // chain:token -> {logoUrl, name, symbol, at}
function remember(chain, address, l) {
 const a = String(address || '').toLowerCase();
 if (!/^0x[0-9a-f]{40}$/.test(a) || !l) return;
 identities.set(chain + ':' + a, {logoUrl: l.imageUrl || identities.get(chain + ':' + a)?.logoUrl || '', name: l.name, symbol: l.symbol, quoteSymbol: l.quoteSymbol || identities.get(chain + ':' + a)?.quoteSymbol, at: Date.now()});
 if (identities.size > 20000) identities.delete(identities.keys().next().value);
}
async function latestTrades(chainId) {
 const r = await fetch(CONVEX, {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(12000), body: JSON.stringify({path: 'queries/analytics/transactions:latestTrades', args: {chainId, marketScope: 'all'}, format: 'json'})});
 const j = await r.json();
 return j.status === 'success' && Array.isArray(j.value) ? j.value : [];
}
/** o1 identity rows (logo, name) of a chain for filling any card. */
export function o1Identities(chain) {
 const out = [], cut = Date.now() - 3 * DAY;
 for (const [k, v] of identities) if (k.startsWith(chain + ':') && v.at > cut) out.push({tokenAddress: k.slice(chain.length + 1), logoUrl: v.logoUrl, name: v.name, symbol: v.symbol, protocolName: o1Brand(v.quoteSymbol), protocolId: 'api:o1', social: {}});
 return out;
}
const graduatedAt = new Map(); // chain:token -> time the sell-out was observed
const seenOpen = new Set();      // chain:token seen with launch-pool inventory left (so a later sell-out has a real time)
async function refresh(chain) {
 const chainId = Number(chain);
 const pages = await Promise.allSettled([feed(chainId, 'new'), feed(chainId, 'new', 'standard'), feed(chainId, 'volume24h'), feed(chainId, 'marketCap'), deepPages(chainId)]);
 for (const t of await latestTrades(chainId).catch(() => [])) remember(chain, t.tokenAddress, t.launch);
 const seen = new Set(), rows = [];
 for (const p of pages) for (const x of p.status === 'fulfilled' ? p.value : []) {
  const l = x.launch || {}, s = x.stats || {}, a = String(l.tokenAddress || '').toLowerCase();
  remember(chain, a, l);
  if (!/^0x[0-9a-f]{40}$/.test(a) || seen.has(a)) continue;
  seen.add(a);
  rows.push({l, s, a});
 }
 if (!rows.length) return;
 const pm = POOL_MANAGER[chain].slice(2).padStart(64, '0');
 const res = await batchCall(chain, rows.flatMap(r => [[r.a, '0x18160ddd'], [r.a, '0x70a08231' + pm]])).catch(() => []);
 const now = Date.now();
 const cards = rows.map((r, i) => {
  const supply = res[2 * i] && res[2 * i] !== '0x' ? BigInt(res[2 * i]) : 0n, held = res[2 * i + 1] && res[2 * i + 1] !== '0x' ? BigInt(res[2 * i + 1]) : null;
  const progress = supply > 0n && held !== null ? Math.max(0, Math.min(100, Number((supply - held) * 10000n / supply) / 100)) : undefined;
  const key = chain + ':' + r.a;
  const prev = peaks.get(key);
  if (progress !== undefined && (!prev || progress > prev.peak)) { peaks.set(key, {peak: Math.round(progress * 100) / 100, at: now, grad: prev?.grad || (progress >= DONE && prev && prev.peak < DONE ? now : undefined)}); peaksDirty = true; }
  const pk = peaks.get(key);
  if (pk?.grad && !graduatedAt.has(key)) graduatedAt.set(key, pk.grad);
  // A pool that has traded >= $5K over its life has left the launch stage too (BasedBot lists those under Migrated).
  const traded = Number(r.s.lifetimeVolumeUsd) >= DONE_VOLUME;
  if (progress !== undefined && progress < DONE && !(pk?.peak >= DONE) && !traded) seenOpen.add(key);
  const done = progress >= DONE || pk?.peak >= DONE || traded;
  if (done && seenOpen.has(key) && !graduatedAt.has(key)) { graduatedAt.set(key, now); if (pk) pk.grad = now; peaksDirty = true; }
  const mc = Number(r.s.marketCapUsd), vol = Number(r.s.volume24hUsd);
  return {chainIndex: chain, tokenAddress: r.a, tokenContractAddress: r.a, name: r.l.name || r.l.symbol, symbol: r.l.symbol || '?', logoUrl: r.l.imageUrl || '',
   createdTimestamp: String(r.l.createdAt || ''), protocolName: o1Brand(r.l.quoteSymbol), protocolId: 'api:o1', protocolLogo: null, creatorAddress: String(r.l.creator || '').toLowerCase() || undefined,
   venue: 'Uniswap V4', launchPool: true, bondingPercent: done ? "100" : progress === undefined ? undefined : String(progress), launchUnknown: done && !graduatedAt.has(key) ? true : undefined,
   migratedEndTimestamp: graduatedAt.has(key) ? String(graduatedAt.get(key)) : undefined, quoteSymbol: r.l.quoteSymbol,
   market: {marketCapUsd: mc > 0 ? String(mc) : undefined, ...(Number(r.s.poolLiquidityUsd) > 0 ? {liquidityUsd: String(r.s.poolLiquidityUsd)} : {})},
   o1Volume24h: vol > 0 ? vol : undefined, o1VolumeLifetime: Number(r.s.lifetimeVolumeUsd) > 0 ? Number(r.s.lifetimeVolumeUsd) : undefined, tags: {}, social: {}, source: 'o1'};
 });
 state.set(chain, {at: now, rows: cards});
 savePeaks();
 listener(chain);
 if (graduatedAt.size > 5000) graduatedAt.delete(graduatedAt.keys().next().value);
}
/** o1 cards for one column of `chain` (Base / Robinhood / BSC). */
export function o1Rows(chain, stage) {
 if (!POOL_MANAGER[chain]) return [];
 const st = state.get(chain);
 if (!st || (Date.now() - st.at > 30000 && !st.loading)) {
  state.set(chain, {...(st || {rows: []}), at: st?.at || 0, loading: true});
  refresh(chain).catch(() => {}).finally(() => { const s = state.get(chain); if (s) s.loading = false; });
 }
 const rows = state.get(chain)?.rows || [], now = Date.now();
 const age = t => now - Number(t.createdTimestamp || 0);
 if (stage === 'NEW') return rows.filter(t => age(t) <= DAY && t.bondingPercent !== '100');
 if (stage === 'MIGRATING') return rows.filter(t => t.bondingPercent !== '100' && Number(t.bondingPercent) >= STRETCH && age(t) <= 7 * DAY) // client keeps <= 2 days, older ones only top up quiet chains;
 return rows.filter(t => t.bondingPercent === '100');
}
