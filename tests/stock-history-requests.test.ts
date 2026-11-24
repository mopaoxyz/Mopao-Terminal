import { test } from "node:test";
import assert from "node:assert/strict";
import { stockHistoryOptions } from "../web/src/lib/stock-history.js";
test("history requests remain bounded when a large catalog is requested and cancelled jobs release capacity", async () => {
  const original=globalThis.fetch;
  let active=0, peak=0, calls=0;
  globalThis.fetch=async()=>{active++;calls++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,2));active--;return Response.json({candles:[]});};
  try {
    await Promise.all(Array.from({length:100},(_,i)=>stockHistoryOptions(`TEST${i}`).queryFn({signal:new AbortController().signal})));
    assert.equal(calls,100);assert.equal(peak,3);
    const cancelled=new AbortController();cancelled.abort();
    await assert.rejects(stockHistoryOptions("CANCELLED").queryFn({signal:cancelled.signal}));
    assert.equal(calls,100);
    await stockHistoryOptions("NEXT").queryFn({signal:new AbortController().signal});
    assert.equal(calls,101);
  } finally {globalThis.fetch=original;}
});
