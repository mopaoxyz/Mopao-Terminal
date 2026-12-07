import test from 'node:test';
import assert from 'node:assert/strict';
import { deepestMarkets } from './stock-spark-warmer.mjs';

const stocks = [{ ticker: 'AAA', tokens: [{ chain: '56', address: '0xAa' }, { chain: '501', address: 'SoLMint' }] }];

test('a stock is drawn from its deepest market', () => {
  const best = deepestMarkets({ '56:0xaa': { liquidity: 900 }, '501:SoLMint': { liquidity: 5000 } }, stocks);
  assert.deepEqual(best.get('AAA'), { chain: '501', address: 'SoLMint', liquidity: 5000 });
});

test('a pool with almost no liquidity is not used', () => {
  assert.equal(deepestMarkets({ '56:0xaa': { liquidity: 100 } }, stocks).has('AAA'), false);
});
