import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePonsLaunch, ponsPoolSnapshot, parsePonsCandles } from "../src/services/pons-market.js";
import { poolPriceEvidence } from "../src/agent/pool-analysis.js";
import type { RobinhoodPool } from "../src/services/gecko.js";
const pool = { address: "0x1111111111111111111111111111111111111111", baseToken: { address: "0x2222222222222222222222222222222222222222" }, liquidityUsd: 9000, volume24hUsd: 4000 } as RobinhoodPool;
const launch = { address: pool.baseToken.address, curve: pool.address, symbol: "TEST", quote: { symbol:"ETH" }, priceUsd: .001, priceQuote: .000001, quoteUsd:1000, marketCapUsd: 10000, stage:"curve", raisedUsd:500, volumeUsd:4000, lastTradeAt:1793436092 };
test("independent provider must match both token and exact pool", () => {
  assert.equal(validatePonsLaunch(launch,pool),launch);
  assert.throws(()=>validatePonsLaunch({...launch,curve:"0xwrong"},pool));
  assert.throws(()=>validatePonsLaunch({...launch,address:"0xwrong"},pool));
  assert.throws(()=>validatePonsLaunch({...launch,stage:"graduated",pool:"0xother"},pool));
});
test("current curve quote reserve and all-time volume never masquerade as AMM liquidity or 24h volume", () => {
  const result = ponsPoolSnapshot(launch,pool);
  assert.equal(result.priceUsd,.001);
  assert.equal(result.liquidityUsd,null);
  assert.equal(result.volume24hUsd,null);
  assert.equal(result.quoteReserveUsd,500);
  assert.equal(result.priceChange24hPct,null);
  assert.equal(result.marketSource,"pons");
  assert.ok(Date.now()-Date.parse(result.dataUpdatedAt!)<1000);
});
test("native quote candles keep original units and reject invalid observations", () => {
  const result = parsePonsCandles([{time:1793436000,open:2e-9,high:3e-9,low:1e-9,close:2.5e-9,volumeQuote:.2},{time:1793436000,open:2,high:1,low:1,close:2,volumeQuote:1}],"15m","ETH");
  assert.equal(result.currency,"ETH");
  assert.equal(result.candles.length,1);
  assert.equal(result.candles[0].close,2.5e-9);
  assert.equal(result.candles[0].volume,.2);
});
test("quiet but synchronized market is distinguishable from an old cache", () => {
  const evidence=poolPriceEvidence([{time:new Date(1793435400*1000).toISOString(),open:1,high:2,low:1,close:2,volume:1},{time:new Date(1793436300*1000).toISOString(),open:2,high:3,low:2,close:3,volume:1}],"ETH",{updatedAt:new Date().toISOString(),lastTradeAt:new Date(1793436350*1000).toISOString(),intervalSeconds:900});
  assert.equal(evidence.available,true);
  if(evidence.available){assert.ok(evidence.currentThrough);assert.equal(evidence.currency,"ETH");}
});
