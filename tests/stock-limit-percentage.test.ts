import {test} from 'node:test';
import assert from 'node:assert/strict';
import {limitQuantityFromBalance} from '../web/src/lib/swap.js';
test('limit percentages respect price, token decimals and open order commitments',()=>{
 assert.equal(limitQuantityFromBalance(10000000n,50,'buy',200000000n),25000000000000000n);
 assert.equal(limitQuantityFromBalance(10000000n,100,'buy',200000000n,2000000n),40000000000000000n);
 assert.equal(limitQuantityFromBalance(3n*10n**18n,25,'sell',0n),750000000000000000n);
 assert.equal(limitQuantityFromBalance(1n,100,'buy',0n),0n);
 assert.equal(limitQuantityFromBalance(1n,100,'sell',0n,2n),0n);
 const q=limitQuantityFromBalance(1234567n,100,'buy',333333333n);
 assert.ok(q*333333333n/10n**18n<=1234567n);
});
