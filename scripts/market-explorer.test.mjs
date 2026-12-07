import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMarketPools, marketExplorerPage} from './market-explorer.mjs';
import {primaryMarketPools, marketTokenKey, filterMarketPools, sortMarketPools, quoteCategory, hotMarkets, marketViewSort} from '../web/src/lib/market-explorer.ts';

const tokenAddress = '0x' + 'a'.repeat(40), poolAddress = '0x' + 'b'.repeat(40), quote = '0x55d398326f99059ff775485246999027b3197955';
const payload = {data: [{id: 'bsc_' + poolAddress, attributes: {address: poolAddress, name: 'TOKEN / USDT', base_token_price_usd: '0.05', fdv_usd: '500000', market_cap_usd: null, reserve_in_usd: '75000', volume_usd: {h24: '100000'}, price_change_percentage: {h24: '-12', h6: '3'}, pool_created_at: '2026-11-09T00:00:00Z'}, relationships: {base_token: {data: {id: 'bsc_' + tokenAddress}}, quote_token: {data: {id: 'bsc_' + quote}}}}], included: [{id: 'bsc_' + tokenAddress, type: 'token', attributes: {address: tokenAddress, name: 'Token', symbol: 'TOKEN'}}, {id: 'bsc_' + quote, type: 'token', attributes: {address: quote, symbol: 'USDT'}}]};
const pool = normalizeMarketPools(payload, '56')[0];
const filters = {view: 'all', saved: [], pair: 'all', minLiquidity: 50000, minVolume: 50000, minCap: 0, now: Date.parse('2026-11-09T12:00:00Z')};

test('pool normalization keeps FDV separate from unknown market cap and isolates chains', () => {
  assert.equal(pool.marketCap, null); assert.equal(pool.fdv, 500000); assert.equal(pool.change24h, -12);
  assert.equal(pool.base.address, tokenAddress); assert.equal(pool.quote.address, quote);
  assert.deepEqual(normalizeMarketPools(payload, '501'), []);
  assert.deepEqual(normalizeMarketPools({...payload, data: [{...payload.data[0], id: 'eth_' + poolAddress}]}, '56'), []);
});
test('pair filters identify quote contracts rather than trusting a spoofed symbol', () => {
  assert.equal(quoteCategory(pool), 'stable');
  assert.equal(quoteCategory({...pool, quote: {address: tokenAddress, symbol: 'USDT'}}), 'other');
});
test('market views apply real volume/liquidity, listing approval, timestamps and saved identity', () => {
  const eligible = {...pool, marketCap: 250000, discoveredAt: Date.parse('2026-11-09T00:00:00Z')};
  assert.equal(filterMarketPools([pool], filters).length, 0);
  assert.equal(filterMarketPools([eligible], {...filters, view: 'losers'}).length, 1);
  assert.equal(filterMarketPools([eligible], {...filters, view: 'gainers'}).length, 0);
  assert.equal(filterMarketPools([eligible], {...filters, minCap: 300000}).length, 0);
  assert.equal(filterMarketPools([eligible], {...filters, view: 'new'}).length, 1);
  assert.equal(filterMarketPools([eligible], {...filters, view: 'new', now: Date.parse('2026-11-12T00:00:00Z')}).length, 0);
  assert.equal(filterMarketPools([eligible], {...filters, view: 'saved', saved: [pool.id]}).length, 1);
  assert.equal(filterMarketPools([eligible], {...filters, view: 'listed'}).length, 0);
  assert.equal(normalizeMarketPools(payload, '56', [{chain: '501', tokenAddress, approved: true}])[0].listed, false);
  assert.equal(normalizeMarketPools(payload, '56', [{chain: '56', tokenAddress: tokenAddress.toUpperCase(), approved: true}])[0].listed, true);
});
test('missing values sort last in either direction without mutating the market snapshot', () => {
  const input = [{...pool, id: 'unknown', marketCap: null}, {...pool, id: 'high', marketCap: 20}, {...pool, id: 'low', marketCap: 10}];
  assert.deepEqual(sortMarketPools(input, 'marketCap', 1).map(p => p.id), ['low', 'high', 'unknown']);
  assert.deepEqual(sortMarketPools(input, 'marketCap', -1).map(p => p.id), ['high', 'low', 'unknown']);
  assert.equal(input[0].id, 'unknown');
});
test('provider rejects unsupported chains and unbounded requests before calling upstream', async () => {
  await assert.rejects(marketExplorerPage('137'));
  await assert.rejects(marketExplorerPage('56', 'all', 100));
  await assert.rejects(marketExplorerPage('501', 'all', 1, 'x'.repeat(101)));
});

test('missing and invalid market caps stay excluded across every tab even with filters cleared', () => {
  for (const view of ['all', 'new', 'listed', 'gainers', 'losers', 'saved']) {
    for (const marketCap of [null, 0, -1, NaN, Infinity]) {
      assert.deepEqual(filterMarketPools([{...pool, marketCap, listed: true}], {...filters, view, saved: [pool.id], minLiquidity: 0, minVolume: 0, minCap: 0}), []);
    }
  }
});

test('one asset per chain selects the most traded pool, then liquidity, with stable token identity', () => {
 const base = {...pool, marketCap: 2000000, discoveredAt: 1000};
 const thin = {...base, id: 'thin', volume: 10, liquidity: 999999};
 const active = {...base, id: 'active', volume: 100, liquidity: 100000, discoveredAt: 2000};
 const deeper = {...active, id: 'deeper', liquidity: 200000, listed: true};
 const rows = primaryMarketPools([thin, active, deeper]);
 assert.equal(rows.length, 1);assert.equal(rows[0].id, 'deeper');assert.equal(rows[0].discoveredAt, 1000);
 assert.equal(marketTokenKey(rows[0]), marketTokenKey(thin));
 assert.equal(filterMarketPools(rows, {...filters, minVolume:0, view:'saved', saved:[marketTokenKey(thin)]}).length, 1);
 assert.equal(primaryMarketPools([base, {...base,id:'other-chain',chain:'501'}]).length, 2);
 assert.equal(primaryMarketPools([base, {...base,id:'upper',base:{...base.base,address:base.base.address.toUpperCase()}}]).length, 1);
});
test('identical symbols on different contracts remain separate and unknown caps cannot win', () => {
 const base = {...pool, marketCap: 2000000};
 assert.equal(primaryMarketPools([base, {...base,id:'clone',base:{...base.base,address:quote}}]).length, 2);
 assert.equal(primaryMarketPools([base, {...base,id:'unknown',marketCap:null,volume:9999999}])[0].id, base.id);
 const sol = {...base, chain:'501', base:{...base.base,address:'AbCd'}};
 assert.equal(primaryMarketPools([sol,{...sol,id:'different-case',base:{...sol.base,address:'abcd'}}]).length,2);
});

test('verified cross-network aliases show native SOL and one USDT/USDC despite larger bridged volume', () => {
 const sample={...pool,marketCap:10000000,volume:100000,liquidity:200000};
 const rows = primaryMarketPools([
 {...sample,id:'sol-bsc',chain:'56',base:{...pool.base,address:'0x570a5d26f7765ecb712c0924e4de545b89fd43df'},volume:9999999},
 {...sample,id:'sol-native',chain:'501',base:{...pool.base,address:'So11111111111111111111111111111111111111112'}},
 {...sample,id:'usdt-bsc',chain:'56',base:{...pool.base,address:'0x55d398326f99059ff775485246999027b3197955'}},
 {...sample,id:'usdt-native',chain:'501',base:{...pool.base,address:'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'}},
 {...sample,id:'usdc-bsc',chain:'56',base:{...pool.base,address:'0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'}},
 {...sample,id:'usdc-native',chain:'501',base:{...pool.base,address:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'}},
 ]);
 assert.deepEqual(rows.map(p=>p.id), ['sol-native','usdt-native','usdc-native']);
 assert.equal(rows[0].assetAliases.includes('sol-bsc'),true);
 assert.equal(marketTokenKey(rows[0]),'asset:solana');
 assert.equal(primaryMarketPools([rows[0], {...sample,id:'fake-sol',base:{...pool.base,symbol:'SOL'}}]).length,2);
});

test('provider verified coin identities can group across chains without ticker matching', () => {
 const a={...pool,marketCap:1000000,base:{...pool.base,coinId:'verified-example'}};
 const b={...a,id:'sol-bridge',chain:'501',base:{...a.base,address:'another-address'},volume:999999};
 assert.equal(primaryMarketPools([a,b]).length,1);
 assert.equal(primaryMarketPools([a,{...b,base:{...b.base,coinId:'another-asset'}}]).length,2);
});

test('stock instruments are excluded on BSC and Solana, including stock quote pairs, while crypto memes remain', () => {
 const good={...pool,marketCap:1000000};
 for(const chain of ['56','501']){
  for(const token of [{symbol:'NVDAx',name:'NVIDIA xStock',coinId:'nvidia-xstock'},{symbol:'SPCXB',name:'SpaceX',coinId:'spacex-bstocks-tokenized-stock'},{symbol:'FXIon',name:'iShares China ETF (Ondo Tokenized)',coinId:'ishares-china-large-cap-etf-ondo-tokenized'},{symbol:'PTN',name:'Palatin Technologies Common Stock - Backpack Securities'}]){
   assert.equal(primaryMarketPools([{...good,chain,base:{...good.base,...token}}]).length,0);
   assert.equal(primaryMarketPools([{...good,chain,quote:{...good.quote,...token}}]).length,0);
  }
 }
 assert.equal(primaryMarketPools([{...good,base:{...good.base,symbol:'STONK',name:'STONK',coinId:'stonk-3'}}]).length,1);
 assert.equal(primaryMarketPools([{...good,base:{...good.base,symbol:'SPX',name:'SPX6900 (Wormhole)',coinId:'spx6900'}}]).length,1);
});


test('Hot ranks movers (price move + volume surge), allows falling prices and withholds flat, blocked, stale or sell-less assets (pending screening is allowed)', () => {
  const now = Date.now();
  const active = {...pool, id: 'active', riskStatus: 'clear', observedAt: now, volume: 100000, activity: {m5: {volume: 20000, buys: 50, sells: 40, change: -5}}};
  const slower = {...active, id: 'slower', activity: {m5: {volume: 10000, buys: 25, sells: 25, change: 100}}};
  const unknown = {...active, id: 'unknown', riskStatus: 'unknown'};
  const blocked = {...active, id: 'blocked', riskStatus: 'blocked'};
  const stale = {...active, id: 'stale', observedAt: now - 900001};
  const noSales = {...active, id: 'no-sales', activity: {m5: {volume: 10000, buys: 999, sells: 0, change: 90}}};
  assert.deepEqual(hotMarkets([slower, unknown, blocked, stale, noSales, active], 'm5', now).map(p => p.id), ['slower', 'active', 'unknown']);
  const flat = {...active, id: 'flat', activity: {m5: {volume: 900000, buys: 900, sells: 900, change: 0.4}}};
  assert.deepEqual(hotMarkets([flat, active], 'm5', now).map(p => p.id), ['active']);
  assert.deepEqual(hotMarkets([active], 'h1', now), []);
  const weakVolume = {...active, activity: {m5: {volume: 2500, buys: 100, sells: 100, change: 10}}};
  const weakTrades = {...active, activity: {m5: {volume: 10000, buys: 10, sells: 9, change: 10}}};
  assert.deepEqual(hotMarkets([weakVolume, weakTrades], 'm5', now), []);
  const hourly = {...active, activity: {h1: {volume: 120000, buys: 300, sells: 300, change: -2}}};
  assert.equal(hotMarkets([hourly], 'h1', now).length, 1);
  assert.equal(hotMarkets([{...hourly, activity: {h1: {...hourly.activity.h1, volume: 119999}}}], 'h1', now).length, 0);
});

test('Recently Added defaults to first listing time, not volume or token creation age',()=>{
 const now=Date.now();const eligible={...pool,marketCap:1000000,liquidity:100000,volume:100000};
 const newest={...eligible,id:'newest',discoveredAt:now-1000,createdAt:'2020-01-01T00:00:00Z',volume:1};
 const older={...eligible,id:'older',discoveredAt:now-3600000,volume:100000000};
 const oldListing={...eligible,id:'old-listing',discoveredAt:now-86400001};
 const unknown={...eligible,id:'unknown',discoveredAt:undefined,createdAt:new Date(now).toISOString()};
 const options={...filters,minVolume:0,view:'new',now};
 const policy=marketViewSort('new');
 assert.equal(policy.column,'discoveredAt');assert.equal(policy.direction,-1);
 const rows=sortMarketPools(filterMarketPools([older,unknown,oldListing,newest],options),policy.column,policy.direction);
 assert.deepEqual(rows.map(p=>p.id),['newest','older']);
 assert.deepEqual(marketViewSort('all'),{column:'volume',direction:-1});
 assert.deepEqual(marketViewSort('losers'),{column:'change24h',direction:1});
});
