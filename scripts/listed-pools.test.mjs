import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {listedPools, fallbackListedPool} from './market-explorer.mjs';
import {createMarketArchive} from './market-archive.mjs';

const token = '0x7a2da8e5ecc712f34f90c211f930e59136d77777';
const listing = {approved: true, chain: '56', tokenAddress: token, logo: '/logo.png'};
const pair = base => ({dexId: 'flapsh', pairAddress: '0x8d20eAd0124882cfA5459dD9378108AbE181dA31', baseToken: {address: base, symbol: 'MOPAO'},
  quoteToken: {address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', symbol: 'WBNB'}, priceUsd: '0.000003675', marketCap: 3675, liquidity: {usd: 7456}, volume: {h24: 918}});

test('only the listed contract is taken, and it is admitted below the size floor', () => {
  const pools = listedPools([pair('0x7a2DA8e5ECC712F34F90C211f930E59136d77777'), pair('0x1111111111111111111111111111111111111111')], listing);
  assert.equal(pools.length, 1);
  const deep = {...pair(token), pairAddress: '0x2222222222222222222222222222222222222222', liquidity: {usd: 90000}};
  assert.deepEqual(listedPools([pair(token), deep], listing).map(p => p.address), [deep.pairAddress]);
  assert.equal(pools[0].listed, true);
  assert.equal(pools[0].base.logo, '/logo.png');
  const archive = createMarketArchive(join(mkdtempSync(join(tmpdir(), 'mopao-')), 'archive.json'));
  archive.remember(pools);
  archive.remember([{...pools[0], id: '56:other', listed: false}]);
  assert.deepEqual(archive.list('56').map(p => p.id), [pools[0].id]);
});

test('a listed token DexScreener no longer returns stays listed from its named pool', () => {
  const pool = fallbackListedPool({...listing, symbol: 'MOPAO', pool: pair(token).pairAddress}, {price: '0.0000035', marketCap: '3541'});
  assert.equal(pool.id, listedPools([pair(token)], listing)[0].id);
  assert.equal(pool.price, 0.0000035);
  assert.equal(pool.liquidity, null);
  const archive = createMarketArchive(join(mkdtempSync(join(tmpdir(), 'mopao-')), 'archive.json'));
  archive.remember([pool]);
  assert.equal(archive.list('56').length, 1);
});
