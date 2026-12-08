import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecordGuard} from './trade-ledger.mjs';

test('record guard bounds one client and frees slots', () => {
 let at = 0;
 const guard = createRecordGuard({perMinute: 3, perClient: 2, overall: 3, now: () => at});
 const first = guard('a');
 assert.ok(first && guard('a'));
 assert.equal(guard('a'), null); // already two running
 assert.ok(guard('b'));
 assert.equal(guard('c'), null); // overall limit
 first();
 assert.ok(guard('a'));
 assert.equal(guard('a'), null); // third in this minute was used
 at = 60000;
});
