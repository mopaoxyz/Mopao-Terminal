import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_SLIPPAGE_MAX_BPS,
  AUTO_SLIPPAGE_MIN_BPS,
  MANUAL_SLIPPAGE_DEFAULT_BPS,
  autoSlippageBps,
  selectedSlippageBps,
  swapQuoteQueryKey,
  swapQuoteSearchParams,
} from "../web/src/lib/slippage.ts";

const pair = {
  sellToken: "0x1111111111111111111111111111111111111111",
  buyToken: "0x2222222222222222222222222222222222222222",
  sellAmount: "1000000",
  taker: "0x3333333333333333333333333333333333333333",
};

test("Manual preserves the existing 1.00% default and all supported manual values", () => {
  assert.equal(MANUAL_SLIPPAGE_DEFAULT_BPS, 100);
  assert.equal(selectedSlippageBps("manual", MANUAL_SLIPPAGE_DEFAULT_BPS, null), 100);
  assert.equal(selectedSlippageBps("manual", 500, null), 500);
  assert.equal(selectedSlippageBps("manual", 501, null), null);
});

test("Auto requires valid quote route evidence and calculates from route complexity", () => {
  assert.equal(autoSlippageBps(null), null);
  assert.equal(selectedSlippageBps("auto", 100, null), null);
  assert.equal(autoSlippageBps({ hops: 1, split: false }), AUTO_SLIPPAGE_MIN_BPS);
  assert.equal(autoSlippageBps({ hops: 3, split: true }), 125);
  assert.equal(autoSlippageBps({ hops: 40, split: true }), AUTO_SLIPPAGE_MAX_BPS);
});

test("quote identity changes when selected slippage changes, forcing a new quote", () => {
  const manualKey = swapQuoteQueryKey({ ...pair, slippageBps: 100 });
  const autoKey = swapQuoteQueryKey({ ...pair, slippageBps: 75 });
  assert.notDeepEqual(manualKey, autoKey);
  assert.equal(manualKey.at(-1), 100);
  assert.equal(autoKey.at(-1), 75);
});

test("quote request carries slippage independently and does not alter integrator fee settings", () => {
  const integratorFee = { bps: 50, recipient: "0x72528473B6a857B08950f4eA128E48ED1490DD0E" };
  const before = { ...integratorFee };
  const request = swapQuoteSearchParams({ ...pair, slippageBps: 75 });
  assert.equal(request.get("slippageBps"), "75");
  assert.equal(request.has("swapFeeBps"), false);
  assert.equal(request.has("swapFeeRecipient"), false);
  assert.deepEqual(integratorFee, before);
});
