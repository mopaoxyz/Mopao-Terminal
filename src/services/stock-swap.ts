import { decodeAbiParameters, parseAbiParameters, type Hex } from "viem";
import { validateSwapRequest, type SwapQuote, type SwapQuoteRequest } from "./swap.js";
import { config } from "../config.js";
export const STOCK_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";
export const STOCK_NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
export const STOCK_USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
export const STOCK_FEE_BPS = 50;
export const STOCK_FEE_RECEIVER = config.mopaoFeeReceiver;
const STOCKS = new Set(["0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", "0xaf3d76f1834a1d425780943c99ea8a608f8a93f9", "0xe93237c50d904957cf27e7b1133b510c669c2e74", "0x12f190a9f9d7d37a250758b26824b97ce941bf54", "0x322f0929c4625ed5bad873c95208d54e1c003b2d", "0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3", "0xc0d6457c16cc70d6790dd43521c899c87ce02f35", "0x86923f96303d656e4aa86d9d42d1e57ad2023fdc", "0xe0444ef8bf4ed74f74fd73686e2ddf4c1c5591e8", "0x6330d8c3178a418788df01a47479c0ce7ccf450b"]);
export const STOCK_SWAP_PARAMS = parseAbiParameters("(address callTarget,address approveTarget,bytes targetData,(address srcToken,address dstToken,address[] srcReceivers,uint256[] srcAmounts,address[] feeReceivers,uint256[] feeAmounts,address dstReceiver,uint256 amount,uint256 minReturnAmount,uint256 flags,bytes permit) desc,bytes clientData)");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export function validateStockPair(value: unknown) {
  const request = validateSwapRequest(value);
  const a = request.sellToken.toLowerCase(); const b = request.buyToken.toLowerCase();
  const payment = (token: string) => token === STOCK_NATIVE || token === STOCK_USDG;
  if (!(STOCKS.has(a) && payment(b) || STOCKS.has(b) && payment(a))) throw new Error("Choose a verified Stock Token and USDG or ETH.");
  if (/^0x0{40}$/i.test(request.taker)) throw new Error("A connected wallet is required.");
  return request;
}
export function validateStockCalldata(data: string, value: string, request: SwapQuoteRequest, minimum: bigint, withFee = false) {
  if (!/^0xe21fd0e9[0-9a-f]+$/i.test(data)) throw new Error("Unsupported KyberSwap transaction format.");
  const [execution] = decodeAbiParameters(STOCK_SWAP_PARAMS, `0x${data.slice(10)}` as Hex);
  const desc = execution.desc;
  if (!same(desc.srcToken, request.sellToken) || !same(desc.dstToken, request.buyToken) || !same(desc.dstReceiver, request.taker) || desc.amount !== BigInt(request.sellAmount)) throw new Error("Swap transaction does not match the reviewed tokens, amount or wallet.");
  if (desc.minReturnAmount < minimum || desc.minReturnAmount <= 0n || desc.permit !== "0x") throw new Error("Swap transaction has unexpected minimum output, fees or permit.");
  if (withFee) {
    const outputFee = STOCKS.has(request.sellToken.toLowerCase());
    // Accept only the reviewed percentage-fee encoding returned by this router.
    if (desc.feeReceivers.length !== 1 || !same(desc.feeReceivers[0], STOCK_FEE_RECEIVER) || desc.feeAmounts.length !== 1 || desc.feeAmounts[0] !== BigInt(STOCK_FEE_BPS) || desc.flags !== (outputFee ? 704n : 640n)) throw new Error("Unexpected Stock fee recipient, rate or encoding.");
  } else if (desc.feeAmounts.some(n => n !== 0n)) throw new Error("Unexpected swap fee.");
  const expected = request.sellToken.toLowerCase() === STOCK_NATIVE ? BigInt(request.sellAmount) : 0n;
  if (!/^\d+$/.test(value) || BigInt(value) !== expected) throw new Error("Unexpected swap native value.");
  return desc.minReturnAmount.toString();
}
async function kyber(path: string, body?: unknown) {
  const r = await fetch(`https://aggregator-api.kyberswap.com/robinhood/api/v1/${path}`, { method: body ? "POST" : "GET", headers: { "x-client-id": "mopaoprotocol-preview", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000) });
  const d = await r.json() as any;
  if (!r.ok || d.code !== 0 || !d.data) throw new Error(r.status === 429 ? "Stock quote provider is busy. Please retry shortly." : "Could not prepare a Stock swap for this pair and amount.");
  return d.data;
}
export async function getStockSwapQuote(value: unknown, supplied?: {route:any;built:any}): Promise<SwapQuote> {
  if (!STOCK_FEE_RECEIVER) throw new Error("Mopao trading fee receiver is not configured.");
  const request = validateStockPair(value);
  const started = Date.now();
  const query = new URLSearchParams({ tokenIn: request.sellToken, tokenOut: request.buyToken, amountIn: request.sellAmount, origin: request.taker, feeAmount: String(STOCK_FEE_BPS), isInBps: "true", chargeFeeBy: STOCKS.has(request.sellToken.toLowerCase()) ? "currency_out" : "currency_in", feeReceiver: STOCK_FEE_RECEIVER });
  const route = supplied?.route ?? await kyber(`routes?${query}`);
  const summary = route.routeSummary;
  if (!same(route.routerAddress, STOCK_ROUTER) || !same(summary.tokenIn, request.sellToken) || !same(summary.tokenOut, request.buyToken) || summary.amountIn !== request.sellAmount || !/^\d+$/.test(summary.amountOut) || BigInt(summary.amountOut) <= 0n) throw new Error("Invalid Stock quote response.");
  const fee = summary.extraFee;
  const chargeSide = STOCKS.has(request.sellToken.toLowerCase()) ? "output" : "input";
  if (!fee || String(fee.feeAmount) !== String(STOCK_FEE_BPS) || fee.isInBps !== true || !same(fee.feeReceiver, STOCK_FEE_RECEIVER) || fee.chargeFeeBy !== (chargeSide === "output" ? "currency_out" : "currency_in")) throw new Error("Stock quote fee does not match MOPAO settings.");
  const built = supplied?.built ?? await kyber("route/build", { routeSummary: summary, sender: request.taker, recipient: request.taker, slippageTolerance: request.slippageBps, deadline: Math.floor(Date.now()/1000)+120, source: "mopaoprotocol-preview" });
  if (!same(built.routerAddress, STOCK_ROUTER) || built.amountIn !== request.sellAmount || !/^\d+$/.test(built.amountOut) || BigInt(built.amountOut) <= 0n) throw new Error("Invalid Stock transaction response.");
  const minimum = BigInt(built.amountOut) * BigInt(10000-request.slippageBps) / 10000n;
  const nativeValue = String(built.transactionValue ?? (request.sellToken.toLowerCase() === STOCK_NATIVE ? request.sellAmount : "0"));
  const minBuyAmount = validateStockCalldata(built.data, nativeValue, request, minimum, true);
  if (Date.now()-started > 10000) throw new Error("Quote expired while preparing. Please retry.");
  const native = request.sellToken.toLowerCase() === STOCK_NATIVE;
  return { platformFee: { bps: STOCK_FEE_BPS, recipient: STOCK_FEE_RECEIVER, token: chargeSide === "input" ? request.sellToken : request.buyToken, chargeSide }, chainId: 4663, sellToken: request.sellToken, buyToken: request.buyToken, sellAmount: request.sellAmount, buyAmount: built.amountOut, minBuyAmount,
    allowanceTarget: native ? null : STOCK_ROUTER, allowanceSpender: native ? null : STOCK_ROUTER, allowanceActual: null, liquidityAvailable: true, simulationIncomplete: true, estimatedPriceImpact: null, totalNetworkFeeWei: null, slippageBps: request.slippageBps,
    route: { hops: Math.max(1,...summary.route.map((path: unknown[])=>path.length)), split: summary.route.length>1 }, transaction: { to: STOCK_ROUTER, data: built.data, value: nativeValue, gas: /^\d+$/.test(String(built.gas)) ? String(built.gas) : null }, quotedAt: started };
}
