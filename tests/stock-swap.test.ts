import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters } from "viem";
import { STOCK_SWAP_PARAMS, validateStockCalldata, validateStockPair } from "../src/services/stock-swap.js";
const wallet = "0x72528473B6a857B08950f4eA128E48ED1490DD0E";
const request = { sellToken: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", buyToken: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", sellAmount: "10000000", taker: wallet, slippageBps: 50 };
function calldata(changes: Record<string, unknown> = {}) {
  const encoded = encodeAbiParameters(STOCK_SWAP_PARAMS, [{ callTarget: wallet, approveTarget: wallet, targetData: "0x", desc: {
    srcToken: request.sellToken as `0x${string}`, dstToken: request.buyToken as `0x${string}`, srcReceivers: [wallet], srcAmounts: [10000000n], feeReceivers: [], feeAmounts: [], dstReceiver: wallet, amount: 10000000n, minReturnAmount: 995n, flags: 0n, permit: "0x", ...changes,
  }, clientData: "0x" }]);
  return `0xe21fd0e9${encoded.slice(2)}`;
}
test("Stock route only accepts verified stocks against USDG or ETH", () => {
  assert.equal(validateStockPair(request).sellAmount, "10000000");
  for (const address of ["0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3","0xc0d6457c16cc70d6790dd43521c899c87ce02f35","0x86923f96303d656e4aa86d9d42d1e57ad2023fdc","0xe0444ef8bf4ed74f74fd73686e2ddf4c1c5591e8","0x6330d8c3178a418788df01a47479c0ce7ccf450b"]) {
    assert.equal(validateStockPair({...request,buyToken:address}).buyToken.toLowerCase(),address);
    assert.equal(validateStockPair({...request,sellToken:address,buyToken:request.sellToken}).sellToken.toLowerCase(),address);
  }
  assert.throws(() => validateStockPair({ ...request, buyToken: wallet }));
  assert.throws(() => validateStockPair({ ...request, sellToken: "0xaf3d76f1834a1d425780943c99ea8a608f8a93f9" }));
});
test("calldata must retain the reviewed recipient, tokens, amount, minimum and native value", () => {
  assert.equal(validateStockCalldata(calldata(), "0", request, 995n), "995");
  for (const change of [{ dstReceiver: request.buyToken }, { amount: 10000001n }, { dstToken: wallet }, { minReturnAmount: 1n }, { feeAmounts: [1n] }, { permit: "0x1234" }]) assert.throws(() => validateStockCalldata(calldata(change), "0", request, 995n));
  assert.throws(() => validateStockCalldata(calldata(), "1", request, 995n));
  assert.throws(() => validateStockCalldata("0x12345678", "0", request, 995n));
});

test("Stock fee encoding rejects a changed recipient, rate or charge side", () => {
 const fee = {feeReceivers:[wallet],feeAmounts:[50n],flags:640n};
 assert.equal(validateStockCalldata(calldata(fee),"0",request,995n,true),"995");
 for(const change of [{feeReceivers:[request.buyToken]},{feeAmounts:[51n]},{flags:704n},{feeAmounts:[]}]) assert.throws(()=>validateStockCalldata(calldata({...fee,...change}),"0",request,995n,true));
});
