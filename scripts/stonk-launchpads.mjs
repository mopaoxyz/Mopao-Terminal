// Stock-paired launchpads with public token lists (read 2026-11-13):
//  - TheStonks (thestonks.exchange, Base): GET /api/coins -> every launch (token, pool, quote = a tokenized stock /
//    WETH / cbBTC / USDC, price in quote, created_at, image, 1h / 24h volume). Each launch is a single-sided Aerodrome
//    Slipstream position; quote prices in USD come from its own /api/dex-prices.
//  - BaseStonk (basestonk.io, Base + Robinhood): GET api.basestonk.io/api/launchpad/tokens?sort=age -> launches with
//    market cap, holders, 24h volume. Every launch opens straight into a Uniswap v4 pool (progressBps is always 100%).
// Neither has a curve, so both use the launch-pool rule shared with o1 / Pangea / pickhooks: share of the supply bought
// out of the pool (supply - balance held by the pool / PoolManager), Final Stretch >= 3%, Graduated once >= 15% (highest
// share seen, kept on disk), graduation time = when the crossing was observed.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {batchCall} from './o1-launchpad.mjs';

const STRETCH = 3, DONE = 15, DAY = 86400000;
const UA = {'user-agent': 'Mozilla/5.0', accept: 'application/json'};
const getJson = async url => { const r = await fetch(url, {headers: UA, signal: AbortSignal.timeout(20000)}); if (!r.ok) throw Error(url + ' ' + r.status); return r.json(); };
const PEAK_FILE = '.cache/stonk-peaks.json';
const peaks = new Map(Object.entries((() => { try { return JSON.parse(readFileSync(PEAK_FILE, 'utf8')); } catch { return {}; } })()));
let dirty = false;
const savePeaks = () => { if (!dirty) return; dirty = false; const cut = Date.now() - 30 * DAY; for (const [k, v] of peaks) if (v.at < cut) peaks.delete(k);
 try { mkdirSync('.cache', {recursive: true}); writeFileSync(PEAK_FILE, JSON.stringify(Object.fromEntries(peaks))); } catch {} };
let listener = () => {};
export const setStonkListener = fn => { listener = fn; };

// Supply and pool balance for each row in one multicall per chain; sets bondingPercent / graduation fields.
async function applyProgress(chain, rows) {
 const res = await batchCall(chain, rows.flatMap(r => [[r.tokenAddress, '0x18160ddd'], [r.tokenAddress, '0x70a08231' + r.holder.slice(2).padStart(64, '0')]])).catch(() => []);
 const now = Date.now();
 rows.forEach((r, i) => {
  const s = res[2 * i] && res[2 * i] !== '0x' ? BigInt(res[2 * i]) : 0n, h = res[2 * i + 1] && res[2 * i + 1] !== '0x' ? BigInt(res[2 * i + 1]) : null;
  const progress = s > 0n && h !== null ? Math.max(0, Math.min(100, Number((s - h) * 10000n / s) / 100)) : undefined;
  const key = chain + ':' + r.tokenAddress, prev = peaks.get(key);
  if (progress !== undefined && (!prev || progress > prev.peak)) {
   peaks.set(key, {peak: progress, at: now, open: prev?.open || progress < DONE, grad: prev?.grad || (progress >= DONE && prev?.open ? now : undefined)}); dirty = true;
  }
  const pk = peaks.get(key), done = pk?.peak >= DONE;
  if (r.supplyUnits === undefined && s > 0n) r.supplyUnits = Number(s / 10n ** 18n);
  r.bondingPercent = done ? '100' : progress === undefined ? undefined : String(progress);
  r.migratedEndTimestamp = done && pk.grad ? String(pk.grad) : undefined;
  r.launchUnknown = done && !pk.grad ? true : undefined;
  delete r.holder;
 });
}

// ---- TheStonks
let stonks = {at: 0, rows: [], loading: false};
async function refreshStonks() {
 const now = Date.now();
 const coins = ((await getJson('https://www.thestonks.exchange/api/coins')).coins || []).filter(c => /^0x[0-9a-f]{40}$/i.test(c.token || '') && now - Number(c.created_at) * 1000 <= 7.5 * DAY);
 const quotes = [...new Set(coins.map(c => String(c.quote).toLowerCase()))];
 const usd = {};
 for (let i = 0; i < quotes.length; i += 40) {
  const body = await getJson('https://www.thestonks.exchange/api/dex-prices?addrs=' + quotes.slice(i, i + 40).join(',') + '&quotes=').catch(() => null);
  for (const [k, p] of Object.entries(body?.prices || {})) if (Number(p?.best?.priceUsd) > 0) usd[k.toLowerCase()] = Number(p.best.priceUsd);
 }
 const rows = coins.map(c => {
  const a = c.token.toLowerCase(), q = usd[String(c.quote).toLowerCase()], supply = Number(c.total_supply) / 1e18;
  const mc = q && Number(c.price_quote) > 0 && supply > 0 ? Number(c.price_quote) * q * supply : undefined, v1 = Number(c.volume_1h_quote) * (q || 0);
  return {chainIndex: '8453', tokenAddress: a, tokenContractAddress: a, name: c.name || c.symbol, symbol: c.symbol || '?', logoUrl: c.image || '',
   createdTimestamp: String(Number(c.created_at) * 1000), protocolName: 'TheStonks', protocolId: 'api:thestonks', protocolLogo: null, creatorAddress: String(c.creator || '').toLowerCase() || undefined,
   venue: 'Aerodrome', launchPool: true, quoteTokenAddress: String(c.quote).toLowerCase(), holder: String(c.pool).toLowerCase(),
   market: {marketCapUsd: mc ? String(mc) : undefined, ...(v1 > 0 ? {volumeUsd1h: String(v1)} : {}), ...(Number(c.trades_1h) > 0 ? {txCount1h: String(c.trades_1h)} : {})},
   tags: {}, social: Object.fromEntries(Object.entries({website: c.website, x: c.twitter, telegram: c.telegram}).filter(([, v]) => typeof v === 'string' && /^https?:/.test(v))), source: 'thestonks'};
 }).filter(r => /^0x[0-9a-f]{40}$/.test(r.holder));
 await applyProgress('8453', rows);
 stonks = {at: Date.now(), rows, loading: false};
 savePeaks();
 listener('8453');
}

// ---- BaseStonk
const BS_CHAIN = {base: '8453', robinhood: '4663'};
const bs = new Map(); // chain -> {at, rows, loading}
async function refreshBaseStonk(chain) {
 const name = Object.keys(BS_CHAIN).find(k => BS_CHAIN[k] === chain), now = Date.now(), items = [];
 for (let off = 0; off < 500; off += 100) {
  const body = await getJson(`https://api.basestonk.io/api/launchpad/tokens?sort=age&limit=100&offset=${off}&chain=${name}`);
  const page = body.tokens || [];
  items.push(...page);
  if (!body.hasNext || !page.length || now - Date.parse(page.at(-1).createdAt) > 5.5 * DAY) break;
 }
 const rows = items.filter(t => /^0x[0-9a-f]{40}$/i.test(t.address || '') && /^0x[0-9a-f]{40}$/i.test(t.venue || '') && now - Date.parse(t.createdAt) <= 7.5 * DAY && !t.impersonating).map(t => {
  const a = t.address.toLowerCase();
  return {chainIndex: chain, tokenAddress: a, tokenContractAddress: a, name: t.name || t.symbol, symbol: t.symbol || '?',
   logoUrl: t.imageUrl || t.logoUrl || `https://api.basestonk.io/api/img/${a}?w=128${chain === '4663' ? '&chain=robinhood' : ''}`,
   createdTimestamp: String(Date.parse(t.createdAt)), protocolName: 'BaseStonk', protocolId: 'api:basestonk', protocolLogo: null, creatorAddress: String(t.creator || '').toLowerCase() || undefined,
   venue: 'Uniswap V4', launchPool: true, quoteTokenAddress: String(t.pairToken || '').toLowerCase() || undefined, holder: t.venue.toLowerCase(),
   market: {marketCapUsd: Number(t.marketcapUsd) > 0 ? String(t.marketcapUsd) : undefined, ...(Number(t.liquidityUsd) > 0 ? {liquidityUsd: String(t.liquidityUsd)} : {})},
   tags: Number(t.holders) > 0 ? {totalHolders: String(t.holders)} : {}, social: {}, source: 'basestonk'};
 });
 await applyProgress(chain, rows);
 bs.set(chain, {at: Date.now(), rows, loading: false});
 savePeaks();
 listener(chain);
}

// ---- stonx (stonx.ai, Base + Robinhood): Doppler curves under stonx's integrator addresses, read from its public
// Doppler indexer (POST stonx.ai/indexer[/4663], GraphQL "pools"): real curve progress (graduationPercentage), migrated /
// migratedAt. Market cap is reported x1e18. Images come from the token's metadata JSON (stonx.ai/u/<id>.json).
const STONX_URL = {'8453': 'https://stonx.ai/indexer', '4663': 'https://stonx.ai/indexer/4663'};
const STONX_INTEGRATORS = ['0xa64659b5a725277c14cb206ec6f840c9e11cd383', '0x002b6aeacd7a387ea5625cffefb294c733dad488'];
const STONX_Q = 'query P($where: poolFilter, $after: String) { pools(where: $where, orderBy: "createdAt", orderDirection: "desc", limit: 100, after: $after) { items { createdAt marketCapUsd dayVolumeUsd holderCount graduationPercentage migrated migratedAt baseToken { address name symbol image tokenUri creatorAddress } quoteToken { address symbol } } pageInfo { endCursor hasNextPage } } }';
const stonx = new Map(), stonxImg = new Map();
async function refreshStonx(chain) {
 const since = Math.floor(Date.now() / 1000 - 7.5 * 86400), items = [];
 let after = null;
 for (let i = 0; i < 5; i++) {
  const r = await fetch(STONX_URL[chain], {method: 'POST', headers: {...UA, 'content-type': 'application/json'}, signal: AbortSignal.timeout(20000),
   body: JSON.stringify({query: STONX_Q, variables: {where: {chainId_in: [Number(chain)], isCreatorCoin: false, isContentCoin: false, createdAt_gte: String(since), integrator_in: STONX_INTEGRATORS}, after}})});
  const p = (await r.json())?.data?.pools;
  if (!p) break;
  items.push(...p.items);
  if (!p.pageInfo?.hasNextPage) break;
  after = p.pageInfo.endCursor;
 }
 for (const x of items) {
  const uri = x.baseToken?.tokenUri;
  if (!x.baseToken?.image && /^https:\/\/stonx\.ai\//.test(uri || '') && !stonxImg.has(uri)) {
   stonxImg.set(uri, '');
   const m = await getJson(uri).catch(() => null);
   if (typeof m?.image === 'string' && /^https?:/.test(m.image)) stonxImg.set(uri, m.image);
  }
 }
 const rows = items.filter(x => /^0x[0-9a-f]{40}$/i.test(x.baseToken?.address || '')).map(x => {
  const a = x.baseToken.address.toLowerCase(), mc = Number(x.marketCapUsd) / 1e18, g = Number(x.graduationPercentage);
  return {chainIndex: chain, tokenAddress: a, tokenContractAddress: a, name: x.baseToken.name || x.baseToken.symbol, symbol: x.baseToken.symbol || '?',
   logoUrl: x.baseToken.image || stonxImg.get(x.baseToken.tokenUri) || '', createdTimestamp: String(Number(x.createdAt) * 1000),
   protocolName: 'stonx', protocolId: 'api:stonx', protocolLogo: null, creatorAddress: String(x.baseToken.creatorAddress || '').toLowerCase() || undefined,
   venue: x.migrated ? 'Uniswap V4' : 'Bonding curve', bondingPercent: x.migrated ? '100' : Number.isFinite(g) ? String(Math.min(99.9, g)) : undefined,
   migratedEndTimestamp: x.migrated && Number(x.migratedAt) > 0 ? String(Number(x.migratedAt) * 1000) : undefined, launchUnknown: x.migrated && !(Number(x.migratedAt) > 0) ? true : undefined,
   quoteTokenAddress: String(x.quoteToken?.address || '').toLowerCase() || undefined, quoteSymbol: x.quoteToken?.symbol,
   market: {marketCapUsd: mc > 0 ? String(mc) : undefined}, tags: Number(x.holderCount) > 0 ? {totalHolders: String(x.holderCount)} : {}, social: {}, source: 'stonx'};
 });
 stonx.set(chain, {at: Date.now(), rows, loading: false});
 listener(chain);
}

// ---- feel.cash (Base; Robinhood / Solana idle): Doppler launches (integrator 0x3879b1ee…, addresses end in "fee1"),
// public list api.feel.cash/v1/launches?sort=new&chain=base (~1.5 days per 100). It has no curve progress / graduation
// field, so it feeds New and names / logos the stream's Doppler cards of these tokens.
const FEEL_CHAIN = {'8453': 'base', '4663': 'robinhood'};
const feel = new Map();
async function refreshFeel(chain) {
 const body = await getJson(`https://api.feel.cash/v1/launches?sort=new&limit=100&chain=${FEEL_CHAIN[chain]}`);
 const rows = (body.launches || []).filter(x => /^0x[0-9a-f]{40}$/i.test(x.contractAddress || '')).map(x => {
  const a = x.contractAddress.toLowerCase(), m = x.metrics || {};
  return {chainIndex: chain, tokenAddress: a, tokenContractAddress: a, name: x.name || x.symbol, symbol: x.symbol || '?', logoUrl: x.imageThumbnailUrl || x.imageUrl || '',
   createdTimestamp: String(Date.parse(x.launchedAt) || ''), protocolName: 'feel.cash', protocolId: 'api:feelcash', protocolLogo: null,
   venue: 'Bonding curve', quoteTokenAddress: String(x.market?.numeraireAddress || '').toLowerCase() || undefined, quoteSymbol: x.market?.numeraireSymbol,
   market: {marketCapUsd: Number(m.marketCapUsd) > 0 ? String(m.marketCapUsd) : undefined, ...(Number(m.liquidityUsd) > 0 ? {liquidityUsd: String(m.liquidityUsd)} : {})},
   tags: Number(m.holders) > 0 ? {totalHolders: String(m.holders)} : {}, social: Object.fromEntries(Object.entries(x.socials || {}).filter(([k, v]) => ['x', 'telegram', 'website'].includes(k) && typeof v === 'string' && /^https?:/.test(v))), source: 'feelcash'};
 });
 feel.set(chain, {at: Date.now(), rows, loading: false});
 listener(chain);
}

// ---- Occupy (occupy.virtuals.io, Base): Virtuals' stock-paired Doppler launchpad. Public list
// occupy-api.virtuals.io/api/virtuals?chain=BASE&sort=launchedAt:desc (status UNDERGRAD / graduated, graduatedAt, mcapUsd).
// Idle since mid-October 2026; refreshed every 10 min and used to name / date its tokens (graduation time when given).
const occupy = {at: 0, rows: [], loading: false};
async function refreshOccupy() {
 const items = [];
 for (let p = 1; p <= 5; p++) {
  const body = await getJson(`https://occupy-api.virtuals.io/api/virtuals?chain=BASE&page=${p}&pageSize=100&sort=launchedAt:desc`);
  items.push(...(body.data || []));
  if (p >= (body.meta?.pagination?.pageCount || 1)) break;
 }
 occupy.rows = items.filter(x => /^0x[0-9a-f]{40}$/i.test(x.tokenAddress || '')).map(x => {
  const a = x.tokenAddress.toLowerCase(), grad = x.status !== 'UNDERGRAD' && Boolean(x.graduatedAt || x.lpCreatedAt);
  return {chainIndex: '8453', tokenAddress: a, tokenContractAddress: a, name: x.name || x.symbol, symbol: x.symbol || '?', logoUrl: typeof x.image === 'string' ? x.image : x.image?.url || '',
   createdTimestamp: String(Date.parse(x.launchedAt) || ''), protocolName: 'Occupy', protocolId: 'api:occupy', protocolLogo: null, creatorAddress: String(x.creatorWallet || '').toLowerCase() || undefined,
   venue: grad ? 'Uniswap V4' : 'Bonding curve', bondingPercent: grad ? '100' : undefined, migratedEndTimestamp: grad && x.graduatedAt ? String(Date.parse(x.graduatedAt)) : undefined,
   quoteTokenAddress: String(x.quoteToken?.address || '').toLowerCase() || undefined, quoteSymbol: x.quoteToken?.symbol,
   market: {marketCapUsd: Number(x.mcapUsd) > 0 ? String(x.mcapUsd) : undefined, ...(Number(x.volume1h) > 0 ? {volumeUsd1h: String(x.volume1h)} : {})},
   tags: Number(x.holderCount) > 0 ? {totalHolders: String(x.holderCount)} : {}, social: {}, source: 'occupy'};
 });
 occupy.at = Date.now(); occupy.loading = false;
 listener('8453');
}

// ---- Trench (trench.today; Ethereum + Robinhood, addresses end in "bbbb"): public lists
// /api/v3/tokens/list?chain=eth|robinhood&type=new_pair|graduated (name, image, created_at, market_cap). No progress field:
// New + Graduated (its own graduated list, undated) + names / logos for stream cards.
const TRENCH_CHAIN = {'1': 'eth', '4663': 'robinhood'};
const trench = new Map();
async function refreshTrench(chain) {
 const rows = [];
 for (const type of ['new_pair', 'graduated']) {
  const body = await getJson(`https://trench.today/api/v3/tokens/list?chain=${TRENCH_CHAIN[chain]}&type=${type}&page=1&limit=50`).catch(() => null);
  for (const x of body?.data?.data || []) {
   if (!/^0x[0-9a-f]{40}$/i.test(x.address || '')) continue;
   const a = x.address.toLowerCase(), grad = type === 'graduated';
   rows.push({chainIndex: chain, tokenAddress: a, tokenContractAddress: a, name: x.name || x.ticker, symbol: x.ticker || '?', logoUrl: x.image_url || '',
    createdTimestamp: String(Date.parse(x.created_at) || ''), protocolName: 'Trench', protocolId: 'api:trench', protocolLogo: null,
    venue: grad ? 'Uniswap' : 'Bonding curve', bondingPercent: grad ? '100' : undefined, launchUnknown: grad ? true : undefined, quoteSymbol: x.quote_symbol,
    market: {marketCapUsd: Number(x.market_cap) > 0 ? String(x.market_cap) : undefined}, tags: {}, social: {}, source: 'trench'});
  }
 }
 trench.set(chain, {at: Date.now(), rows, loading: false});
 listener(chain);
}

const split = (rows, stage) => {
 const now = Date.now(), age = t => now - Number(t.createdTimestamp || 0);
 if (stage === 'NEW') return rows.filter(t => t.bondingPercent !== '100' && age(t) <= DAY);
 if (stage === 'MIGRATING') return rows.filter(t => t.bondingPercent !== '100' && Number(t.bondingPercent) >= STRETCH && age(t) <= 7 * DAY); // client keeps <= 2 days, older ones only top up quiet chains
 return rows.filter(t => t.bondingPercent === '100');
};
/** All stonx rows of a chain (any age / progress): names and logos for stream cards of these tokens. */
export const stonxIdentities = chain => [...(stonx.get(chain)?.rows || []), ...(feel.get(chain)?.rows || []), ...(chain === '8453' ? occupy.rows : []), ...(trench.get(chain)?.rows || [])];
/** TheStonks + BaseStonk + stonx cards of one chain for one column. */
export function stonkRows(chain, stage) {
 const out = [];
 if (chain === '8453') {
  if (Date.now() - stonks.at > 60000 && !stonks.loading) { stonks.loading = true; refreshStonks().catch(() => { stonks.loading = false; }); }
  out.push(...split(stonks.rows, stage));
 }
 if (chain === '8453' || chain === '4663') {
  const st = bs.get(chain);
  if (!st || (Date.now() - st.at > 60000 && !st.loading)) {
   bs.set(chain, {rows: st?.rows || [], at: st?.at || 0, loading: true});
   refreshBaseStonk(chain).catch(() => { const s = bs.get(chain); if (s) s.loading = false; });
  }
  out.push(...split(bs.get(chain)?.rows || [], stage));
 }
 if (chain === '8453') {
  if (Date.now() - occupy.at > 600000 && !occupy.loading) { occupy.loading = true; refreshOccupy().catch(() => { occupy.loading = false; }); }
  out.push(...split(occupy.rows.filter(t => t.bondingPercent === '100' || Date.now() - Number(t.createdTimestamp) <= DAY), stage));
 }
 if (TRENCH_CHAIN[chain]) {
  const st = trench.get(chain);
  if (!st || (Date.now() - st.at > 120000 && !st.loading)) {
   trench.set(chain, {rows: st?.rows || [], at: st?.at || 0, loading: true});
   refreshTrench(chain).catch(() => { const s = trench.get(chain); if (s) s.loading = false; });
  }
  const rows = trench.get(chain)?.rows || [];
  if (stage === 'NEW') out.push(...rows.filter(t => t.bondingPercent !== '100' && Date.now() - Number(t.createdTimestamp) <= DAY));
  if (stage === 'MIGRATED') out.push(...rows.filter(t => t.bondingPercent === '100'));
 }
 if (FEEL_CHAIN[chain]) {
  const st = feel.get(chain);
  if (!st || (Date.now() - st.at > 60000 && !st.loading)) {
   feel.set(chain, {rows: st?.rows || [], at: st?.at || 0, loading: true});
   refreshFeel(chain).catch(() => { const s = feel.get(chain); if (s) s.loading = false; });
  }
  if (stage === 'NEW') out.push(...(feel.get(chain)?.rows || []).filter(t => Date.now() - Number(t.createdTimestamp) <= DAY));
 }
 if (STONX_URL[chain]) {
  const st = stonx.get(chain);
  if (!st || (Date.now() - st.at > 60000 && !st.loading)) {
   stonx.set(chain, {rows: st?.rows || [], at: st?.at || 0, loading: true});
   refreshStonx(chain).catch(() => { const s = stonx.get(chain); if (s) s.loading = false; });
  }
  out.push(...split(stonx.get(chain)?.rows || [], stage));
 }
 return out;
}
