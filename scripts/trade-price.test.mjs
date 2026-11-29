import test from 'node:test';
import assert from 'node:assert/strict';
import {tradePrice} from './trench-evm-stream.mjs';

test('a trade is priced whichever sign the pool reports for the token amount', () => {
  assert.equal(tradePrice(10, 5), 2);
  assert.equal(tradePrice(10, -5), 2);
});

test('no price without a quote price or a token amount', () => {
  assert.equal(tradePrice(null, 5), null);
  assert.equal(tradePrice(10, 0), null);
});
