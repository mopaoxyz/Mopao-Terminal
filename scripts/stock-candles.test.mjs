import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChart, stockCandles } from './stock-candles.mjs';

const body = { chart: { result: [{ timestamp: [100, 160, 220], indicators: { quote: [{ open: [1, null, 3], high: [2, 2, 4], low: [1, 1, 3], close: [2, 2, 4], volume: [10, 0, 5] }] } }] } };

test('rows follow the chart format and gaps are dropped', () => {
  assert.deepEqual(parseChart(body), [['100000', '1', '2', '1', '2', '0', '10'], ['220000', '3', '4', '3', '4', '0', '5']]);
  assert.deepEqual(parseChart({}), []);
});

test('only registry tickers and known bars are fetched', async () => {
  let calls = 0;
  const get = async () => { calls++; return { ok: true, json: async () => body }; };
  assert.equal(await stockCandles('NOPE', '15m', get), null);
  assert.equal(await stockCandles('NVDA', '5s', get), null);
  assert.equal((await stockCandles('NVDA', '15m', get, 1e12)).length, 2);
  assert.equal((await stockCandles('NVDA', '15m', get, 1e12 + 1000)).length, 2);
  assert.equal(calls, 1);
});
