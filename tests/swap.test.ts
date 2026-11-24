import test from "node:test";
import assert from "node:assert/strict";
import { SwapServiceError, validateSwapQuote, validateSwapRequest } from "../src/services/swap.js";
import { approvalStep } from "../web/src/lib/swap.ts";

const tokenA = "0x1111111111111111111111111111111111111111";
const tokenB = "0x2222222222222222222222222222222222222222";
const wallet = "0x3333333333333333333333333333333333333333";
const request = { sellToken: tokenA, buyToken: tokenB, sellAmount: "1000", taker: wallet, slippageBps: 100 };

test("validates Robinhood swap inputs and rejects malformed amount, address, and slippage", () => {
  assert.deepEqual(validateSwapRequest(request), request);
  assert.throws(() => validateSwapRequest({ ...request, sellAmount: "1.2" }), SwapServiceError);
  assert.throws(() => validateSwapRequest({ ...request, taker: "0xnope" }), SwapServiceError);
  assert.throws(() => validateSwapRequest({ ...request, slippageBps: 501 }), SwapServiceError);
});

test("validates quote identity and complete transaction before exposing calldata", () => {
  const quote = validateSwapQuote({
    sellToken: tokenA, buyToken: tokenB, sellAmount: "1000", buyAmount: "250", minBuyAmount: "240",
    liquidityAvailable: true, allowanceTarget: tokenB, issues: { allowance: { spender: tokenB, actual: "0" } },
    totalNetworkFee: "500", transaction: { to: tokenB, data: "0x1234", value: "0", gas: "50000" },
  }, request, 123);
  assert.equal(quote.chainId, 4663);
  assert.equal(quote.transaction.data, "0x1234");
  assert.equal(quote.quotedAt, 123);
  assert.equal(quote.slippageBps, request.slippageBps);
  assert.equal(quote.route, null);
  assert.throws(() => validateSwapQuote({
    sellToken: tokenB, buyToken: tokenA, sellAmount: "1000", buyAmount: "250", minBuyAmount: "240",
    liquidityAvailable: true, transaction: { to: tokenB, data: "0x1234", value: "0" },
  }, request), /incomplete or mismatched/);
});

test("returns route evidence only for a complete path matching the requested token pair", () => {
  const quote = validateSwapQuote({
    sellToken: tokenA, buyToken: tokenB, sellAmount: "1000", buyAmount: "250", minBuyAmount: "240",
    liquidityAvailable: true,
    route: { fills: [
      { from: tokenA, to: tokenB, source: "Uniswap_V3", proportionBps: "10000" },
    ] },
    transaction: { to: tokenB, data: "0x1234", value: "0" },
  }, request);
  assert.deepEqual(quote.route, { hops: 1, split: false });

  const incomplete = validateSwapQuote({
    sellToken: tokenA, buyToken: tokenB, sellAmount: "1000", buyAmount: "250", minBuyAmount: "240",
    liquidityAvailable: true,
    route: { fills: [{ from: tokenA, to: tokenB, source: "Uniswap_V3", proportionBps: null }] },
    transaction: { to: tokenB, data: "0x1234", value: "0" },
  }, request);
  assert.equal(incomplete.route, null);
});

test("rejects routes with no liquidity or a minimum output above quoted output", () => {
  const base = { sellToken: tokenA, buyToken: tokenB, sellAmount: "1000", buyAmount: "250", minBuyAmount: "240", transaction: { to: tokenB, data: "0x1234", value: "0" } };
  assert.throws(() => validateSwapQuote({ ...base, liquidityAvailable: false }, request), /did not confirm executable liquidity/);
  assert.throws(() => validateSwapQuote({ ...base, minBuyAmount: "251" }, request), /incomplete or mismatched/);
  assert.throws(() => validateSwapQuote({ ...base, chainId: 1, liquidityAvailable: true }, request), /different chain/);
});

test("requires token approval only for insufficient ERC-20 allowance", () => {
  assert.equal(approvalStep(true, null, 100n), "none");
  assert.equal(approvalStep(false, 100n, 100n), "none");
  assert.equal(approvalStep(false, 0n, 100n), "approve");
  assert.equal(approvalStep(false, 99n, 100n), "reset");
  assert.equal(approvalStep(false, null, 100n), "unavailable");
});
