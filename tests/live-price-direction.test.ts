import { test } from "node:test";
import assert from "node:assert/strict";
import { quotePerBase } from "../src/services/robinhood-live.js";
test("live price follows quote per base rather than its inverse for either token order", () => {
  assert.equal(quotePerBase(2,true),2);
  assert.equal(quotePerBase(.5,false),2);
  const initialUsd=100;
  assert.equal(initialUsd*quotePerBase(4,true)/quotePerBase(2,true),200);
  assert.equal(initialUsd*quotePerBase(.25,false)/quotePerBase(.5,false),200);
  assert.throws(()=>quotePerBase(0,true));
});
