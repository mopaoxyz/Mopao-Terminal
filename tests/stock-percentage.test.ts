import { test } from "node:test";
import assert from "node:assert/strict";
import { percentageSpend } from "../web/src/lib/swap.js";
test("balance percentages use integer precision and reserve native gas", () => {
  assert.equal(percentageSpend(10000001n,25),2500000n);
  assert.equal(percentageSpend(100n,50),50n);
  assert.equal(percentageSpend(100n,75),75n);
  assert.equal(percentageSpend(100n,100),100n);
  assert.equal(percentageSpend(100n,100,7n),93n);
  assert.equal(percentageSpend(3n,100,7n),0n);
  assert.equal(percentageSpend(100n,25,90n),10n);
});
