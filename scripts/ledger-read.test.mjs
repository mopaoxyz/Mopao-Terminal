import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedFlow} from './trade-ledger.mjs';

const fast = {attempts: 4, timeout: 20, wait: 1};

test('a read that hangs or errors is retried instead of losing the trade', async () => {
  const steps = [() => new Promise(() => {}), async () => { throw Error('429'); }, async () => null, async () => ({ok: true})];
  assert.deepEqual(await confirmedFlow(() => steps.shift()(), fast), {ok: true});
});

test('a transaction that failed on-chain is not retried', async () => {
  let calls = 0;
  await assert.rejects(confirmedFlow(async () => { calls++; throw Error('Transaction failed on-chain'); }, fast), /failed on-chain/);
  assert.equal(calls, 1);
});
