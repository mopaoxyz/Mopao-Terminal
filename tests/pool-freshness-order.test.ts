import { test } from "node:test";
import assert from "node:assert/strict";
import { comparePoolObservations } from "../web/src/lib/pool-order.js";
test("a fresh pool cannot be hidden by stale high-volume observations for the same token", () => {
  const now=Date.now();
  const stale={dataUpdatedAt:new Date(now-86400000).toISOString(),volume24hUsd:10000000};
  const fresh={dataUpdatedAt:new Date(now-10000).toISOString(),volume24hUsd:null};
  assert.equal([stale,fresh].sort((a,b)=>comparePoolObservations(a,b,now))[0],fresh);
  assert.ok(comparePoolObservations({...fresh,volume24hUsd:1000},{...fresh,volume24hUsd:500},now)<0);
});
