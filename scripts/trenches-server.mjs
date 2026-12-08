import './rpc-pool.mjs'; // RPC failover across providers for every chain (wraps fetch, so it comes first)
import {gateStats} from './api-gate.mjs'; // first: rate-limits DexScreener / GeckoTerminal for every module
import { candleFeed, recentSecondCandles } from "./candle-feed.mjs";
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { tradeConfiguration } from './trade-config.mjs';
import { buildTradeQuote } from './trade-provider.mjs';
import { terminalData } from './terminal-data.mjs';
import { cachedTokenLinks, pairSocialLinks, rememberTokenLinks, tokenSocials } from './token-socials.mjs';
import {isTradeChain,validAddress} from '../shared/chains.mjs';
import {NEW_SOURCES, FALLBACK_SOURCES, virtualsGraduated, virtualsCurves} from './trench-sources.mjs';
import {ethLaunchpadRows, setEthLaunchpadsListener} from './eth-launchpads.mjs';
import {o1Rows, o1Identities, setO1Listener} from './o1-launchpad.mjs';
import {stonkRows, stonxIdentities, setStonkListener} from './stonk-launchpads.mjs';
import {pangeaRows, setPangeaListener} from './pangea.mjs';
import {gangRows, setGangListener} from './gang-launchpad.mjs';
import {runItUpRows, pickhooksRows, setRunItUpListener} from './runitup.mjs';
import {touchStream, streamItems, setStreamListener, learnMetadata, streamGraduating, streamGraduated, streamChains, solanaTerminal} from './trench-stream.mjs';
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {recordTrade,createRecordGuard, ledgerTrades} from './trade-ledger.mjs';
import {decorateProtocol, learnProtocolLogo, canonicalProtocol} from './launchpad-logos.mjs';
import {learnHooksFrom, evmTerminal, evmGraduating, pollErrors, factoryBrand, evmItems} from './trench-evm-stream.mjs';
import {dexPaid, setDexPaidListener} from './dex-paid.mjs';
import {solanaTokenImages} from './solana-token-meta.mjs';
import {fallbackStats, withPumpReserve} from './token-stats.mjs';
import {pumpCurve, pumpCreator, setPumpCurveListener} from './pump-curve.mjs';
import {fallbackCap, setMarketFillListener} from './market-fill.mjs';
import {geckoInfo, setGeckoInfoListener} from './gecko-info.mjs';
import {freeTrades, freeHolders, freeCandles, cachedMinuteCandles, freeQuoteMetadata} from './terminal-free.mjs';
import {evmChainTrades} from './evm-trades.mjs';
const recentTrades = new Map();
const recentCharts = new Map();

const candleBarSeconds = {'1s':1,'15s':15,'30s':30,'1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1H':3600,'2H':7200,'4H':14400,'6H':21600,'12H':43200,'1D':86400};

function candlesFromTrades(trades, seconds) {
 if (!trades?.length) return null;
 const candles = new Map();
 const interval = seconds * 1000;
 const sorted = [...trades].sort((a,b) => Number(a.time) - Number(b.time));
 for (const trade of sorted) {
  const timestamp = Number(trade.time), price = Number(trade.price);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || !Number.isFinite(price) || price <= 0) continue;
  const bucket = Math.floor(timestamp / interval) * interval;
  const volume = Math.max(0, Number(trade.volume) || 0);
  const candle = candles.get(bucket);
  if (!candle) { candles.set(bucket, [bucket,price,price,price,price,0,volume,0]); continue; }
  candle[2] = Math.max(candle[2],price);
  candle[3] = Math.min(candle[3],price);
  candle[4] = price;
  candle[6] += volume;
 }
 return [...candles.values()].map(row => row.map(String));
}


function refreshRecentTrades(chain, address, key, entry) {
 const knownPool = evmTerminal(chain,address,'trade-pool');
 const readChain = () => chain === '501' ? solanaChainTrades(address) : evmChainTrades(chain,address,knownPool);
 const requireRows = rows => {
  if (!rows?.length) throw Error('No trades returned');
  return rows;
 };
 const timers = [];
 const delayed = (delay, read) => new Promise((resolve,reject)=>{
  timers.push(setTimeout(()=>{
   Promise.resolve().then(read).then(requireRows).then(resolve,reject);
  },delay));
 });
 entry.pending = Promise.any([
  Promise.resolve().then(readChain).then(rows => knownPool && Array.isArray(rows) ? rows : requireRows(rows)),
  delayed(350,()=>freeTrades(chain,address)),
  delayed(3000,()=>terminalData(chain,address,'trades')),
 ]).then(rows=>{
  entry.rows=rows;
  entry.updatedAt=Date.now();
  return rows;
 }).catch(()=>null).finally(()=>{
  entry.lastAttemptAt=Date.now();
  timers.forEach(clearTimeout);
  entry.pending=null;
 });
 recentTrades.set(key,entry);
 if(recentTrades.size>2000)recentTrades.delete(recentTrades.keys().next().value);
 return entry.pending;
}
function recentTradesFor(chain,address,key,entry) {
 if (entry.updatedAt && Date.now() - entry.updatedAt < 4000) return Promise.resolve(entry.rows);
 if (entry.pending) return entry.pending;
 if (entry.lastAttemptAt && Date.now() - entry.lastAttemptAt < 5000) return Promise.resolve(null);
 return refreshRecentTrades(chain,address,key,entry);
}

import {solanaHolders, setSolanaHoldersListener} from './solana-holders.mjs';
import {evmHolders, evmHolderList, evmHolderState, setEvmHoldersListener} from './evm-holders.mjs';
import {solanaChainTrades} from './solana-trades.mjs';
import {graduatedMarket, graduatedState, graduatedLogo, graduatedTime, setGraduatedListener, pairPaid} from './graduated-market.mjs';
import {tokenPrice} from './price-consensus.mjs';
import {startStockSparkWarmer} from './stock-spark-warmer.mjs';
import {securityTags, securityStats, holderList} from './security-fill.mjs';
import {contractAudit, auditEnabled} from './contract-audit.mjs';
import {portfolioSnapshot, portfolioHistory, portfolioNetworks, validatePortfolioWallet} from './portfolio-provider.mjs';

// Stay up on stray async errors (a failed provider call must not take the feed down); log them, plus memory every 10 min.
process.on('unhandledRejection', e => console.error('[feed] unhandled rejection:', String(e?.stack || e).slice(0, 500)));
setInterval(() => { const m = process.memoryUsage(); console.log(`[feed] memory rss=${Math.round(m.rss / 1048576)}MB heap=${Math.round(m.heapUsed / 1048576)}MB`); }, 600000).unref();

const cache = new Map();
const quoteCache=new Map();
const tradeRequests=new Map();
async function quoteMetadata(chain,address){
 const key=chain+':'+address;
 if(quoteCache.has(key))return quoteCache.get(key);
 const task=(async()=>{const path='/api/v6/dex/market/token/basic-info';const payload=JSON.stringify([{chainIndex:chain,tokenContractAddress:address}]);const timestamp=new Date().toISOString();const r=await fetch('https://web3.okx.com'+path,{method:'POST',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(timestamp+'POST'+path+payload).digest('base64')},body:payload});const body=await r.json();if(body.code!=='0'||!body.data?.[0])throw Error('Quote metadata unavailable');const t=body.data[0];return {symbol:t.tokenSymbol,name:t.tokenName,logo:t.tokenLogoUrl,decimals:Number(t.decimal),address};})();
 quoteCache.set(key,task);task.catch(()=>quoteCache.delete(key));return task;
}
let protocolsPromise;
async function protocolMetadata() {
 if (!protocolsPromise) protocolsPromise = (async()=>{
  const path='/api/v6/dex/market/memepump/supported/chainsProtocol';
  const timestamp=new Date().toISOString();
  const response=await fetch('https://web3.okx.com'+path,{signal:AbortSignal.timeout(10000),headers:{'OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(timestamp+'GET'+path).digest('base64')}});
  const body=await response.json();
  if(body.code!=='0'||!Array.isArray(body.data))throw Error('Protocol metadata unavailable');
  for(const chain of body.data)for(const p of chain.protocolList||[])learnProtocolLogo(p.protocolName,p.protocolLogo);
  return new Map(body.data.flatMap(chain=>(chain.protocolList||[]).map(p=>[`${chain.chainIndex}:${p.protocolId}`,p])));
 })().catch(error=>{protocolsPromise=undefined;throw error;});
 return protocolsPromise;
}
async function okxTokenList(chain, stage, protocolId) {
 const path = `/api/v6/dex/market/memepump/tokenList?chainIndex=${chain}&stage=${stage}` + (protocolId ? `&protocolIdList=${protocolId}` : '');
 const timestamp = new Date().toISOString();
 const response = await fetch(`https://web3.okx.com${path}`, { signal:AbortSignal.timeout(12000), headers:{'OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(timestamp+'GET'+path).digest('base64')} });
 const body = await response.json();
 if (!response.ok || body.code !== '0') throw new Error('Market provider unavailable');
 const data = Array.isArray(body.data) ? body.data : body.data?.items;
 if (!Array.isArray(data)) throw new Error('Unexpected market response');
 const metadata=await protocolMetadata().catch(()=>new Map());
 return data.map(token=>{const p=metadata.get(`${chain}:${token.protocolId}`);return {...token,protocolName:p?.protocolName??null,protocolLogo:p?.protocolLogo??null};});
}

// ---- Trenches feed scheduler -------------------------------------------------------------------
// OKX memepump allows ~5 requests/s and ~5 in flight (measured 2026-11-12); a burst from the "All" view
// used to trip it and serve stale lists. Every memepump call now goes through one paced lane, only for
// lists someone is viewing, and the browser is always answered from cache. Most overdue list goes first:
// the New column is refreshed every ~1.2s, Graduating/Graduated every 5s, extra launchpads after that.
const OKX_GAP = 220, DEMAND_WINDOW = 20000;
// Base / Ethereum / Robinhood: OKX's default list is the newest 30 across all launchpads, so one busy
// launchpad fills it. Also pull the launchpads with the most 1h volume (ranked from a sweep of every
// launchpad on the chain plus volumes seen live). BSC/Solana keep the plain list.
const MULTI_LAUNCHPAD = ['8453', '1', '4663', '99901'];
const TOP_LAUNCHPADS = 6, SWEEP_EVERY = 10 * 60000, NEW_EXTRA_MAX_AGE = 6 * 3600000;
const jobs = new Map(), rawLists = new Map(), protocolVolume = new Map(), lastSweep = new Map(), sweepQueue = [];
const refreshEvery = (stage, protocolId) => protocolId ? (stage === 'NEW' ? 6000 : 20000) : (stage === 'NEW' ? 1200 : 5000);
function jobFor(chain, stage, protocolId = '') {
 const id = `${chain}:${stage}:${protocolId}`;
 let job = jobs.get(id);
 if (!job) { job = {id, chain, stage, protocolId, last: 0, demand: 0, running: false, waiters: []}; jobs.set(id, job); }
 return job;
}
function runJob(job) {
 job.running = true;
 okxTokenList(job.chain, job.stage, job.protocolId || undefined).then(items => {
  okxOk(); job.last = Date.now(); rawLists.set(job.id, {time: job.last, items});
  if (job.protocolId) observeVolume(job.chain, job.protocolId, items); else observeVolumeFromMixed(job.chain, items);
  if (!job.sweep) publish(job.chain, job.stage);
  for (const w of job.waiters.splice(0)) w.resolve();
 }).catch(error => { okxFailed(); job.last = Date.now(); for (const w of job.waiters.splice(0)) w.reject(error); })
  .finally(() => { job.running = false; });
}
setInterval(() => {
 const now = Date.now();
 if (okxPaused()) return;
 let best = null, score = 1;
 for (const job of jobs.values()) {
  if (job.running || now - job.demand > DEMAND_WINDOW) continue;
  const s = job.last ? (now - job.last) / refreshEvery(job.stage, job.protocolId) : Infinity;
  if (s >= score) { score = s; best = job; }
 }
 if (best) runJob(best);
 else if (sweepQueue.length) runJob(sweepQueue.shift());
}, OKX_GAP).unref?.();
function publish(chain, stage) {
 const base = rawLists.get(`${chain}:${stage}:`);
 const backup = okxUnhealthy(chain, stage) ? fallbackItems(chain, stage) : null;
 if (!base && !backup?.items.length && !(stage === 'NEW' && NEW_SOURCES[chain]) && !streamChains.includes(chain) && !['8453', '1', '4663', '99901'].includes(chain)) return;
 let items = base?.items || [];
 if (backup?.items.length) {
  // Fresh fallback rows first; older OKX rows stay (New only while still "just launched").
  const seen = new Set(backup.items.map(t => String(t.tokenAddress).toLowerCase())), now = Date.now();
  items = [...backup.items, ...items.filter(t => {
   const a = String(t.tokenAddress || '').toLowerCase(); let created = Number(t.createdTimestamp); if (created > 0 && created < 1e12) created *= 1000;
   return a && !seen.has(a) && (stage !== 'NEW' || now - created <= NEW_EXTRA_MAX_AGE);
  })];
 }
 if (MULTI_LAUNCHPAD.includes(chain)) {
  const seen = new Set(items.map(t => String(t.tokenAddress || '').toLowerCase())), now = Date.now();
  items = [...items];
  for (const protocolId of topLaunchpads(chain)) for (const t of rawLists.get(`${chain}:${stage}:${protocolId}`)?.items || []) {
   const a = String(t.tokenAddress || '').toLowerCase();
   let created = Number(t.createdTimestamp); if (created > 0 && created < 1e12) created *= 1000;
   // New is "just launched": extra launchpad lists also carry hours-old tokens, keep those out.
   if (stage === 'NEW' && !(now - created <= NEW_EXTRA_MAX_AGE)) continue;
   if (a && !seen.has(a)) { seen.add(a); items.push(t); }
  }
 }
 if (stage === 'NEW' && NEW_SOURCES[chain]) items = mergeExternal(chain, items);
 learnMetadata(chain, items);
 learnHooksFrom(chain, items);
 let streamed = [];
 if (stage === 'NEW') streamed = streamItems(chain);
 if (stage === 'MIGRATED') streamed = streamGraduated(chain);
 if (streamed.length) items = mergeStream(streamed, items);
 if (stage === 'MIGRATING' && (streamChains.includes(chain) || ['8453', '1', '4663', '99901'].includes(chain))) {
  // Like other terminals: bonding % and MC move with every trade; tokens leave the moment their curve completes.
  const {overlay, extras, done} = streamGraduating(chain), key = a => chain === '501' ? String(a) : String(a).toLowerCase();
  items = items.filter(t => !done.has(key(t.tokenAddress))).map(t => {
   const c = overlay.get(key(t.tokenAddress));
   if (!c) return t;
   return {...t, bondingPercent: c.bonding !== undefined ? String(c.bonding) : t.bondingPercent, market: {...t.market, ...(c.mc !== undefined ? {marketCapUsd: String(c.mc)} : {})}};
  });
  const have = new Set(items.map(t => key(t.tokenAddress)));
  items = [...extras.filter(t => !have.has(key(t.tokenAddress))), ...items];
  if (extras.length || overlay.size) streamed = extras.length ? extras : [true];
 }
 // Launchpad API rows (o1, Pangea, Sender, Stockereum, EtherStreet, Virtuals) join before every fill below (market, TX,
 // holders, images, DEX Paid), so they are completed like stream cards.
 if (DIRECT_CHAINS.includes(chain)) items = withDirectLaunches(chain, stage, items);
 // Graduated cards: live post-migration market (DexScreener). Stream rows (pump.fun / four.meme) stop being followed
 // at migration, so their frozen holder stats are dropped ("—") instead of showing launch-time numbers.
 if (stage === 'MIGRATED') items = items.map(t => {
  // Rows whose source gives no migration time (four.meme DEX list, OKX lists): the DEX pool's creation time.
  if (!(Number(t.migratedEndTimestamp) > 0)) { const at = graduatedTime(chain, t.tokenAddress || t.tokenContractAddress); if (at) t = {...t, migratedEndTimestamp: String(at)}; }
  // Frozen = cards built by the launch stream (protocolId stream:...); provider list rows (four.meme API) are live.
  const live = graduatedMarket(chain, t.tokenAddress || t.tokenContractAddress, true), frozen = String(t.protocolId || '').startsWith('stream:');
  if (!live && !frozen) return t;
  return {...t, logoUrl: t.logoUrl || graduatedLogo(chain, t.tokenAddress) || '', market: live ? {...(frozen ? {} : t.market), ...live} : (frozen ? {marketCapUsd: t.market?.marketCapUsd} : t.market), tags: frozen ? {} : t.tags};
 });
 // Graduating cards whose source has no trade counts / volume (pump.fun curve overlay, four.meme list): fill only the
 // missing fields from the live market (DexScreener indexes launchpad curves too). Stream counts are never replaced.
 if (stage !== 'MIGRATED') items = items.map(t => {
  const m = t.market || {};
  if (m.buyTxCount1h !== undefined && Number(m.volumeUsd1h) > 0 && Number(m.marketCapUsd) > 0) return t;
  const live = graduatedMarket(chain, t.tokenAddress || t.tokenContractAddress);
  if (!live) return t;
  const fill = Object.fromEntries(Object.entries(live).filter(([k]) => m[k] === undefined || ((k === 'marketCapUsd' || k === 'volumeUsd1h') && !(Number(m[k]) > 0))));
  return Object.keys(fill).length ? {...t, market: {...m, ...fill}} : t;
 });
 // pump.fun curves without a market cap (DexScreener gives none for many): MC + bonding read from the curve account.
 if (chain === '501' && stage !== 'MIGRATED') items = items.map(t => {
  const m = t.market || {};
  const pump = /pump$/.test(String(t.tokenAddress)) || /pump/i.test(String(t.protocolName || t.protocolId || ''));
  if (!pump || Number(m.marketCapUsd) > 0) return t;
  const c = pumpCurve(t.tokenAddress);
  // A curve that traded but reports no volume: unknown, not $0.
  const vol = Number(m.volumeUsd1h) > 0 || !(Number(m.txCount1h) > 0) ? {} : {volumeUsd1h: undefined};
  return c ? {...t, bondingPercent: t.bondingPercent ?? c.bondingPercent, market: {...m, ...vol, marketCapUsd: c.marketCapUsd}} : {...t, market: {...m, ...vol}};
 });
 // Any card still without a market cap: live price x on-chain supply (last free source before "—").
 items = items.map(t => {
  if (Number(t.market?.marketCapUsd) > 0) return t;
  const cap = fallbackCap(chain, t.tokenAddress || t.tokenContractAddress);
  return cap ? {...t, market: {...t.market, marketCapUsd: cap}} : t;
 });
 // Holders / top 10 / image still missing on the first cards of a list: GeckoTerminal token info (all chains).
 {
  const ranked = new Set([...items].sort((a, b) => rank(stage, b) - rank(stage, a)).slice(0, 40).map(t => t.tokenAddress));
  items = items.map(t => {
   const tg = t.tags || {};
   if (tg.totalHolders !== undefined && tg.top10HoldingsPercent !== undefined && t.logoUrl) return t;
   // EVM cards get these from the chain (evm-holders.mjs); GeckoTerminal's small budget is kept for charts.
   if (!ranked.has(t.tokenAddress) || chain !== '501') return t;
   const g = geckoInfo(chain, t.tokenAddress || t.tokenContractAddress);
   if (!g) return t;
   return {...t, logoUrl: t.logoUrl || g.image || '', tags: {...tg, ...(tg.totalHolders === undefined && g.holders ? {totalHolders: g.holders} : {}), ...(tg.top10HoldingsPercent === undefined && g.top10 ? {top10HoldingsPercent: g.top10} : {})}};
  });
 }
 // Solana cards without holder data (providers down): current top 10 / dev share read on-chain, newest cards first.
 if (chain === '501') {
  const ranked = new Set([...items].sort((a, b) => rank(stage, b) - rank(stage, a)).slice(0, stage === 'NEW' ? 0 : 50).map(t => t.tokenAddress));
  items = items.map(t => {
   if (t.tags?.top10HoldingsPercent !== undefined && t.tags?.totalHolders !== undefined && t.tags?.devHoldingsPercent !== undefined) return t;
   // pump.fun rows from the stream overlay carry no creator: the curve account names it (dev share).
   const creator = t.creatorAddress || (/pump$/.test(String(t.tokenAddress)) && ranked.has(t.tokenAddress) ? pumpCreator(t.tokenAddress) : undefined);
   const h = solanaHolders(t.tokenAddress, creator, ranked.has(t.tokenAddress));
   return h ? {...t, tags: {...h, ...Object.fromEntries(Object.entries(t.tags || {}).filter(([, v]) => v !== undefined))}} : t;
  });
 }
 // EVM cards the launch stream didn't build: holders / top 10 / dev / bundlers / snipers replayed from Transfer logs
 // (Ethereum: Blockscout), four.meme image + socials from its token detail. Values a card already has win.
 if (chain !== '501') {
  // First cards as served + first cards by the column's own order (the client re-sorts).
  const ranked = new Set([...items.slice(0, 30), ...[...items].sort((a, b) => rank(stage, b) - rank(stage, a)).slice(0, 30)].map(t => t.tokenAddress));
  items = items.map(t => {
   const tg = t.tags || {};
   const complete = tg.totalHolders !== undefined && tg.top10HoldingsPercent !== undefined && tg.devHoldingsPercent !== undefined && t.logoUrl;
   const four = chain === '56' && (/four/i.test(String(t.protocolName || '')) || /5c952063c7fc8610ffdb798152d69f0b9550762b|fourmeme/i.test(String(t.protocolId || '')));
   let created = Number(t.createdTimestamp); if (created > 0 && created < 1e12) created *= 1000;
   const wantSocials = ranked.has(t.tokenAddress) && !(t.social?.website || t.social?.x || t.social?.telegram);
   const r = evmHolders(chain, t.tokenAddress || t.tokenContractAddress, {createdMs: created, creator: t.creatorAddress, decimals: t.decimals, want: !complete, priority: ranked.has(t.tokenAddress), wantImage: !t.logoUrl, wantSocials, metadataUri: t.metadataUri, fourMeme: four && (!t.logoUrl || tg.totalHolders === undefined || wantSocials), flap: chain === '56' && !t.logoUrl && /flap|e2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0/i.test(String(t.protocolName || '') + String(t.protocolId || ''))});
   if (!r) return t;
   const own = Object.fromEntries(Object.entries(tg).filter(([, v]) => v !== undefined));
   return {...t, logoUrl: t.logoUrl || r.image || '', social: {...(r.social || {}), ...Object.fromEntries(Object.entries(t.social || {}).filter(([, v]) => v !== undefined && v !== ''))}, tags: {...r.tags, ...own}};
  });
 }
 // Whatever the holder paths above still couldn't give (OKX's holder / advanced-info became paid): free providers, RugCheck on
 // Solana and GoPlus on EVM chains (security-fill.mjs). Values a card already has win; only the first cards are asked.
 {
  const ranked = new Set([...items.slice(0, 60), ...[...items].sort((a, b) => rank(stage, b) - rank(stage, a)).slice(0, 60)].map(t => t.tokenAddress));
  items = items.map(t => {
   const tg = t.tags || {};
   if (tg.totalHolders !== undefined && tg.top10HoldingsPercent !== undefined && tg.devHoldingsPercent !== undefined && (chain !== '501' || tg.insidersPercent !== undefined)) return t;
   if (!ranked.has(t.tokenAddress)) return t;
   const s = securityTags(chain, t.tokenAddress || t.tokenContractAddress, true);
   return s ? {...t, tags: {...s, ...Object.fromEntries(Object.entries(tg).filter(([, v]) => v !== undefined))}} : t;
  });
 }
 // Trenches shows launchpad tokens only (like other terminals): rows from the on-chain pool stream or GeckoTerminal
 // that are just a DEX pool (existing tokens, stock tokens, spam pairs) are left out until a launchpad is identified.
 // No launchpad found but the token trades on a plain DEX pool (deployed and paired by hand, or by a one-off
 // deployer contract): it is named after that DEX, so it follows the plain-DEX rule (shown once its audit is safe).
 // Unnamed EVM rows: the factory's verified name / project domain (DEX factories -> the DEX), else the pool's venue.
 // Rows with neither a launchpad nor a pool (a bare contract deploy, bundler-bot launches) can't be traded: hidden.
 if (chain !== '501') items = items.map(t => {
  if (t.protocolName) return t;
  const brand = t.factory ? factoryBrand(chain, t.factory) : undefined;
  if (brand) return {...t, protocolName: brand, protocolId: t.protocolId || 'factory:' + t.factory};
  if (t.venue && !/bonding|curve/i.test(t.venue)) return {...t, protocolName: t.venue};
  return t.source === 'onchain' && !t.pooled ? null : t;
 }).filter(Boolean);
 else items = items.map(t => !t.protocolName && t.venue && !/bonding|curve/i.test(t.venue) ? {...t, protocolName: t.venue} : t);
 items = withAudits(chain, stage, items).filter(launchpadRow);
 // An empty list is still an answer: the column shows "no tokens" instead of loading forever.
 if (!items.length) { cache.set(`${chain}:${stage}`, {time: Date.now(), data: [], fallback: true}); push(chain, stage); return; }
 items = withDexPaid(chain, stage, withLogos(chain, items));
 cache.set(`${chain}:${stage}`, {time: Math.max(base?.time || 0, backup?.time || 0, externalTime(chain), streamed.length ? Date.now() : 0), data: items, fallback: !base || Boolean(backup?.items.length)});
 push(chain, stage);
 dirty = true;
}
// ---- Base / Ethereum / Robinhood: extra real graduations ------------------------------------------------
// Graduated = a curve that migrated to a DEX, nothing else (direct-to-pool launches like Clanker / Zora never graduate).
// Virtuals' curve migrations come from its own API (status AVAILABLE + lpCreatedAt).
// Chains whose columns merge launchpad APIs / extra real graduations (BSC: Gang, o1, Pangea).
const DIRECT_CHAINS = ['8453', '1', '4663', '56', '99901'];
// Virtuals curves (Final Stretch) and graduations (Graduated) from its API, refreshed every 2 min while viewed.
const virtualsCache = new Map();
function virtualsRows(chain, stage) {
 if (!['8453', '1', '4663'].includes(chain)) return []; // Virtuals runs on Base / Ethereum / Robinhood
 const key = chain + ':' + stage, hit = virtualsCache.get(key);
 if (!hit || (Date.now() - hit.at > 120000 && !hit.loading)) {
  virtualsCache.set(key, {...hit, at: hit?.at || 0, loading: true});
  (stage === 'MIGRATED' ? virtualsGraduated(chain) : virtualsCurves(chain)).then(rows => { virtualsCache.set(key, {at: Date.now(), rows}); publish(chain, stage); }).catch(() => virtualsCache.set(key, {at: Date.now(), rows: hit?.rows || []}));
 }
 return hit?.rows || [];
}
// Launchpad API snapshots arrive asynchronously: republish that chain's columns when one lands.
const apiTimers = {};
const republish = chain => { if (apiTimers[chain] || !DIRECT_CHAINS.includes(chain)) return; apiTimers[chain] = setTimeout(() => { apiTimers[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 500); };
setO1Listener(republish); setPangeaListener(republish); setEthLaunchpadsListener(republish); setGangListener(republish); setRunItUpListener(republish); setStonkListener(republish);
function withDirectLaunches(chain, stage, items) {
 // Ethereum launchpad APIs (Sender, Stockereum, EtherStreet): a token the stream already shows gets the launchpad's
 // name / progress / market cap where it has none; the others are added.
 const sources = st => [...(chain === '1' ? ethLaunchpadRows(st) : []), ...o1Rows(chain, st), ...pangeaRows(chain, st), ...gangRows(chain, st), ...runItUpRows(chain, st), ...pickhooksRows(chain, st), ...stonkRows(chain, st)];
 const api = sources(stage);
 // Identity from any column of the launchpad's own data (a stream card in Graduated still gets the o1 logo / name).
 const identity = new Map();
 for (const st of ['NEW', 'MIGRATING', 'MIGRATED']) for (const r of sources(st)) if (!identity.has(r.tokenAddress)) identity.set(r.tokenAddress, r);
 for (const r of stonxIdentities(chain)) if (!identity.has(r.tokenAddress)) identity.set(r.tokenAddress, r);
 for (const r of o1Identities(chain)) if (!identity.has(r.tokenAddress) || !identity.get(r.tokenAddress).logoUrl) identity.set(r.tokenAddress, r);
 // The launchpad's own data says graduated: the card belongs in Graduated only (not New / Final Stretch from the stream).
 if (stage !== 'MIGRATED') items = items.filter(t => identity.get(String(t.tokenAddress).toLowerCase())?.bondingPercent !== '100');
 items = items.map(t => {
  const id = identity.get(String(t.tokenAddress).toLowerCase());
  if (!id) return t;
  return {...t, logoUrl: t.logoUrl || id.logoUrl, protocolName: id.protocolName || t.protocolName, protocolId: id.protocolId || t.protocolId, launchpadUrl: t.launchpadUrl || id.launchpadUrl,
   social: {...id.social, ...Object.fromEntries(Object.entries(t.social || {}).filter(([, v]) => v !== undefined && v !== ''))}};
 });
 const byAddress = new Map(api.map(t => [t.tokenAddress, t]));
 items = items.map(t => {
  const a = byAddress.get(String(t.tokenAddress).toLowerCase());
  if (!a) return t;
  byAddress.delete(a.tokenAddress);
  return {...t, protocolName: a.protocolName, protocolId: a.protocolId, bondingPercent: a.bondingPercent === '100' ? '100' : t.bondingPercent ?? a.bondingPercent, launchUnknown: t.launchUnknown ?? a.launchUnknown, logoUrl: t.logoUrl || a.logoUrl, launchpadUrl: t.launchpadUrl || a.launchpadUrl,
   migratedEndTimestamp: t.migratedEndTimestamp || a.migratedEndTimestamp, market: {...a.market, ...Object.fromEntries(Object.entries(t.market || {}).filter(([, v]) => v !== undefined && Number(v) > 0))}};
 });
 const seen = new Set(items.map(t => String(t.tokenAddress).toLowerCase()));
 const extra = stage === 'NEW' ? [...byAddress.values()] : [...byAddress.values(), ...virtualsRows(chain, stage)];
 return [...items, ...extra.filter(t => !seen.has(t.tokenAddress))];
}
// ---- On-chain launch stream (pump.fun / four.meme): newest first, live MC + tx counts --------------
// Stream rows win (they are seconds fresher); images/socials/holders the stream lacks come from the polled row.
function mergeStream(streamed, items) {
 const byAddress = new Map(items.map(t => [String(t.tokenAddress || '').toLowerCase(), t]));
 const out = streamed.map(s => {
  const other = byAddress.get(String(s.tokenAddress).toLowerCase());
  if (!other) return s;
  byAddress.delete(String(s.tokenAddress).toLowerCase());
  return {...other, ...s, logoUrl: s.logoUrl || other.logoUrl, social: {...other.social, ...Object.fromEntries(Object.entries(s.social || {}).filter(([, v]) => v))},
   tags: {...other.tags, ...s.tags}, protocolName: other.protocolName || s.protocolName, protocolId: other.protocolId || s.protocolId, protocolLogo: other.protocolLogo ?? s.protocolLogo, market: {...other.market, ...Object.fromEntries(Object.entries(s.market).filter(([, v]) => v !== undefined))}};
 });
 return [...out, ...byAddress.values()];
}
const streamTimers = {};
setStreamListener(chain => { if (streamTimers[chain]) return; streamTimers[chain] = setTimeout(() => { streamTimers[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 150); });
// A plain DEX pool is still shown when the contract audit says token (and, with Serialized, its V4 hook) are safe (BasedBot shows those).
const auditedSafe = t => t.audit?.isSafe === true && t.audit.isHookSafe !== false;
const launchpadRow = t => !((t.source === 'onchain' || t.source === 'geckoterminal') && PLAIN_DEX.test(canonicalProtocol(t.protocolName) || '') && !auditedSafe(t));
// ---- DexScreener paid status on every card (newest cards are checked first) -----------------------------
function withDexPaid(chain, stage, items) {
 const ranked = new Set([...items].sort((a, b) => rank(stage, b) - rank(stage, a)).slice(0, 15).map(t => t.tokenAddress));
 return items.map(t => {
  if (typeof t.social?.dexScreenerPaid === 'boolean') return t;
  // Orders API (exact, 60/min) for the newest cards; DexScreener pair profile for every other card.
  const paid = dexPaid(chain, t.tokenAddress || t.tokenContractAddress, ranked.has(t.tokenAddress) || 'once') ?? pairPaid(chain, t.tokenAddress || t.tokenContractAddress);
  return paid === undefined ? t : {...t, social: {...t.social, dexScreenerPaid: paid}};
 });
}
const paidTimers = {};
setGeckoInfoListener(chain => { if (holderTimer[chain]) return; holderTimer[chain] = setTimeout(() => { holderTimer[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 1500); });
setMarketFillListener(chain => { for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); });
setPumpCurveListener(chain => { for (const stage of ['NEW', 'MIGRATING']) publish(chain, stage); });
setGraduatedListener(chain => { for (const stage of ['NEW','MIGRATING','MIGRATED']) publish(chain,stage); });
const holderTimer = {};
setEvmHoldersListener(chain => { if (holderTimer[chain]) return; holderTimer[chain] = setTimeout(() => { holderTimer[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 1500); });
setSolanaHoldersListener(chain => { if (holderTimer[chain]) return; holderTimer[chain] = setTimeout(() => { holderTimer[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 1500); });
setDexPaidListener(chain => { if (paidTimers[chain]) return; paidTimers[chain] = setTimeout(() => { paidTimers[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 1500); });
// ---- Contract safety (GoPlus free, or Serialized Audit with SERIALIZED_AUDIT_KEY): verdict on every card ----
// The newest cards of a list start an audit (rate-capped); the rest only read cached verdicts. A verdict that
// lands re-publishes the chain's lists. The audit's launchpad name replaces a plain DEX label.
const AUDIT_NEWEST = 30;
function withAudits(chain, stage, items) {
 if (!auditEnabled()) return items;
 // GoPlus indexes a token about a minute after launch, so younger cards wait instead of burning the free quota.
 const indexed = t => Boolean(process.env.SERIALIZED_AUDIT_KEY) || Date.now() - Number(t.createdTimestamp || 0) > 90000;
 const ranked = [...items].filter(indexed).sort((a, b) => rank(stage, b) - rank(stage, a)), first = new Set(ranked.slice(0, AUDIT_NEWEST).map(t => t.tokenAddress));
 return items.map(t => {
  const audit = contractAudit(chain, t.tokenAddress, onAudit, first.has(t.tokenAddress));
  if (!audit) return t;
  const lp = audit.launchpadName ? canonicalProtocol(audit.launchpadName) : null;
  const relabel = lp && (!t.protocolName || PLAIN_DEX.test(canonicalProtocol(t.protocolName) || ''));
  return {...t, audit, ...(relabel ? {protocolName: lp, protocolLogo: null} : {})};
 });
}
const auditTimers = {};
function onAudit(chain) { if (auditTimers[chain]) return; auditTimers[chain] = setTimeout(() => { auditTimers[chain] = null; for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage); }, 500); }
function cardFor(address){const target=String(address).toLowerCase();for(const entry of cache.values()){const t=Array.isArray(entry.data)?entry.data.find(t=>String(t.tokenAddress||t.tokenContractAddress||'').toLowerCase()===target):null;if(t)return t;}return null;}
const PLAIN_DEX = /^(dodo|uniswap|pancakeswap|sushi|aerodrome|aero |slipstream|velodrome|baseswap|thena|biswap|raydium(?! ?launch)|orca|meteora(?! dbc)|pumpswap|lifinity|phoenix|ramses|metric|nami|manta|elfomo|alandale|giga|up\.? ?cl|abyss|robinhood rwa|curve|balancer|dex:|$)/i;
// ---- Live push (Server-Sent Events) ---------------------------------------------------------------
// A connection first gets the full list ("full"), then only changes: "add" (new tokens, sent the instant they
// are published, so launches appear one by one), "patch" (changed cards: MC, B/S, bonding, holders...) and
// "remove". Patches without adds are coalesced to one frame per second per list. Small frames keep both the
// server and the browser idle enough that nothing queues up and arrives in a burst.
const subscribers = new Map(), pushState = new Map();
const PUSH_CAP = 100;
const rank = (stage, t) => stage === 'MIGRATING' ? Number(t.bondingPercent) || 0 : Number(stage === 'MIGRATED' ? t.migratedEndTimestamp || t.createdTimestamp : t.createdTimestamp) || 0;
function currentList(chain, stage) {
 const entry = cache.get(`${chain}:${stage}`);
 if (!entry) return null;
 return entry.data.map(decorateProtocol).filter(launchpadRow).sort((a, b) => rank(stage, b) - rank(stage, a)).slice(0, PUSH_CAP);
}
const stateOf = key => pushState.get(key) || pushState.set(key, {sent: null, timer: null, revision: 0}).get(key);
const write = (key, frame) => {
 const revision = ++stateOf(key).revision;
 const message = 'data: ' + JSON.stringify({key, revision, ...frame}) + '\n\n';
 for (const res of subscribers.get(key) || []) res.write(message);
};
/** Full list to every subscriber of the list (on connect); resets the diff baseline. */
function send(key) {
 const [chain, stage] = key.split(':'), items = currentList(chain, stage);
 if (!items || !subscribers.get(key)?.size) return;
 const state = stateOf(key);
 clearTimeout(state.timer); state.timer = null;
 state.sent = new Map(items.map(t => [t.tokenAddress, JSON.stringify(t)]));
 write(key, {full: items});
}
function flush(key, onlyIfAdds) {
 const [chain, stage] = key.split(':'), state = stateOf(key), items = currentList(chain, stage);
 if (!items || !state.sent) return false;
 const next = new Map(), add = [], patch = [];
 let logo = false;
 for (const t of items) {
  const json = JSON.stringify(t);
  next.set(t.tokenAddress, json);
  if (!state.sent.has(t.tokenAddress)) add.push(t);
  else if (state.sent.get(t.tokenAddress) !== json) { patch.push(t); if (t.logoUrl && !state.sent.get(t.tokenAddress).includes(JSON.stringify(t.logoUrl))) logo = true; }
 }
 // New tokens and freshly found images go out at once; other changes are coalesced (1/s).
 if (onlyIfAdds && !add.length && !logo) return false;
 const remove = [...state.sent.keys()].filter(a => !next.has(a));
 state.sent = next;
 if (add.length || patch.length || remove.length) write(key, {add, patch, remove});
 return true;
}
function push(chain, stage) {
 const key = `${chain}:${stage}`;
 if (!subscribers.get(key)?.size) return;
 const state = stateOf(key);
 if (!state.sent) return send(key);
 // New token -> out right now (with whatever patches are pending); otherwise at most one patch frame per second.
 if (flush(key, true)) { clearTimeout(state.timer); state.timer = null; return; }
 if (!state.timer) state.timer = setTimeout(() => { state.timer = null; flush(key, false); }, 1000);
}
// ---- Logos for rows whose source has none (GeckoTerminal pools, fresh on-chain launches): DexScreener batches ----
const logos = new Map(), logoQueue = new Map(), logoTries = new Map();
function withLogos(chain, items) {
 return items.map((item,index) => {
  const a = String(item.tokenAddress || item.tokenContractAddress || '');
  const links = cachedTokenLinks(chain,a);
  const t = decorateProtocol(links ? {...item, social: {...links, ...Object.fromEntries(Object.entries(item.social || {}).filter(([,value])=>value!=null && value!==''))}} : item);
  const key = chain + ':' + (chain === '501' ? a : a.toLowerCase());
  const tries = logoTries.get(key) || 0;
  const hasSocial = t.social?.website || t.social?.x || t.social?.telegram;
  if (chain === '501' && index < 20 && t.logoUrl && !hasSocial && tries === 0 && validAddress(chain,a)) {
   (logoQueue.get(chain) || logoQueue.set(chain,new Set()).get(chain)).add(a);
  }
  if (t.logoUrl) return t;
  const url = logos.get(key);
  if (url) return {...t, logoUrl: url};
  if (url === undefined && (logoTries.get(key) || 0) < 20) (logoQueue.get(chain) || logoQueue.set(chain, new Set()).get(chain)).add(chain === '501' ? a : a.toLowerCase());
  return t;
 });
}
setInterval(async () => {
 for (const [chain, queue] of logoQueue) {
  const batch = [...queue].slice(0, 30);
  if (!batch.length) continue;
  batch.forEach(a => { queue.delete(a); logoTries.set(chain + ':' + a, (logoTries.get(chain + ':' + a) || 0) + 1); });
  try {
   const network = chain === '501' ? 'solana' : {'56': 'bsc', '1': 'ethereum', '8453': 'base', '4663': 'robinhood', '99901': 'elysium'}[chain];
   const pairs = await (await fetch(`https://api.dexscreener.com/tokens/v1/${network}/${batch.join(',')}`, {signal: AbortSignal.timeout(8000)})).json();
   let found = false;
   for (const pair of Array.isArray(pairs) ? pairs : []) {
    const a = chain === '501' ? pair.baseToken?.address : String(pair.baseToken?.address || '').toLowerCase();
    if (!a || !batch.includes(a)) continue;
    if (rememberTokenLinks(chain,a,pairSocialLinks(pair))) found = true;
    if (pair.info?.imageUrl && !logos.get(chain + ':' + a)) { logos.set(chain + ':' + a, pair.info.imageUrl); found = true; }
   }
   // Solana: DexScreener only has images of paid profiles; the rest come from the mint's on-chain metadata.
   if (chain === '501') {
    const missing = batch.filter(a => !logos.get(chain + ':' + a) || !cachedTokenLinks(chain,a));
    const images = missing.length ? await solanaTokenImages(missing).catch(() => new Map()) : new Map();
    for (const [a, m] of images) {
     if (rememberTokenLinks(chain,a,m)) found = true;
     if (m.image) { logos.set(chain + ':' + a,m.image); found = true; }
    }
   }
   if (logos.size > 20000) logos.delete(logos.keys().next().value);
   if (found) for (const stage of ['NEW', 'MIGRATING', 'MIGRATED']) publish(chain, stage);
  } catch { /* retried while the row is still shown */ }
 }
}, 2000).unref?.();
// ---- OKX health + fallback feeds -----------------------------------------------------------------
// Any memepump failure (HTTP 402 quota, outage) pauses OKX with exponential backoff (30s -> 10 min);
// meanwhile the viewed lists come from FALLBACK_SOURCES (Solana Tracker, four.meme, GeckoTerminal).
const okx = {pausedUntil: 0, backoff: 0, lastOk: 0};
const okxPaused = () => Date.now() < okx.pausedUntil;
function okxFailed() { okx.backoff = Math.min(okx.backoff ? okx.backoff * 2 : 30000, 600000); okx.pausedUntil = Date.now() + okx.backoff; }
function okxOk() { okx.backoff = 0; okx.pausedUntil = 0; okx.lastOk = Date.now(); }
function okxUnhealthy(chain, stage) {
 // Solana's free feed (Jupiter Gems: every launchpad, holders, audit) is always merged, not only while OKX is down.
 if (chain === '501') return true;
 const base = rawLists.get(`${chain}:${stage}:`), job = jobs.get(`${chain}:${stage}:`);
 return okxPaused() || (base ? Date.now() - base.time > 30000 : Boolean(job?.last));
}
const fallback = new Map();
function pollFallback(chain, stage) {
 const now = Date.now(), tasks = [];
 for (const source of FALLBACK_SOURCES[chain]?.[stage] || []) {
  const state = fallback.get(source.id) || {last: 0, time: 0, items: [], running: null};
  fallback.set(source.id, state);
  if (state.running) { tasks.push(state.running); continue; }
  if (now - state.last < source.every) continue;
  state.running = source.load().then(items => { state.items = items; state.time = Date.now(); }).catch(() => { /* keep the last good list */ })
   .finally(() => { state.last = Date.now(); state.running = null; publish(chain, stage); });
  tasks.push(state.running);
 }
 return Promise.all(tasks);
}
function fallbackItems(chain, stage) {
 const items = [], seen = new Set();
 let time = 0;
 for (const source of FALLBACK_SOURCES[chain]?.[stage] || []) {
  const state = fallback.get(source.id);
  if (!state?.items.length) continue;
  time = Math.max(time, state.time);
  for (const t of state.items) { const a = String(t.tokenAddress).toLowerCase(); if (t.chainIndex === chain && !seen.has(a)) { seen.add(a); items.push(t); } }
 }
 return {items, time};
}
const externalTime = chain => Math.max(0, ...(NEW_SOURCES[chain] || []).map(source => external.get(sourceKey(source, chain))?.time || 0));
// ---- Last good feed on disk: served after a restart or a total provider outage -------------------
const FEED_FILE = join(process.cwd(), '.cache', 'trenches-feed.json');
let dirty = false;
try { for (const [key, entry] of Object.entries(JSON.parse(readFileSync(FEED_FILE, 'utf8')))) if (Array.isArray(entry?.data)) { cache.set(key, {...entry, disk: true}); for (const t of entry.data) if (t.protocolName && t.protocolLogo) learnProtocolLogo(t.protocolName, t.protocolLogo); } } catch { /* first run */ }
setInterval(() => {
 if (!dirty) return;
 dirty = false;
 try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(FEED_FILE + '.tmp', JSON.stringify(Object.fromEntries([...cache].map(([k, v]) => [k, {time: v.time, data: v.data}])))); renameSync(FEED_FILE + '.tmp', FEED_FILE); } catch { dirty = true; }
}, 20000).unref?.();
// ---- Non-OKX "New" sources (Zora, Clanker, GeckoTerminal new pools) -----------------------------
// Polled only while someone views that chain's New column; Zora/Clanker results are shared across chains.
const external = new Map();
let protocolLogos = new Map();
protocolMetadata().then(m => { protocolLogos = new Map([...m.entries()].map(([key, p]) => [key.split(':')[0] + ':' + String(p.protocolName).toLowerCase(), p.protocolLogo])); }).catch(() => {});
const sourceKey = (source, chain) => source.id === 'gecko' ? 'gecko:' + chain : source.id;
function pollExternal(chain) {
 const now = Date.now(), tasks = [];
 for (const source of NEW_SOURCES[chain] || []) {
  const key = sourceKey(source, chain), state = external.get(key) || {last: 0, items: [], running: false};
  external.set(key, state);
  if (state.running || now - state.last < source.every) continue;
  state.running = true;
  tasks.push(source.load().then(items => { state.items = items; state.time = Date.now(); }).catch(() => { /* keep the last good list */ })
   .finally(() => { state.last = Date.now(); state.running = false; for (const c of Object.keys(NEW_SOURCES)) publish(c, 'NEW'); }));
 }
 return Promise.all(tasks);
}
function mergeExternal(chain, items) {
 const seen = new Set(items.map(t => String(t.tokenAddress || '').toLowerCase())), now = Date.now(), out = [...items];
 for (const source of NEW_SOURCES[chain]) for (const t of external.get(sourceKey(source, chain))?.items || []) {
  const a = String(t.tokenAddress).toLowerCase();
  if (t.chainIndex !== chain || !(now - Number(t.createdTimestamp) <= NEW_EXTRA_MAX_AGE)) continue;
  rememberTokenLinks(chain,String(t.tokenAddress),t.social);
  if (seen.has(a)) continue;
  seen.add(a); out.push({...t, protocolLogo: protocolLogos.get(chain + ':' + String(t.protocolName).toLowerCase()) ?? null});
 }
 return out;
}
async function tokens(chain, stage) {
 const now = Date.now(), main = jobFor(chain, stage);
 main.demand = now;
 if (MULTI_LAUNCHPAD.includes(chain)) {
  if (now - (lastSweep.get(chain) || 0) > SWEEP_EVERY) {
   lastSweep.set(chain, now);
   const metadata = await protocolMetadata().catch(() => new Map());
   for (const key of metadata.keys()) if (key.startsWith(chain + ':')) {const protocolId = key.slice(chain.length + 1); sweepQueue.push({id: `${chain}:SWEEP:${protocolId}`, chain, stage: 'MIGRATED', protocolId, sweep: true, last: 0, demand: 0, running: false, waiters: []});}
  }
  for (const protocolId of topLaunchpads(chain)) jobFor(chain, stage, protocolId).demand = now;
 }
 touchStream(chain);
 const external = stage === 'NEW' && NEW_SOURCES[chain] ? pollExternal(chain) : null;
 const key = `${chain}:${stage}`;
 if (okxUnhealthy(chain, stage)) {
  const loading = Promise.all([pollFallback(chain, stage), external]);
  const cached = cache.get(key);
  // Don't answer with a stream-only list before the polled launchpad lists loaded once (thin column after a restart).
  const ready = (FALLBACK_SOURCES[chain]?.[stage] || []).every(source => fallback.get(source.id)?.time);
  if (cached && !cached.disk && ready) return cached;
  // Nothing fresh yet: wait briefly for the fallback lists, else serve the last good feed from disk.
  await Promise.race([loading, new Promise(r => setTimeout(r, 8000))]);
  if (cache.get(key)) return cache.get(key);
  throw Error('Market provider unavailable');
 }
 const cached = cache.get(key);
 if (cached && !cached.disk) return cached;
 // First view of this list: jump the queue once.
 if (!main.running) runJob(main);
 try { await new Promise((resolve, reject) => { main.waiters.push({resolve, reject}); setTimeout(() => reject(Error('Market provider timeout')), 15000); }); }
 catch { await Promise.race([pollFallback(chain, stage), new Promise(r => setTimeout(r, 8000))]); }
 if (cache.get(key)) return cache.get(key);
 throw Error('Market provider unavailable');
}
function observeVolume(chain, protocolId, items) {
 const volume = items.reduce((sum, t) => sum + (Number(t.market?.volumeUsd1h) || 0), 0);
 const key = `${chain}:${protocolId}`, old = protocolVolume.get(key);
 protocolVolume.set(key, old && Date.now() - old.time < SWEEP_EVERY && old.volume > volume ? old : {volume, time: Date.now()});
}
function topLaunchpads(chain) {
 return [...protocolVolume.entries()].filter(([key, v]) => key.startsWith(chain + ':') && v.volume > 0)
  .sort((a, b) => b[1].volume - a[1].volume).slice(0, TOP_LAUNCHPADS).map(([key]) => key.slice(chain.length + 1));
}
// The default list also reveals active launchpads between sweeps.
function observeVolumeFromMixed(chain, items) {
 const sums = new Map();
 for (const t of items) if (t.protocolId) sums.set(t.protocolId, (sums.get(t.protocolId) || 0) + (Number(t.market?.volumeUsd1h) || 0));
 for (const [protocolId, volume] of sums) { const key = `${chain}:${protocolId}`, old = protocolVolume.get(key); if (!old || volume > old.volume) protocolVolume.set(key, {volume, time: Date.now()}); }
}
const recordGuard=createRecordGuard();
createServer(async(req,res)=>{
 res.setHeader('Content-Type','application/json');
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api/trenches/portfolio/networks'){
  try{res.end(JSON.stringify({networks:await portfolioNetworks()}));}catch{res.writeHead(502);res.end('{"error":"Network catalog temporarily unavailable"}');}return;
 }
 if(url.pathname==='/api/trenches/portfolio'){
  res.setHeader('Cache-Control','no-store');
  const chain=url.searchParams.get('chain')||'',wallet=url.searchParams.get('wallet')||'';
  try{validatePortfolioWallet(chain,wallet);}catch{res.writeHead(400);res.end('{"error":"Invalid portfolio wallet"}');return;}
  try{
   if(url.searchParams.get('kind')==='history'){
    const begin=Number(url.searchParams.get('begin')),end=Number(url.searchParams.get('end')),tz=url.searchParams.get('timeZone')||'UTC';
    if(!Number.isInteger(begin)||!Number.isInteger(end)||begin<0||end<=begin||end-begin>94*86400000){res.writeHead(400);res.end('{"error":"Invalid history date range"}');return;}
    try{new Intl.DateTimeFormat('en-US',{timeZone:tz});}catch{res.writeHead(400);res.end('{"error":"Invalid time zone"}');return;}
    res.end(JSON.stringify(await portfolioHistory(chain,wallet,begin,end,tz)));
   }else res.end(JSON.stringify(await portfolioSnapshot(chain,wallet,{lite:url.searchParams.get('lite')==='1'})));
  }catch{res.writeHead(502);res.end('{"error":"Portfolio data is temporarily unavailable. Try again shortly."}');}return;
 }
 if(url.pathname==='/api/trenches/balance'){
  res.setHeader('Cache-Control','no-store');
  const wallet=url.searchParams.get('wallet')||'',address=url.searchParams.get('address')||'';
  if(![wallet,address].every(value=>/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value))){res.writeHead(400);res.end('{}');return;}
  try{const rpc=async(method,params)=>{const response=await fetch(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(10000)});const body=await response.json();if(!response.ok||body.error)throw Error('Balance unavailable');return body.result;};const [native,tokens]=await Promise.all([rpc('getBalance',[wallet,{commitment:'confirmed'}]),rpc('getTokenAccountsByOwner',[wallet,{mint:address},{encoding:'jsonParsed',commitment:'confirmed'}])]);let amount=0n;let decimals;for(const entry of tokens.value){const token=entry.account.data.parsed.info.tokenAmount;amount+=BigInt(token.amount);decimals=token.decimals;}if(decimals===undefined)decimals=(await quoteMetadata('501',address)).decimals;res.end(JSON.stringify({nativeAmount:String(native.value),tokenAmount:String(amount),tokenDecimals:decimals}));}catch{res.writeHead(502);res.end('{"error":"Balance unavailable"}');}return;
 }
 // Our own token: the indexers have no profile for it, so its official links are set here.
 const MOPAO_TOKEN='0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096',MOPAO_SOCIALS={website:'https://mopao.xyz',x:'https://x.com/mopaoxyz',telegram:'https://t.me/mopaoxyz'};
 if(url.pathname==='/api/trenches/socials'){
  try{const chain=url.searchParams.get('chain'),address=url.searchParams.get('address')||'';const target=address.toLowerCase();if(chain==='4663'&&target===MOPAO_TOKEN){res.end(JSON.stringify(MOPAO_SOCIALS));return;}let social;for(const entry of cache.values()){const t=Array.isArray(entry.data)?entry.data.find(t=>String(t.tokenAddress||t.tokenContractAddress||'').toLowerCase()===target):null;if(t?.social){social=t.social;break;}}const extra=await Promise.race([tokenSocials(chain,address).catch(()=>({})),new Promise(r=>setTimeout(r,6000,{}))]);res.end(JSON.stringify({...extra,...social}));}catch{res.writeHead(502);res.end('{}');}return;
 }
 if(url.pathname==='/api/trenches/terminal'){
  const kind=url.searchParams.get('kind'),chainQ=url.searchParams.get('chain'),addressQ=url.searchParams.get('address')||'';
  // Fresh launchpad tokens: the on-chain stream (same data as the Trenches card) answers first.
  try{if(isTradeChain(chainQ)&&validAddress(chainQ,addressQ)){const streamed=evmTerminal(chainQ,addressQ,kind);if(streamed&&(streamed.length||(kind!=='holders'&&kind!=='trades'))){res.end(JSON.stringify({items:streamed}));return;}}}catch{/* provider below */}
  // pump.fun tokens the Solana stream tracks: trades seen on-chain and the holder book built from them.
  try{if(chainQ==='501'&&(kind==='trades'||kind==='holders')){const rows=solanaTerminal(addressQ,kind);if(rows?.length){res.end(JSON.stringify({items:rows}));return;}}}catch{/* provider below */}
  if(kind==='trades'&&isTradeChain(chainQ)&&validAddress(chainQ,addressQ)){
   const key=chainQ+':'+(chainQ==='501'?addressQ:addressQ.toLowerCase());
   const entry=recentTrades.get(key)??{};
   const age=Date.now()-(entry.updatedAt??0);
   if (age<4000) {res.end(JSON.stringify({items:entry.rows}));return;}
   const pending=recentTradesFor(chainQ,addressQ,key,entry);
   if(entry.rows&&(entry.rows.length ? age<300000 : age<60000)){res.end(JSON.stringify({items:entry.rows,stale:true}));return;}
   let timeout;
   const rows=await Promise.race([pending,new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),4500);})]);
   clearTimeout(timeout);
   if(rows){res.end(JSON.stringify({items:rows}));return;}
   res.writeHead(503,{'Retry-After':'1'});
   res.end('{"error":"Recent trades are temporarily unavailable"}');return;
  }
  // EVM holder list: the Transfer-log replay (Base / BNB / Robinhood) or Blockscout (Ethereum); asking queues it first.
  try{if(kind==='holders'&&chainQ!=='501'&&isTradeChain(chainQ)&&validAddress(chainQ,addressQ)){const card=cardFor(addressQ);let born=Number(card?.createdTimestamp);if(born>0&&born<1e12)born*=1000;const rows=evmHolderList(chainQ,addressQ,born||undefined,card?.creatorAddress,Number(card?.createdBlock)||undefined);if(rows?.length){res.end(JSON.stringify({items:rows}));return;}}}catch{/* provider below */}
  // Free sources before OKX (no provider dependency): header stats from DexScreener + chain + the Trenches card,
  // holder metrics from the card.
  try{if(isTradeChain(chainQ)&&validAddress(chainQ,addressQ)&&(kind==='stats'||kind==='advanced')){
   const card=cardFor(addressQ);
   if(kind==='advanced'&&card?.tags&&Object.keys(card.tags).length){const tg=card.tags;res.end(JSON.stringify({items:[{top10HoldPercent:tg.top10HoldingsPercent,devHoldingPercent:tg.devHoldingsPercent,bundleHoldingPercent:tg.bundlersPercent,sniperHoldingPercent:tg.snipersPercent,tokenTags:[]}]}));return;}
   if(kind==='trades'||kind==='holders'){/* handled below */}
   if(kind==='stats'){withPumpReserve(chainQ,addressQ,{},card);const row=await fallbackStats(chainQ,addressQ,card,()=>candleFeed(chainQ,addressQ,'1H')).catch(()=>null);if(row?.price||row?.marketCap){res.end(JSON.stringify({items:[withPumpReserve(chainQ,addressQ,row,card)]}));return;}}
  }
   if(isTradeChain(chainQ)&&validAddress(chainQ,addressQ)&&kind==='holders'){
    const rows=await freeHolders(chainQ,addressQ);
    if(rows?.length){res.end(JSON.stringify({items:rows}));return;}
   }
  }catch{/* OKX below */}
  try{const items=await terminalData(url.searchParams.get('chain'),url.searchParams.get('address')||'',url.searchParams.get('kind'));if(kind==='stats'&&items[0]){items[0]=withPumpReserve(chainQ,addressQ,items[0],cardFor(addressQ));const target=(url.searchParams.get('address')||'').toLowerCase();for(const entry of cache.values()){const t=Array.isArray(entry.data)?entry.data.find(t=>String(t.tokenAddress||t.tokenContractAddress||'').toLowerCase()===target):null;if(t?.tags){items[0]={...items[0],audit:t.tags,bondingPercent:t.bondingPercent};break;}}}res.end(JSON.stringify({items}));}catch{
   // Provider down (OKX quota): header stats from the Trenches card of this token when one is listed.
   // DexScreener + on-chain supply + chart candles + the token's Trenches card (holders, bonding, holder metrics).
   if(kind==='stats'||kind==='advanced'){
    const card=cardFor(addressQ);
    if(kind==='advanced'&&card?.tags){const tg=card.tags;res.end(JSON.stringify({items:[{top10HoldPercent:tg.top10HoldingsPercent,devHoldingPercent:tg.devHoldingsPercent,bundleHoldingPercent:tg.bundlersPercent,sniperHoldingPercent:tg.snipersPercent,tokenTags:[]}]}));return;}
    const row=kind==='stats'&&isTradeChain(chainQ)&&validAddress(chainQ,addressQ)?await fallbackStats(chainQ,addressQ,card,()=>candleFeed(chainQ,addressQ,'1H')).catch(()=>null):null;
    if(row){res.end(JSON.stringify({items:[withPumpReserve(chainQ,addressQ,row,card)]}));return;}
   }
   // No provider has it: free holder list / cached holder metrics, else an empty answer (the page shows its empty state, not an error).
   const valid=isTradeChain(chainQ)&&validAddress(chainQ,addressQ);
   if(valid&&kind==='holders'){const rows=await holderList(chainQ,addressQ).catch(()=>[]);res.end(JSON.stringify({items:rows}));return;}
   if(valid&&kind==='advanced'){const tg=securityTags(chainQ,addressQ,true);res.end(JSON.stringify({items:tg?[{top10HoldPercent:tg.top10HoldingsPercent,devHoldingPercent:tg.devHoldingsPercent,tokenTags:[]}]:[]}));return;}
   if(valid){res.end('{"items":[]}');return;}
   res.writeHead(400);res.end('{"error":"Invalid token"}');}return;
 }
 if(url.pathname==='/api/trenches/grad-state'){res.end(JSON.stringify(graduatedState(url.searchParams.get('chain')||'',url.searchParams.get('address')||'')));return;}
 if(url.pathname==='/api/trenches/holder-state'){res.end(JSON.stringify(evmHolderState(url.searchParams.get('chain')||'',url.searchParams.get('address')||'')));return;}
 if(url.pathname==='/api/trenches/unknown-launchers'){const chain=url.searchParams.get('chain')||'8453';const by={};for(const t of evmItems(chain)){if(t.protocolName)continue;const k=(t.factory||'-')+'|'+(t.venue||'')+'|'+(t.pooled?'pool':'nopool');(by[k]??=[]).push(t.tokenAddress);}res.end(JSON.stringify(Object.entries(by).map(([k,v])=>[k,v.length,v.slice(0,3)]).sort((x,y)=>y[1]-x[1])));return;}
 if(url.pathname==='/api/trenches/gate'){res.end(JSON.stringify({gate:gateStats(),security:securityStats(),pollErrors:Object.fromEntries(Object.entries(pollErrors).filter(([,e])=>Date.now()-e.at<60000)),bscFlapGraduating:evmGraduating('56').filter(t=>t.flap).length}));return;}
 if(url.pathname==='/api/trenches/candles'){
  const chain=url.searchParams.get('chain'),address=url.searchParams.get('address'),bar=url.searchParams.get('bar')||'1m';
  if(!isTradeChain(chain)||!address||!validAddress(chain,address)||!['1s','15s','30s','1m','3m','5m','15m','30m','1H','2H','4H','6H','12H','1D','1W','1M'].includes(bar)){res.writeHead(400);res.end('{}');return;}
  let streamed = null;
  try { streamed = evmTerminal(chain,address,'candles',bar); } catch { /* use provider history */ }
  if (streamed?.length >= 30 || (streamed?.length && evmTerminal(chain,address,'active-curve'))) {
   res.end(JSON.stringify({candles:streamed,source:'onchain'}));return;
  }
  const tradeKey = chain + ':' + (chain === '501' ? address : address.toLowerCase());
  const entry = recentTrades.get(tradeKey);
  const knownPool = evmTerminal(chain,address,'trade-pool');
  const seconds = candleBarSeconds[bar];
  const chartKey = tradeKey + ':' + bar;
  const previous = recentCharts.get(chartKey);
  const retained = previous && Date.now() - previous.at < 15 * 60_000 ? previous : null;
  if (knownPool && !retained && entry?.rows?.length === 0 && Date.now() - entry.updatedAt < 4000) {
   res.end(JSON.stringify({candles:[],source:'onchain'}));return;
  }
  const localTrades = chain === '501' ? solanaTerminal(address,'trades') : null;
  const tradeSeed = seconds && candlesFromTrades(localTrades?.length ? localTrades : entry?.rows, seconds);
  const secondSeed = seconds && recentSecondCandles(chain,address,seconds);
  const minuteSeed = seconds && cachedMinuteCandles(chain,address,seconds);
  const seed = [streamed,tradeSeed,secondSeed,minuteSeed].reduce((best,rows) => (rows?.length || 0) > (best?.length || 0) ? rows : best,null);
  // Real recent trades can draw the first candles while providers fetch longer history.
  const best = await new Promise(resolve => {
   let remaining = seconds ? 3 : 2, finished = false, fallbackTimer, deadline;
   let top = seed?.length ? {v:seed,source:seed === secondSeed ? 'okx-cache' : seed === minuteSeed ? 'geckoterminal-cache' : 'onchain'} : null;
   const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    resolve(top);
   };
   const accept = (v, source) => {
    if (finished) return;
    if (Array.isArray(v) && v.length && (!top || v.length > top.v.length)) top = {v,source};
    if (--remaining === 0 || v?.length >= 10) {
     clearTimeout(fallbackTimer);
     finish();
    }
   };
   Promise.resolve().then(() => freeCandles(chain,address,bar,!url.searchParams.has('warm'))).then(v => accept(v,'geckoterminal'), () => accept(null,'geckoterminal'));
   fallbackTimer = setTimeout(() => {
    candleFeed(chain,address,bar).then(v => accept(v,'okx'), () => accept(null,'okx'));
   },400);
   // Let the fallback warm its cache even if the first response uses a short series.
   deadline = setTimeout(finish, top || retained ? 750 : 4800);
   if (seconds) {
    const tradeEntry = entry ?? {};
    const recent = recentTradesFor(chain,address,tradeKey,tradeEntry);
    recent.then(rows => {
     if (knownPool && !finished && !top && !retained && rows?.length === 0) {
      top = {v:[],source:'onchain'};
      clearTimeout(fallbackTimer);
      finish();
      return;
     }
     accept(candlesFromTrades(rows,seconds),'onchain');
    });
   }
  });
  if (best?.v.length && retained?.source === best.source && best.v.length < retained.v.length) {
   const byTime = new Map(retained.v.map(row => [Number(row[0]),row]));
   for (const row of best.v) byTime.set(Number(row[0]),row);
   best.v = [...byTime.values()].sort((a,b) => Number(a[0]) - Number(b[0])).slice(-1000);
  }
  if (best?.v.length && (!retained || best.v.length >= retained.v.length || Date.now() - retained.at > 300000)) {
   recentCharts.delete(chartKey);
   recentCharts.set(chartKey,{...best,at:Date.now()});
   if (recentCharts.size > 300) recentCharts.delete(recentCharts.keys().next().value);
   res.end(JSON.stringify({candles:best.v,source:best.source}));return;
  }
  if (retained) {res.end(JSON.stringify({candles:retained.v,source:retained.source,stale:true}));return;}
  if (best) {res.end(JSON.stringify({candles:best.v,source:best.source}));return;}
  res.writeHead(502);res.end('{"error":"Chart history unavailable"}');return;
 }
 if(url.pathname==='/api/trenches/trade-quote'&&req.method==='POST'){
  res.setHeader('Cache-Control','no-store');
  const origin=req.headers.origin;
  if(origin&&!/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/.test(origin)){res.writeHead(403);res.end('{"error":"Origin not allowed"}');return;}
  try{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Request too large');}const input=JSON.parse(raw);res.end(JSON.stringify(await buildTradeQuote(input)));}catch(error){res.writeHead(422);res.end(JSON.stringify({error:error.message||'Quote unavailable'}));}return;
 }
 // Mopao trade ledger: the client reports a confirmed tx hash; amounts and the wallet are re-read on-chain.
 if(url.pathname==='/api/trenches/ledger'&&req.method==='GET'){
  res.setHeader('Cache-Control','no-store');
  const chain=url.searchParams.get('chain')||'',wallet=url.searchParams.get('wallet')||'',token=url.searchParams.get('token')||'';
  if(!isTradeChain(chain)||!validAddress(chain,wallet)||!validAddress(chain,token)){res.writeHead(400);res.end('{"error":"Invalid request"}');return;}
  res.end(JSON.stringify({entries:ledgerTrades(chain,wallet,token)}));return;
 }
 if(url.pathname==='/api/trenches/ledger'&&req.method==='POST'){
  res.setHeader('Cache-Control','no-store');
  const origin=req.headers.origin;
  if(origin&&!/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/.test(origin)){res.writeHead(403);res.end('{"error":"Origin not allowed"}');return;}
  const release=recordGuard(String(req.headers['x-mopao-client']||req.socket.remoteAddress||''));
  if(!release){res.writeHead(429,{'Retry-After':'60'});res.end('{"error":"Too many requests. Try again in a minute."}');return;}
  try{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1024)throw Error('Request too large');}const input=JSON.parse(raw);res.end(JSON.stringify({entries:await recordTrade(String(input.chain||''),String(input.txHash||''))}));}catch(error){res.writeHead(422);res.end(JSON.stringify({error:error.message||'Trade could not be recorded'}));}finally{release();}return;
 }
 if(url.pathname==='/api/trenches/trade-config'){
  const config=tradeConfiguration();res.end(JSON.stringify({feeBps:config.feeBps,feePercent:config.feePercent,bscFeeConfigured:Boolean(config.recipients.bsc),solanaFeeConfigured:Boolean(config.recipients.solana),executionEnabled:config.executionEnabled}));return;
 }
 // One price per token for the token page header: the consensus of every source (the same number the cards use).
 if(url.pathname==='/api/trenches/price'){
  const chain=url.searchParams.get('chain'),address=url.searchParams.get('address');
  if(!isTradeChain(chain)||!address||!validAddress(chain,address)){res.writeHead(400);res.end('{}');return;}
  try{const value=await tokenPrice(chain,address);res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({item:value}));}
  catch{res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"item":null}');}
  return;
 }
 if(url.pathname==='/api/trenches/quote'){
  const chain=url.searchParams.get('chain'),address=url.searchParams.get('address');
  if(!isTradeChain(chain)||!address||!validAddress(chain,address)){res.writeHead(400);res.end('{}');return;}
  // Token logo / name: DexScreener only has images of paid profiles, so the token's Trenches card fills them.
  try{const free=await freeQuoteMetadata(chain,address).catch(()=>null);const meta=free||await quoteMetadata(chain,address);if(meta&&chain==='4663'&&address.toLowerCase()==='0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096')meta.logo='https://app.mopao.xyz/mopao-token-logo.png';const card=cardFor(address);res.end(JSON.stringify(meta?{...meta,logo:meta.logo||card?.logoUrl||null,name:meta.name||card?.name,symbol:meta.symbol||card?.symbol}:meta));}catch{res.writeHead(502);res.end('{"error":"Quote metadata unavailable"}');}return;
 }
 if(url.pathname==='/api/trenches/protocols'){
  try{const metadata=await protocolMetadata();res.end(JSON.stringify({items:[...metadata.entries()].filter(([key])=>isTradeChain(key.split(':')[0])).map(([key,p])=>({chainIndex:key.split(':')[0],protocolName:p.protocolName,protocolLogo:p.protocolLogo})).sort((a,b)=>a.protocolName.localeCompare(b.protocolName))}));}catch{
   // OKX catalog unavailable: build the launchpad filter list from the lists being served.
   const seen=new Map();for(const [key,entry] of cache){const chainIndex=key.split(':')[0];for(const t of entry.data||[]){const d=decorateProtocol(t);if(d.protocolName&&isTradeChain(chainIndex))seen.set(chainIndex+':'+d.protocolName,{chainIndex,protocolName:d.protocolName,protocolLogo:d.protocolLogo});}}
   res.end(JSON.stringify({items:[...seen.values()].sort((a,b)=>a.protocolName.localeCompare(b.protocolName))}));
  }return;
 }
 // One SSE connection carries every list the page shows (?lists=501:NEW,56:NEW,...): browsers allow only ~6
 // connections per site, so one stream per column x network would starve.
 if(url.pathname==='/api/trenches/stream'){
  const keys=[...new Set(String(url.searchParams.get('lists')||'').split(',').filter(Boolean))].filter(k=>{const [c,st]=k.split(':');return isTradeChain(c)&&['NEW','MIGRATING','MIGRATED'].includes(st);}).slice(0,15);
  if(!keys.length){res.writeHead(400);res.end('{}');return;}
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
  res.flushHeaders?.();
  for(const key of keys){
   (subscribers.get(key)||subscribers.set(key,new Set()).get(key)).add(res);
   if(cache.has(key)) send(key);
  }
  // Keeps the sources of these lists running (same demand signal as a poll); each list is sent once it exists.
  const keep=()=>Promise.all(keys.map(async key=>{
   try {
    await tokens(...key.split(':'));
    if(!res.destroyed && !stateOf(key).sent) send(key);
   } catch { /* Keep the stream open while providers recover. */ }
  }));
  void keep();
  const demand=setInterval(keep,1000);
  const ping=setInterval(()=>{
   const revisions = {};
   for(const key of keys){
    const state = stateOf(key);
    if(!state.sent && cache.has(key)) send(key);
    if(state.sent) revisions[key] = state.revision;
   }
   res.write('event: heartbeat\ndata: ' + JSON.stringify(revisions) + '\n\n');
  },15000);
  res.on('close',()=>{clearInterval(demand);clearInterval(ping);for(const k of keys)subscribers.get(k)?.delete(res);});
  return;
 }
 if(url.pathname!=='/api/trenches'){res.writeHead(404);res.end('{}');return;}
 const chain=url.searchParams.get('chain')||'501',stage=url.searchParams.get('stage')||'NEW';
 if(!isTradeChain(chain)||!['NEW','MIGRATING','MIGRATED'].includes(stage)){res.writeHead(400);res.end('{"error":"Invalid filter"}');return;}
 try{const entry=await tokens(chain,stage);res.end(JSON.stringify({items:entry.data.map(decorateProtocol).filter(launchpadRow),updatedAt:new Date(entry.time).toISOString(),stale:Boolean(entry.disk)||Date.now()-entry.time>60000,source:entry.fallback?'fallback':'okx'}));}catch{
  // Any last good list (memory or disk) beats an empty column; the client shows its age.
  const last=cache.get(`${chain}:${stage}`);
  if(last){res.end(JSON.stringify({items:last.data.map(decorateProtocol).filter(launchpadRow),updatedAt:new Date(last.time).toISOString(),stale:true}));return;}
  // Chains with no source for this list while OKX is down (e.g. Graduating on Base/Ethereum/Robinhood): an empty
  // column, not a red error; the column fills again as soon as a source answers.
  if(!FALLBACK_SOURCES[chain]?.[stage]&&!(stage==='NEW'&&NEW_SOURCES[chain])){res.end(JSON.stringify({items:[],updatedAt:new Date().toISOString(),stale:true}));return;}
  res.writeHead(502);res.end('{"error":"Market feed unavailable. Try again shortly."}');
 }
}).listen(Number(process.env.MOPAO_FEED_PORT||3102),'127.0.0.1',()=>{console.log('Mopao market feed ready');startStockSparkWarmer(Number(process.env.MOPAO_FEED_PORT||3102));}); 
