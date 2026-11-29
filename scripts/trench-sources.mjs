// Extra "New" sources for chains OKX memepump covers thinly (Base, Ethereum, Robinhood).
// Every token is mapped to the OKX memepump shape the Trenches cards already read.
// Unknown values stay undefined (rendered "—"); nothing is estimated or defaulted to 0.
import {EVM_CHAINS, SOLANA, validAddress} from '../shared/chains.mjs';
import {nativeUsd} from './native-prices.mjs';
import {fourFetch} from './four-limit.mjs';
import {geckoTokenLinks} from './gecko-info.mjs';

const num = v => v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v);
const str = v => v === undefined ? undefined : String(v);
const positive = v => (v = num(v)) !== undefined && v > 0 ? v : undefined;
const STABLES = new Set([
 '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xdac17f958d2ee523a2206206994597c13d831ec7', // Ethereum USDC/USDT
 '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x50c5725949a6f0c72e6c4a641f24049a917db0cb', // Base USDC/DAI
 '0x5fc5360d0400a0fd4f2af552add042d716f1d168', // Robinhood USDG
]);
const SOL_STABLES = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
async function getJson(url, headers = {}) {
 const response = await fetch(url, {signal: AbortSignal.timeout(12000), headers: {accept: 'application/json', ...headers}});
 if (!response.ok) throw Error(`Source unavailable (${response.status})`);
 return response.json();
}
function token({chain, address, name, symbol, logo, createdMs, quote, protocolId, protocolName, creator, marketCap, volume1h, buys1h, sells1h, holders, source, bonding, migratedMs, tags = {}, social = {}, venue}) {
 return {
  venue,
  bondingPercent: str(bonding), migratedEndTimestamp: str(migratedMs),
  chainIndex: chain, tokenAddress: address, tokenContractAddress: address, name: name || symbol || 'Unknown', symbol: symbol || '?', logoUrl: logo || '',
  createdTimestamp: str(createdMs), quoteTokenAddress: quote, protocolId, protocolName, protocolLogo: null, creatorAddress: creator,
  market: {marketCapUsd: str(marketCap), volumeUsd1h: str(volume1h), buyTxCount1h: str(buys1h), sellTxCount1h: str(sells1h), txCount1h: buys1h !== undefined && sells1h !== undefined ? String(buys1h + sells1h) : undefined},
  tags: {totalHolders: str(holders), ...tags}, social, source,
 };
}

/** Zora coins (Base): newest first, straight from Zora's public explore API. */
export async function zoraNew() {
 const headers = process.env.ZORA_API_KEY ? {'api-key': process.env.ZORA_API_KEY} : {};
 const body = await getJson('https://api-sdk.zora.engineering/explore?listType=NEW&count=40', headers);
 return (body.exploreList?.edges || []).map(e => e.node).filter(n => n && n.chainId === 8453 && !n.platformBlocked && validAddress('8453', n.address)).map(n => {
  // Zora's marketCap field lags for brand-new coins; price x supply from the same response is exact.
  const price = positive(n.tokenPrice?.priceInUsdc), supply = positive(n.totalSupply);
  return token({chain: '8453', address: n.address, name: n.name, symbol: n.symbol, logo: n.mediaContent?.previewImage?.small || n.mediaContent?.previewImage?.medium,
   createdMs: Date.parse(n.createdAt) || undefined, quote: n.poolCurrencyToken?.address, protocolId: 'zora', protocolName: 'Zora', creator: n.creatorAddress,
   marketCap: price && supply ? price * supply : positive(n.marketCap), holders: positive(n.uniqueHolders), source: 'zora'});
 });
}

/** Clanker deployments (Base, and any other trade chain Clanker reports). The API caps limit at 20. */
export async function clankerNew() {
 const body = await getJson('https://www.clanker.world/api/tokens?sort=desc&page=1&limit=20');
 return (body.data || []).filter(t => EVM_CHAINS[String(t.chain_id)] && validAddress(String(t.chain_id), t.contract_address)).map(t => {
  const chain = String(t.chain_id), price = positive(t.priceUsd), supply = positive(t.supply);
  return token({chain, address: t.contract_address, name: t.name, symbol: t.symbol, logo: t.img_url, createdMs: Date.parse(t.deployed_at || t.created_at) || undefined,
   quote: t.pair === 'WETH' ? EVM_CHAINS[chain].wrapped : undefined, protocolId: 'clanker', protocolName: 'Clanker', creator: t.msg_sender,
   marketCap: price && supply ? price * supply / 1e18 : undefined, source: 'clanker'});
 });
}

const dexName = (id, chain) => String(id || '').replace(new RegExp(`-(${chain === SOLANA ? 'solana' : EVM_CHAINS[chain].gecko + '|' + EVM_CHAINS[chain].key}|ethereum|base|robinhood|solana)$`), '')
 .split(/[-_]/).map(w => /^v\d+$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** Newest pools on every DEX of the network, via the Spot server's paced GeckoTerminal queue. */
export async function geckoNewPools(chain) {
 const body = await getJson(`http://127.0.0.1:3104/api/markets/new-pools?chain=${chain}`);
 const tokens = new Map((body.included || []).filter(i => i.type === 'token').map(i => [i.id, i.attributes || {}]));
 const wrapped = chain === SOLANA ? 'So11111111111111111111111111111111111111112' : EVM_CHAINS[chain].wrapped, seen = new Set(), out = [];
 for (const p of body.data || []) {
  const a = p.attributes || {}, base = tokens.get(p.relationships?.base_token?.data?.id) || {}, quote = tokens.get(p.relationships?.quote_token?.data?.id) || {};
  const address = chain === SOLANA ? String(base.address || '') : String(base.address || '').toLowerCase();
  // The launched token is the base side; skip pools whose base is the native coin or a stablecoin.
  if (!validAddress(chain, address) || address === wrapped || STABLES.has(address) || SOL_STABLES.has(address) || seen.has(address)) continue;
  seen.add(address);
  const dexId = p.relationships?.dex?.data?.id;
  out.push(token({chain, address, name: base.name, symbol: base.symbol, logo: base.image_url && !/missing/.test(base.image_url) ? base.image_url : undefined,
   createdMs: Date.parse(a.pool_created_at) || undefined, quote: quote.address, protocolId: 'dex:' + dexId, protocolName: dexName(dexId, chain),
   // Fresh memecoins report no circulating cap; FDV (price x total supply) is what terminals show as MC.
   marketCap: positive(a.market_cap_usd) ?? positive(a.fdv_usd), volume1h: num(a.volume_usd?.h1), buys1h: num(a.transactions?.h1?.buys), sells1h: num(a.transactions?.h1?.sells), social: geckoTokenLinks(base), source: 'geckoterminal'}));
 }
 return out;
}

/** Sources per chain, with how often each may be polled while someone views the New column. */
export const NEW_SOURCES = {
 '8453': [{id: 'zora', every: 3000, load: zoraNew}, {id: 'clanker', every: 3000, load: clankerNew}, {id: 'gecko', every: 20000, load: () => geckoNewPools('8453')}],
 '1': [{id: 'clanker', every: 3000, load: clankerNew}, {id: 'gecko', every: 20000, load: () => geckoNewPools('1')}],
 '4663': [{id: 'gecko', every: 20000, load: () => geckoNewPools('4663')}],
 '99901': [{id: 'gecko', every: 20000, load: () => geckoNewPools('99901')}],
};

// ---- Fallback feeds used while OKX memepump is unavailable (quota/outage) ----------------------------
const BSC_STABLE_QUOTES = {USDT: '0x55d398326f99059ff775485246999027b3197955', USD1: '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d', USDC: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'};
const FOUR_LIST = {NEW: {type: 'NEW', listType: 'NOR'}, MIGRATING: {type: 'PROGRESS', listType: 'NOR'}, MIGRATED: {type: 'NEW', listType: 'NOR_DEX'}};
/** four.meme (BSC) public token search. Market cap is quoted in the pair asset; converted only for BNB and USD stables. */
export async function fourMemeList(stage) {
 const response = await fourFetch('https://four.meme/meme-api/v1/public/token/search', {method: 'POST',
  headers: {'content-type': 'application/json', accept: 'application/json'}, body: JSON.stringify({...FOUR_LIST[stage], pageIndex: 1, pageSize: 40, sort: 'DESC'})});
 const body = await response.json();
 if (!response.ok || body.code !== 0 || !Array.isArray(body.data)) throw Error('four.meme unavailable');
 const bnb = await nativeUsd('56').catch(() => null);
 return body.data.filter(t => validAddress('56', t.tokenAddress)).map(t => {
  const quoteUsd = t.symbol === 'BNB' ? bnb : BSC_STABLE_QUOTES[t.symbol] ? 1 : null, cap = positive(t.cap), progress = num(t.progress);
  return token({chain: '56', address: String(t.tokenAddress).toLowerCase(), name: t.name, symbol: t.shortName,
   logo: t.img ? (String(t.img).startsWith('http') ? t.img : 'https://static.four.meme' + t.img) : undefined,
   createdMs: num(t.createDate), quote: t.symbol === 'BNB' ? EVM_CHAINS['56'].wrapped : BSC_STABLE_QUOTES[t.symbol], protocolId: 'fourmeme', protocolName: 'Four.meme', creator: t.userAddress,
   // four.meme reports no graduation time; the Graduated column then orders by launch time.
   marketCap: cap && quoteUsd ? cap * quoteUsd : undefined, volume1h: num(t.hourVol), holders: positive(t.hold), bonding: progress !== undefined ? progress * 100 : undefined, source: 'fourmeme'});
 });
}

const TRACKER_LIST = {NEW: 'latest', MIGRATING: 'multi/graduating', MIGRATED: 'multi/graduated'};
const MARKET_NAMES = {pumpfun: 'Pump.fun', 'pumpfun-amm': 'PumpSwap', 'meteora-curve': 'Meteora DBC', 'raydium-launchpad': 'LaunchLab', boop: 'Boop', moonshot: 'Moonshot', 'raydium-cpmm': 'Raydium CPMM', 'raydium-v4': 'Raydium', 'meteora-damm-v2': 'Meteora DAMM'};
const marketName = m => MARKET_NAMES[m] || String(m || '').split(/[-_]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
/** Solana Tracker data API (key in SOLANA_TRACKER_API_KEY): latest launches, graduating and graduated tokens. */
export async function trackerList(stage) {
 if (!process.env.SOLANA_TRACKER_API_KEY) throw Error('Solana Tracker key missing');
 const rows = await getJson('https://data.solanatracker.io/tokens/' + TRACKER_LIST[stage], {'x-api-key': process.env.SOLANA_TRACKER_API_KEY});
 if (!Array.isArray(rows)) throw Error('Unexpected Solana Tracker response');
 return rows.filter(r => validAddress(SOLANA, r.token?.mint)).map(r => {
  const t = r.token, pools = Array.isArray(r.pools) ? r.pools : [];
  // Launch pool = the curve; for graduated tokens the newest pool is the AMM it migrated to.
  const curve = pools.find(p => p.curvePercentage !== undefined) || pools[0] || {}, newest = [...pools].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] || {};
  const main = stage === 'MIGRATED' ? newest : curve, risk = r.risk || {}, socials = t.strictSocials || {}, created = num(t.creation?.created_time);
  return token({chain: SOLANA, address: t.mint, name: t.name, symbol: t.symbol, logo: t.image, createdMs: created ? created * 1000 : num(curve.createdAt),
   quote: main.quoteToken, protocolId: 'st:' + (curve.market || ''), protocolName: marketName(curve.market), creator: t.creation?.creator || curve.deployer,
   venue: stage === 'MIGRATED' ? marketName(newest.market) : 'Bonding curve',
   marketCap: positive(main.marketCap?.usd), holders: positive(r.holders), bonding: stage === 'MIGRATED' ? 100 : num(curve.curvePercentage),
   migratedMs: stage === 'MIGRATED' ? num(newest.createdAt) : undefined,
   tags: {top10HoldingsPercent: str(positive(risk.top10)), // 0 with holders means "not computed" -> unknown
    devHoldingsPercent: str(num(risk.dev?.percentage)), snipersPercent: str(num(risk.snipers?.totalPercentage)),
    insidersPercent: str(num(risk.insiders?.totalPercentage)), bundlersPercent: str(num(risk.bundlers?.totalPercentage))},
   social: {x: socials.twitter, website: socials.website, telegram: socials.telegram}, source: 'solanatracker'});
 });
}

/** Lists that replace OKX memepump per chain/stage while it is down. Base/Ethereum/Robinhood New already merge NEW_SOURCES. */
export const FALLBACK_SOURCES = {
 [SOLANA]: {
  NEW: [{id: 'jup:NEW', every: 3000, load: () => jupGems('NEW')}, {id: 'st:NEW', every: Number(process.env.SOLANA_TRACKER_FEED_MS) || 5000, load: () => trackerList('NEW')}],
  MIGRATING: [{id: 'jup:MIGRATING', every: 4000, load: () => jupGems('MIGRATING')}, {id: 'st:MIGRATING', every: 15000, load: () => trackerList('MIGRATING')}],
  MIGRATED: [{id: 'jup:MIGRATED', every: 5000, load: () => jupGems('MIGRATED')}, {id: 'st:MIGRATED', every: 15000, load: () => trackerList('MIGRATED')}],
 },
 // Base / Ethereum / Robinhood: Graduated comes only from real migrations seen on-chain (scripts/trench-evm-stream.mjs).
 // GeckoTerminal "new pools" were used here before, but a new pool is not a graduation (minutes-old direct launches
 // such as NAMTRA / SYNROUTER showed as Graduated), so they are no longer a Graduated source.
 '56': {
  NEW: [{id: 'four:NEW', every: 3000, load: () => fourMemeList('NEW')}],
  MIGRATING: [{id: 'four:MIGRATING', every: 6000, load: () => fourMemeList('MIGRATING')}],
  MIGRATED: [{id: 'four:MIGRATED', every: 10000, load: () => fourMemeList('MIGRATED')}],
 },
};

// ---- Virtuals Protocol launches (Base / Ethereum / Robinhood): its own API, newest first -----------------
// Curve tokens (UNDERGRAD) use preToken as the address; MC = mcapInVirtual x VIRTUAL price. The API's status
// filter is ignored server-side, so graduated rows are dropped here and only fresh launches are used for New.
const VIRTUALS_CHAIN = {'8453': 'BASE', '1': 'ETH', '4663': 'ROBINHOOD'};
const VIRTUAL_TOKEN_BASE = '0x0b3e328455c4059eeb9e3f84b5543f74e24e7e1b';
export async function virtualsNew(chain) {
 const query = new URLSearchParams({'pagination[pageSize]': '30', 'sort[0]': 'createdAt:desc', 'filters[chain]': VIRTUALS_CHAIN[chain]});
 const body = await getJson('https://api.virtuals.io/api/virtuals?' + query, {'user-agent': 'Mozilla/5.0'});
 const {tokenPricesUsd} = await import('./native-prices.mjs');
 const virtual = (await tokenPricesUsd('8453', [VIRTUAL_TOKEN_BASE]).catch(() => new Map())).get(VIRTUAL_TOKEN_BASE)?.price ?? null;
 return (body.data || []).filter(v => v.status === 'UNDERGRAD' && validAddress(chain, v.preToken || '')).map(v => {
  const links = v.socials?.VERIFIED_LINKS || {};
  return token({chain, address: String(v.preToken).toLowerCase(), name: String(v.name || '').replace(/ by Virtuals$/i, ''), symbol: v.symbol, logo: v.image?.url,
   createdMs: Date.parse(v.launchedAt || v.createdAt) || undefined, protocolId: 'virtuals', protocolName: 'Virtuals', creator: v.walletAddress,
   marketCap: virtual && positive(v.mcapInVirtual) ? v.mcapInVirtual * virtual : undefined, volume1h: num(v.volume1h), holders: positive(v.holderCount),
   tags: {devHoldingsPercent: str(num(v.devHoldingPercentage)), top10HoldingsPercent: str(positive(v.top10HolderPercentage))},
   social: {x: links.TWITTER, website: links.WEBSITE, telegram: links.TELEGRAM}, source: 'virtuals'});
 });
}
for (const chain of Object.keys(VIRTUALS_CHAIN)) (NEW_SOURCES[chain] ||= []).push({id: 'virtuals:' + chain, every: 15000, load: () => virtualsNew(chain)});

// ---- Solana: Jupiter Pro "Gems" (datapi.jup.ag, free, no key) -----------------------------------------
// New / About to graduate / Graduated across every Solana launchpad Jupiter indexes (pump.fun, Meteora DBC and its
// partners, letsbonk.fun, Raydium LaunchLab, Bags, Moonshot, Jupiter Studio), with icon, market cap, holders, 1h
// trades/volume, curve %, graduation time and Jupiter's audit (dev %, snipers %, top holders %). One request for
// all launchpads plus one for the non-pump ones, so pump.fun's volume can't push the others out of 30 rows.
const JUP_STAGE = {NEW: 'recent', MIGRATING: 'aboutToGraduate', MIGRATED: 'graduated'};
const JUP_NAMES = {'pump.fun': 'Pump.fun', 'met-dbc': 'Meteora DBC', 'letsbonk.fun': 'Bonk', 'raydium-launchlab': 'Raydium LaunchLab', 'bags.fun': 'Bags', moonshot: 'Moonshot', 'jup-studio': 'Jupiter Studio'};
const JUP_OTHERS = ['met-dbc', 'letsbonk.fun', 'raydium-launchlab', 'bags.fun', 'moonshot', 'jup-studio'];
const ms = v => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : undefined; };
async function jupGemsList(stage, launchpads) {
 const key = JUP_STAGE[stage];
 const body = {[key]: {timeframe: '24h', ...(launchpads ? {launchpads} : {})}};
 const r = await fetch('https://datapi.jup.ag/v1/pools/gems', {method: 'POST', signal: AbortSignal.timeout(10000), headers: {'content-type': 'application/json', accept: 'application/json'}, body: JSON.stringify(body)});
 if (!r.ok) throw Error('Jupiter gems ' + r.status);
 return (await r.json())?.[key]?.pools || [];
}
export async function jupGems(stage) {
 const lists = await Promise.allSettled([jupGemsList(stage), jupGemsList(stage, JUP_OTHERS)]);
 const pools = lists.flatMap(x => x.status === 'fulfilled' ? x.value : []);
 if (!pools.length && lists.every(x => x.status === 'rejected')) throw Error('Jupiter gems unavailable');
 const seen = new Set(), out = [];
 for (const p of pools) {
  const a = p.baseAsset || {}, address = a.id;
  if (!address || seen.has(address)) continue;
  seen.add(address);
  const s1 = a.stats1h || {}, audit = a.audit || {};
  const buys = Number.isFinite(s1.numBuys) ? s1.numBuys : undefined, sells = Number.isFinite(s1.numSells) ? s1.numSells : (buys !== undefined ? 0 : undefined);
  const vol = (Number(s1.buyVolume) || 0) + (Number(s1.sellVolume) || 0);
  const launchpad = a.launchpad;
  if (!JUP_NAMES[launchpad]) continue; // tokens listed straight on an AMM are not launchpad launches
  out.push(token({chain: SOLANA, address, name: a.name, symbol: a.symbol, logo: a.icon, createdMs: ms(a.firstPool?.createdAt || a.createdAt || p.createdAt), quote: p.quoteAsset,
   protocolId: 'jup:' + launchpad, protocolName: JUP_NAMES[launchpad] || launchpad, creator: a.dev, marketCap: Number(a.mcap) > 0 ? a.mcap : undefined,
   volume1h: buys !== undefined ? vol : undefined, buys1h: buys, sells1h: sells, holders: Number(a.holderCount) > 0 ? a.holderCount : undefined, source: 'jupiter',
   social: {website: a.website, x: a.twitter, telegram: a.telegram},
   bonding: stage === 'MIGRATED' ? 100 : Number.isFinite(p.bondingCurve) ? Math.min(100, p.bondingCurve) : undefined, migratedMs: stage === 'MIGRATED' ? ms(a.graduatedAt) : undefined,
   venue: stage === 'MIGRATED' ? (p.dex || p.type) : 'Bonding curve',
   tags: Object.fromEntries(Object.entries({devHoldingsPercent: audit.devBalancePercentage, snipersPercent: audit.sniperPct, top10HoldingsPercent: audit.topHoldersPercentage}).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [k, String(v)]))}));
 }
 return out;
}

/** Virtuals graduations (status AVAILABLE, newest LP first): real migrations from the Virtuals curve. */
export async function virtualsGraduated(chain) {
 const query = new URLSearchParams({'pagination[pageSize]': '30', 'sort[0]': 'lpCreatedAt:desc', 'filters[chain]': VIRTUALS_CHAIN[chain], 'filters[status]': 'AVAILABLE'});
 const body = await getJson('https://api.virtuals.io/api/virtuals?' + query, {'user-agent': 'Mozilla/5.0'});
 const {tokenPricesUsd} = await import('./native-prices.mjs');
 const virtual = (await tokenPricesUsd('8453', [VIRTUAL_TOKEN_BASE]).catch(() => new Map())).get(VIRTUAL_TOKEN_BASE)?.price ?? null;
 return (body.data || []).filter(v => v.status === 'AVAILABLE' && validAddress(chain, v.tokenAddress || '') && v.lpCreatedAt).map(v => {
  const links = v.socials?.VERIFIED_LINKS || {};
  return token({chain, address: String(v.tokenAddress).toLowerCase(), name: String(v.name || '').replace(/ by Virtuals$/i, ''), symbol: v.symbol, logo: v.image?.url,
   createdMs: Date.parse(v.launchedAt || v.createdAt) || undefined, migratedMs: Date.parse(v.lpCreatedAt) || undefined, bonding: 100, venue: 'Uniswap V2',
   protocolId: 'virtuals', protocolName: 'Virtuals', creator: v.walletAddress, marketCap: virtual && positive(v.mcapInVirtual) ? v.mcapInVirtual * virtual : undefined,
   volume1h: num(v.volume1h), holders: positive(v.holderCount), tags: {devHoldingsPercent: str(num(v.devHoldingPercentage)), top10HoldingsPercent: str(positive(v.top10HolderPercentage))},
   social: {x: links.TWITTER, website: links.WEBSITE, telegram: links.TELEGRAM}, source: 'virtuals'});
 });
}

/** Virtuals curves still bonding (status UNDERGRAD), largest market cap first: real Final Stretch candidates. */
export async function virtualsCurves(chain) {
 const query = new URLSearchParams({'pagination[pageSize]': '30', 'sort[0]': 'mcapInVirtual:desc', 'filters[chain]': VIRTUALS_CHAIN[chain], 'filters[status]': 'UNDERGRAD'});
 const body = await getJson('https://api.virtuals.io/api/virtuals?' + query, {'user-agent': 'Mozilla/5.0'});
 const {tokenPricesUsd} = await import('./native-prices.mjs');
 const virtual = (await tokenPricesUsd('8453', [VIRTUAL_TOKEN_BASE]).catch(() => new Map())).get(VIRTUAL_TOKEN_BASE)?.price ?? null;
 return (body.data || []).filter(v => v.status === 'UNDERGRAD' && validAddress(chain, v.preToken || '')).map(v => {
  const links = v.socials?.VERIFIED_LINKS || {};
  return token({chain, address: String(v.preToken).toLowerCase(), name: String(v.name || '').replace(/ by Virtuals$/i, ''), symbol: v.symbol, logo: v.image?.url,
   createdMs: Date.parse(v.launchedAt || v.createdAt) || undefined, venue: 'Bonding curve', protocolId: 'virtuals', protocolName: 'Virtuals', creator: v.walletAddress,
   marketCap: virtual && positive(v.mcapInVirtual) ? v.mcapInVirtual * virtual : undefined, volume1h: num(v.volume1h), holders: positive(v.holderCount),
   tags: {devHoldingsPercent: str(num(v.devHoldingPercentage)), top10HoldingsPercent: str(positive(v.top10HolderPercentage))},
   social: {x: links.TWITTER, website: links.WEBSITE, telegram: links.TELEGRAM}, source: 'virtuals'});
 });
}
