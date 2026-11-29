import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRugcheck, parseGoplus, parseExplorerHolders, holderRows} from './security-fill.mjs';

test('rugcheck: holders, top 10 without pools, insiders, dev share', () => {
  const t = parseRugcheck({totalHolders: 540, token: {supply: 1000}, creatorBalance: 50,
    markets: [{pubkey: 'POOL', liquidityA: 'A', liquidityB: 'B'}],
    topHolders: [{address: 'A', pct: 40}, {address: 'x1', pct: 3, insider: true}, {address: 'x2', pct: 2}, {address: 'POOL', pct: 9}]});
  assert.equal(t.totalHolders, '540'); assert.equal(t.top10HoldingsPercent, '5'); assert.equal(t.insidersPercent, '3'); assert.equal(t.devHoldingsPercent, '5');
});
test('rugcheck: empty or invalid answers give nothing', () => { assert.equal(parseRugcheck(null), null); assert.equal(parseRugcheck({}), null); });
test('goplus: holders, top 10 of people only, creator share', () => {
  const t = parseGoplus({holder_count: '450', creator_percent: '0.016', holders: [{percent: '0.5', is_contract: '1'}, {percent: '0.1', is_contract: '0'}, {percent: '0.05', is_contract: '0'}]});
  assert.equal(t.totalHolders, '450'); assert.equal(t.top10HoldingsPercent, '15'); assert.equal(t.devHoldingsPercent, '1.6');
});
test('goplus: missing token gives nothing', () => assert.equal(parseGoplus(undefined), null));
test('elysium explorer: count, top 10 without contracts and burn', () => {
  const list = [{TokenHolderAddress: '0xPool', TokenHolderQuantity: '500'}, {TokenHolderAddress: '0xa', TokenHolderQuantity: '30'}, {TokenHolderAddress: '0x000000000000000000000000000000000000dead', TokenHolderQuantity: '100'}, {TokenHolderAddress: '0xb', TokenHolderQuantity: '20'}];
  const t = parseExplorerHolders('832', list, '1000', new Set(['0xpool']));
  assert.equal(t.totalHolders, '832'); assert.equal(t.top10HoldingsPercent, '5');
});
test('elysium explorer: error answers give nothing', () => assert.equal(parseExplorerHolders('Error! Missing', null, 'x', new Set()), null));
test('holder rows: percent from supply, empty entries dropped', () => {
  const rows = holderRows([['0xa', 25], ['0xb', 0], ['', 5]], 100);
  assert.equal(rows.length, 1); assert.equal(rows[0].holdPercent, '25');
});
