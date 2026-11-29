import {readFile, mkdir, writeFile, rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createMarketArchive} from './market-archive.mjs';
import {discoverOkxMarkets} from './market-okx-discovery.mjs';
import {TRADE_CHAINS, dexscreenerNetwork, geckoNetwork, isEvm, addressKey, validAddress} from '../shared/chains.mjs';
const archive = createMarketArchive(process.env.MARKET_ARCHIVE_FILE || '.cache/market-pool-archive.json', process.env.MARKET_ARCHIVE_FILE ? undefined : 'config/market-archive-seed.json');
const refreshCursor = new Map();
const sourceCache = new Map(), sourcePending = new Map();

const networkIds = Object.fromEntries(TRADE_CHAINS.map(chain => [chain, geckoNetwork(chain)]));
const cache = new Map(), pending = new Map();
let calls = [];
let sourceQueue = Promise.resolve(), nextSourceAt = 0;
const numeric = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);

// Shared GeckoTerminal client: one paced queue and disk cache for every caller (Spot discovery, Trenches new pairs).
export async function geckoGet(path, ttl = 60000) {
      const demoKey = process.env.COINGECKO_DEMO_API_KEY?.trim();
      const file = '.cache/market-discovery-cache/' + createHash('sha256').update(path).digest('hex') + '.json';
      let stored = sourceCache.get(path);
      if (!stored) {try {stored = JSON.parse(await readFile(file, 'utf8'));sourceCache.set(path,stored);} catch {/* cache is optional */}}
      if (stored && Date.now() - stored.time < ttl) return {...stored.payload, _observedAt:stored.time};
      if (sourcePending.has(path)) return sourcePending.get(path);
      const task = sourceQueue.then(async () => {
        const delay = nextSourceAt - Date.now();
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        nextSourceAt = Date.now() + (demoKey ? 1000 : 6500);
        const stamp = Date.now();
        calls = calls.filter(time => stamp - time < 60000);
        if (calls.length >= (demoKey ? 25 : 24)) {const delay = 60050 - (Date.now() - calls[0]);if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));calls = calls.filter(time => Date.now() - time < 60000);}
        calls.push(Date.now());
        nextSourceAt = Date.now() + (demoKey ? 1000 : 6500);
        const response = await fetch((demoKey ? 'https://api.coingecko.com/api/v3/onchain' : 'https://api.geckoterminal.com/api/v2') + path, {
          signal: AbortSignal.timeout(15000), headers: demoKey ? {accept: 'application/json', 'x-cg-demo-api-key': demoKey} : {accept: 'application/json;version=20230302'},
        });
        if (!response.ok) {if (response.status === 429) nextSourceAt = Date.now() + 30000;throw new Error('Market source unavailable.');}
        const payload = await response.json();
        const entry={time:Date.now(),payload};sourceCache.set(path, entry);
        try {await mkdir('.cache/market-discovery-cache',{recursive:true});const temporary=file+'.tmp';await writeFile(temporary,JSON.stringify(entry),'utf8');await rename(temporary,file);} catch {/* archive remains authoritative */}
        if (sourceCache.size > 150) sourceCache.delete(sourceCache.keys().next().value);
        return {...payload,_observedAt:entry.time};
      }).finally(() => sourcePending.delete(path));
      sourceQueue = task.catch(() => {});
      sourcePending.set(path, task);return task;
    }

export function normalizeMarketPools(payload, chain, listings = []) {
  const network = networkIds[chain];
  if (!network || !Array.isArray(payload.data)) throw new Error('Invalid market response.');
  const tokens = new Map((payload.included || []).filter(item => item.type === 'token').map(item => [item.id, item.attributes || {}]));
  const token = id => {
    const data = tokens.get(id) || {}, address = String(data.address || String(id || '').replace(network + '_', ''));
    return {address, name: data.name || null, symbol: data.symbol || null, logo: data.image_url || null, coinId: data.coingecko_coin_id || null};
  };
  return payload.data.flatMap(item => {
    if (!String(item.id || '').startsWith(network + '_')) return [];
    const a = item.attributes || {}, rel = item.relationships || {};
    const base = token(rel.base_token?.data?.id), quote = token(rel.quote_token?.data?.id);
    const poolAddressValid = isEvm(chain) ? /^0x(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(String(a.address || '')) : validAddress(chain, String(a.address || ''));
    if (!poolAddressValid || !validAddress(chain, base.address)) return [];
    return [{
      id: chain + ':' + addressKey(chain, a.address), chain, address: a.address, name: a.name || base.symbol || 'Pool', base, quote,
      dex: String(rel.dex?.data?.id || '').replaceAll('_', ' '),
      price: numeric(a.base_token_price_usd), change24h: numeric(a.price_change_percentage?.h24), change6h: numeric(a.price_change_percentage?.h6),
      marketCap: numeric(a.market_cap_usd), fdv: numeric(a.fdv_usd), volume: numeric(a.volume_usd?.h24), liquidity: numeric(a.reserve_in_usd),
      activity: Object.fromEntries(['m5','h1'].map(period => [period, {volume: numeric(a.volume_usd?.[period]), buys: numeric(a.transactions?.[period]?.buys), sells: numeric(a.transactions?.[period]?.sells), change: numeric(a.price_change_percentage?.[period])}])),
      createdAt: a.pool_created_at || null,
      listed: listings.some(listing => listing.approved === true && listing.chain === chain && addressKey(chain, String(listing.tokenAddress)) === addressKey(chain, base.address)),
    }];
  });
}

const readListings = () => readFile(new URL('../config/market-listings.json', import.meta.url), 'utf8').then(JSON.parse).then(v => Array.isArray(v) ? v : []).catch(() => []);

/** DexScreener pairs of a Mopao Listed token, in the Spot pool shape (a bonding-curve token is not on GeckoTerminal). */
export function listedPools(pairs, listing) {
  const chain = listing.chain, same = value => addressKey(chain, String(value)) === addressKey(chain, String(listing.tokenAddress));
  // One row per token: its deepest pool.
  const depth = p => Number(p.liquidity?.usd) || 0;
  return (Array.isArray(pairs) ? pairs : []).filter(p => p?.pairAddress && same(p.baseToken?.address)).sort((a, b) => depth(b) - depth(a)).slice(0, 1).map(p => ({
    id: chain + ':' + addressKey(chain, p.pairAddress), chain, address: p.pairAddress, name: p.baseToken.symbol + ' / ' + p.quoteToken?.symbol,
    base: {address: p.baseToken.address, name: p.baseToken.name || null, symbol: p.baseToken.symbol || null, logo: p.info?.imageUrl || listing.logo || null, coinId: null},
    quote: {address: p.quoteToken?.address, name: p.quoteToken?.name || null, symbol: p.quoteToken?.symbol || null, logo: null, coinId: null},
    dex: String(p.dexId || ''), price: numeric(p.priceUsd), change24h: numeric(p.priceChange?.h24), change6h: numeric(p.priceChange?.h6),
    marketCap: numeric(p.marketCap), fdv: numeric(p.fdv), volume: numeric(p.volume?.h24), liquidity: numeric(p.liquidity?.usd),
    activity: Object.fromEntries(['m5', 'h1'].map(period => [period, {volume: numeric(p.volume?.[period]), buys: numeric(p.txns?.[period]?.buys), sells: numeric(p.txns?.[period]?.sells), change: numeric(p.priceChange?.[period])}])),
    createdAt: p.pairCreatedAt ? new Date(p.pairCreatedAt).toISOString() : null, listed: true,
  }));
}

/** A quiet bonding-curve token can drop off DexScreener. The listing names its pool, so it stays on Spot,
 *  priced from the data server's own on-chain trades. */
export function fallbackListedPool(listing, stats) {
  const positive = value => Number(value) > 0 ? Number(value) : null;
  return {
    id: listing.chain + ':' + addressKey(listing.chain, listing.pool), chain: listing.chain, address: listing.pool, name: listing.symbol,
    base: {address: listing.tokenAddress, name: listing.name || listing.symbol, symbol: listing.symbol, logo: listing.logo || null, coinId: null},
    quote: {address: null, name: null, symbol: null, logo: null, coinId: null},
    dex: '', price: positive(stats?.price), change24h: null, change6h: null, marketCap: positive(stats?.marketCap), fdv: null,
    volume: null, liquidity: null, activity: {m5: {}, h1: {}}, createdAt: null, listed: true,
  };
}
const TRENCHES_STATS = 'http://127.0.0.1:3102/api/trenches/terminal?kind=stats';

// A cold network still waits for discovery: a listed token alone does not make the list warm.
const warm = chain => archive.list(chain).some(p => !p.listed);
const listedChecked = new Map();
async function refreshListed(chain) {
  if (Date.now() - (listedChecked.get(chain) || 0) < 60000) return;
  listedChecked.set(chain, Date.now());
  await Promise.all((await readListings()).filter(l => l.approved === true && l.chain === chain).map(async listing => {
    try {
      const response = await fetch(`https://api.dexscreener.com/tokens/v1/${dexscreenerNetwork(chain)}/${listing.tokenAddress}`, {signal: AbortSignal.timeout(5000)});
      if (!response.ok) return;
      let pools = listedPools(await response.json(), listing);
      if (!pools.length && listing.pool) {
        const stats = await fetch(`${TRENCHES_STATS}&chain=${chain}&address=${listing.tokenAddress}`, {signal: AbortSignal.timeout(5000)})
          .then(r => r.json()).then(r => r.items?.[0]).catch(() => null);
        pools = [fallbackListedPool(listing, stats)];
      }
      archive.remember(pools);
    } catch { /* the last retained values stay listed */ }
  }));
}

export async function marketExplorerPage(chain, kind = 'all', page = 1, search = '') {
  if (!networkIds[chain] || !['all', 'new'].includes(kind) || !Number.isInteger(page) || page < 1 || page > 10 || typeof search !== 'string' || search.length > 100) throw new Error('Invalid market request.');
  if(page===1)void discoverOkxMarkets(chain,(pools,time)=>archive.remember(pools,time)).catch(()=>{});
  if(page===1)await refreshListed(chain);
  const key = JSON.stringify([chain, kind, page, search]);
  const previous = cache.get(key);
  if (previous && Date.now() - previous.time < 60000) return {...previous.data,pools:archive.list(chain).filter(p => !search || `${p.name} ${p.base.name} ${p.base.symbol} ${p.base.address}`.toLowerCase().includes(search.toLowerCase()))};
  const retainedResponse = () => ({chain, page, pools: archive.list(chain).filter(p => !search || `${p.name} ${p.base.symbol} ${p.base.address} ${p.address}`.toLowerCase().includes(search.toLowerCase())), hasMore: true, asOf: Date.now(), stale: archive.list(chain).some(p => Date.now() - p.observedAt > 300000)});
  if (pending.has(key)) return warm(chain) ? retainedResponse() : pending.get(key);
  const task = (async () => {
    const now = Date.now(), demoKey = process.env.COINGECKO_DEMO_API_KEY?.trim();
    calls = calls.filter(time => now - time < 60000);
    if (calls.length >= (demoKey ? 25 : 24)) throw new Error('Market rate limit.');
    const network = networkIds[chain];
    const get = geckoGet;
    // Discovery: all ten 6-hour trending pages plus new pools.
    // Keep broad top-volume discovery as an additional source, not a hard limit.
    const params = index => new URLSearchParams({include:'base_token,quote_token',page:String(index)});
    const trendingPath = index => `/networks/${network}/trending_pools?${params(index)}&duration=6h`;
    const topPath = index => `/networks/${network}/pools?${params(index)}&sort=h24_volume_usd_desc`;
    const newPath = `/networks/${network}/new_pools?${params(1)}`;
    const path=trendingPath(page);
    const listings = await readListings();
    const remember = payload => archive.remember(normalizeMarketPools(payload, chain, listings), payload._observedAt || Date.now());
    let payload;
    try {payload=await get(path,page===1?60000:6*3600000);remember(payload);} catch(error) {
      if (!archive.list(chain).length) throw error;
      payload={data:[]};
    }
    if(page===1){
      const discovery=[
        ...Array.from({length:9},(_,i)=>({path:trendingPath(i+2),ttl:6*3600000})),
        {path:newPath,ttl:300000},
        ...Array.from({length:10},(_,i)=>({path:topPath(i+1),ttl:i===0?60000:6*3600000})),
      ];
      await Promise.allSettled(discovery.map(source=>get(source.path,source.ttl).then(remember)));
    }
    // Refresh retained pools directly, even after they leave the discovery feed.
    const retained = archive.list(chain);
    const cursor = (refreshCursor.get(chain) || 0) % Math.max(1, retained.length);
    const batch = [...retained.slice(cursor), ...retained.slice(0, cursor)].slice(0, 20);
    let stale = false;
    if (batch.length && page === 1) {
      try {
        const update = await get(`/networks/${network}/pools/multi/${batch.map(p => encodeURIComponent(p.address)).join(',')}?include=base_token,quote_token`);
        remember(update);
        refreshCursor.set(chain, cursor + batch.length);
      } catch {stale = true;}
    }
    const term = search.toLowerCase();
    const pools = archive.list(chain).filter(p => !term || `${p.name} ${p.base.name} ${p.base.symbol} ${p.base.address} ${p.address}`.toLowerCase().includes(term));
    const data = {chain, page, pools, hasMore: payload.data.length >= 20, asOf: now, stale};
    cache.set(key, {time: now, data});
    if (cache.size > 150) cache.delete(cache.keys().next().value);
    return data;
  })().catch(error => {
    if (previous && Date.now() - previous.time < 5 * 60000) return {...previous.data, stale: true};
    const retained = archive.list(chain);
    if (retained.length) return {chain, page, pools: retained.filter(p => !search || `${p.name} ${p.base.symbol} ${p.base.address}`.toLowerCase().includes(search.toLowerCase())), hasMore: false, asOf: Date.now(), stale: true};
    throw error;
  }).finally(() => pending.delete(key));
  pending.set(key, task);
  // Warm discovery in the background; never block existing markets on API limits.
  if (warm(chain)) return retainedResponse();
  // Cold network: answer as soon as either source (OKX discovery or GeckoTerminal) admits markets.
  return Promise.race([task, (async () => {for (let i = 0; i < 90 && !warm(chain); i++) await new Promise(resolve => setTimeout(resolve, 1000)); return warm(chain) ? retainedResponse() : task;})()]);
}
