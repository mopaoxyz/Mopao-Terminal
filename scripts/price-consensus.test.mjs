import test from 'node:test';
import assert from 'node:assert/strict';
import {consensus, dexQuote} from './price-consensus.mjs';

test('no sources gives nothing', () => assert.equal(consensus([]), null));
test('one source is used and marked single', () => {
  const c = consensus([{source: 'dexscreener', price: 2, supply: 1000}]);
  assert.equal(c.price, 2); assert.equal(c.marketCap, 2000); assert.equal(c.confidence, 'single');
});
test('agreeing sources give their middle', () => {
  const c = consensus([{source: 'jupiter', price: 1.0}, {source: 'geckoterminal', price: 1.1}, {source: 'dexscreener', price: 1.05, supply: 100}]);
  assert.equal(c.confidence, 'agree'); assert.equal(c.price, 1.05); assert.equal(c.marketCap, 105);
});
test('a far-off source is dropped, not shown (DexScreener +388% case)', () => {
  const c = consensus([{source: 'jupiter', price: 1}, {source: 'geckoterminal', price: 1.1}, {source: 'dexscreener', price: 4.88}]);
  assert.equal(c.confidence, 'majority'); assert.deepEqual(c.sources.sort(), ['geckoterminal', 'jupiter']); assert.ok(c.price < 1.2);
});
test('two sources that disagree: the higher-priority one answers', () => {
  const c = consensus([{source: 'dexscreener', price: 1}, {source: 'jupiter', price: 3}]);
  assert.equal(c.confidence, 'disputed'); assert.equal(c.price, 3); assert.deepEqual(c.sources, ['jupiter']);
});
test('invalid prices are ignored', () => {
  const c = consensus([{source: 'jupiter', price: 0}, {source: 'geckoterminal', price: NaN}, {source: 'dexscreener', price: 5}]);
  assert.equal(c.price, 5); assert.equal(c.confidence, 'single');
});
test('dexQuote takes the supply from market cap / price', () => {
  const q = dexQuote({priceUsd: '0.5', marketCap: 500});
  assert.equal(q.supply, 1000);
  assert.equal(dexQuote({priceUsd: '0'}), null);
});
