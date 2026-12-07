/** Server-side 0x AllowanceHolder quote adapter for Robinhood Chain only. */
const ZEROX_API = "https://api.0x.org/swap/allowance-holder/quote";
const CHAIN_ID = 4663;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const UINT = /^(0|[1-9]\d*)$/;

export interface SwapQuoteRequest {
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  taker: string;
  slippageBps: number;
}

export interface SwapQuote {
  chainId: 4663;
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  buyAmount: string;
  minBuyAmount: string;
  allowanceTarget: string | null;
  allowanceSpender: string | null;
  allowanceActual: string | null;
  liquidityAvailable: true;
  simulationIncomplete: boolean;
  estimatedPriceImpact: number | null;
  totalNetworkFeeWei: string | null;
  slippageBps: number;
  route: SwapRouteEvidence | null;
  transaction: { to: string; data: string; value: string; gas: string | null };
  platformFee?: { bps: number; recipient: string; token: string; chargeSide: "input" | "output" };
  quotedAt: number;
}

export interface SwapRouteEvidence { hops: number; split: boolean }

export class SwapServiceError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

export function validateSwapRequest(value: unknown): SwapQuoteRequest {
  if (!value || typeof value !== "object") throw new SwapServiceError("Invalid quote request.", 400, "invalid_request");
  const input = value as Record<string, unknown>;
  const sellToken = typeof input.sellToken === "string" ? input.sellToken : "";
  const buyToken = typeof input.buyToken === "string" ? input.buyToken : "";
  const sellAmount = typeof input.sellAmount === "string" ? input.sellAmount : "";
  const taker = typeof input.taker === "string" ? input.taker : "";
  const slippageBps = Number(input.slippageBps);
  if (![sellToken, buyToken, taker].every((address) => ADDRESS.test(address)) || sellToken.toLowerCase() === buyToken.toLowerCase()) {
    throw new SwapServiceError("Token and wallet addresses must be valid EVM addresses and tokens must differ.", 400, "invalid_address");
  }
  if (!UINT.test(sellAmount) || sellAmount === "0") throw new SwapServiceError("Enter a positive token amount.", 400, "invalid_amount");
  if (!Number.isInteger(slippageBps) || slippageBps < 10 || slippageBps > 500) {
    throw new SwapServiceError("Slippage must be between 0.10% and 5.00%.", 400, "invalid_slippage");
  }
  return { sellToken, buyToken, sellAmount, taker, slippageBps };
}

function obj(value: unknown): Record<string, unknown> { return value && typeof value === "object" ? value as Record<string, unknown> : {}; }
function optionalUint(value: unknown): string | null { return typeof value === "string" && UINT.test(value) ? value : typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : null; }

/** Extract route complexity only when 0x returns a complete path for this exact pair. */
function routeEvidence(value: unknown, sellToken: string, buyToken: string): SwapRouteEvidence | null {
  const rawFills = obj(value).fills;
  if (!Array.isArray(rawFills) || rawFills.length === 0) return null;
  const fills: Array<{ from: string; to: string }> = [];
  for (const raw of rawFills) {
    const fill = obj(raw);
    const from = typeof fill.from === "string" ? fill.from.toLowerCase() : "";
    const to = typeof fill.to === "string" ? fill.to.toLowerCase() : "";
    const source = typeof fill.source === "string" ? fill.source.trim() : "";
    const proportion = optionalUint(fill.proportionBps);
    if (!ADDRESS.test(from) || !ADDRESS.test(to) || from === to || !source || !proportion || BigInt(proportion) === 0n || BigInt(proportion) > 10_000n) return null;
    fills.push({ from, to });
  }

  const start = sellToken.toLowerCase();
  const target = buyToken.toLowerCase();
  const graph = new Map<string, Set<string>>();
  const outgoingCounts = new Map<string, number>();
  const uniqueEdges = new Set<string>();
  for (const fill of fills) {
    const next = graph.get(fill.from) ?? new Set<string>();
    next.add(fill.to);
    graph.set(fill.from, next);
    outgoingCounts.set(fill.from, (outgoingCounts.get(fill.from) ?? 0) + 1);
    uniqueEdges.add(`${fill.from}:${fill.to}`);
  }

  let longestPath = 0;
  function walk(address: string, seen: Set<string>, depth: number) {
    if (address === target) { longestPath = Math.max(longestPath, depth); return; }
    if (depth >= 12) return;
    for (const next of graph.get(address) ?? []) {
      if (seen.has(next)) continue;
      const nextSeen = new Set(seen);
      nextSeen.add(next);
      walk(next, nextSeen, depth + 1);
    }
  }
  walk(start, new Set([start]), 0);
  if (longestPath < 1) return null;
  const split = fills.length > uniqueEdges.size || [...outgoingCounts.values()].some((count) => count > 1);
  return { hops: longestPath, split };
}

/** Reject provider responses that do not match this exact chain, pair, amount, and taker. */
export function validateSwapQuote(value: unknown, request: SwapQuoteRequest, quotedAt = Date.now()): SwapQuote {
  const body = obj(value);
  if (body.chainId !== undefined && Number(body.chainId) !== CHAIN_ID) {
    throw new SwapServiceError("The swap provider returned a quote for a different chain.", 502, "wrong_provider_chain");
  }
  const sellToken = typeof body.sellToken === "string" ? body.sellToken : "";
  const buyToken = typeof body.buyToken === "string" ? body.buyToken : "";
  const sellAmount = optionalUint(body.sellAmount);
  const buyAmount = optionalUint(body.buyAmount);
  const minBuyAmount = optionalUint(body.minBuyAmount);
  const tx = obj(body.transaction);
  const to = typeof tx.to === "string" ? tx.to : "";
  const data = typeof tx.data === "string" ? tx.data : "";
  if (sellToken.toLowerCase() !== request.sellToken.toLowerCase()
    || buyToken.toLowerCase() !== request.buyToken.toLowerCase()
    || sellAmount !== request.sellAmount || !buyAmount || !minBuyAmount || BigInt(buyAmount) === 0n || BigInt(minBuyAmount) === 0n || BigInt(minBuyAmount) > BigInt(buyAmount)
    || !ADDRESS.test(to) || !/^0x(?:[a-fA-F0-9]{2})+$/.test(data)) {
    throw new SwapServiceError("The swap provider returned an incomplete or mismatched quote. Request a new quote.", 502, "invalid_provider_quote");
  }
  if (body.liquidityAvailable !== true) throw new SwapServiceError("The provider did not confirm executable liquidity for this token pair.", 422, "no_liquidity");

  const issues = obj(body.issues);
  const allowance = obj(issues.allowance);
  const spender = typeof allowance.spender === "string" && ADDRESS.test(allowance.spender) ? allowance.spender : null;
  const allowanceTarget = typeof body.allowanceTarget === "string" && ADDRESS.test(body.allowanceTarget) ? body.allowanceTarget : null;
  const impact = typeof body.estimatedPriceImpact === "number" && Number.isFinite(body.estimatedPriceImpact) ? body.estimatedPriceImpact : null;
  const totalNetworkFeeWei = optionalUint(body.totalNetworkFee);
  const valueWei = optionalUint(tx.value) ?? "0";
  const gas = optionalUint(tx.gas);
  const actual = optionalUint(allowance.actual);

  return {
    chainId: CHAIN_ID,
    sellToken: request.sellToken,
    buyToken: request.buyToken,
    sellAmount,
    buyAmount,
    minBuyAmount,
    allowanceTarget,
    allowanceSpender: spender,
    allowanceActual: actual,
    liquidityAvailable: true,
    simulationIncomplete: issues.simulationIncomplete === true,
    estimatedPriceImpact: impact,
    totalNetworkFeeWei,
    slippageBps: request.slippageBps,
    route: routeEvidence(body.route, request.sellToken, request.buyToken),
    transaction: { to, data, value: valueWei, gas },
    quotedAt,
  };
}

export function swapIsConfigured(): boolean { return Boolean(process.env.ZEROX_API_KEY?.trim()); }

export async function getRobinhoodSwapQuote(value: unknown): Promise<SwapQuote> {
  const request = validateSwapRequest(value);
  const apiKey = process.env.ZEROX_API_KEY?.trim();
  if (!apiKey) throw new SwapServiceError("Swap quotes are unavailable until ZEROX_API_KEY is configured on the API server.", 503, "provider_not_configured");
  const params = new URLSearchParams({
    chainId: String(CHAIN_ID),
    sellToken: request.sellToken,
    buyToken: request.buyToken,
    sellAmount: request.sellAmount,
    taker: request.taker,
    slippageBps: String(request.slippageBps),
  });
  let response: Response;
  try {
    response = await fetch(`${ZEROX_API}?${params}`, {
      headers: { "0x-api-key": apiKey, "0x-version": "v2", accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new SwapServiceError("The swap quote provider could not be reached. Try again shortly.", 502, "provider_unavailable");
  }
  if (!response.ok) {
    const status = response.status === 429 ? 429 : response.status >= 500 ? 502 : 422;
    throw new SwapServiceError(response.status === 429
      ? "The swap quote provider is rate limiting requests. Wait a moment and retry."
      : response.status >= 500
        ? "The swap quote provider is temporarily unavailable."
        : "The provider could not quote this pair or amount. Check token support and balances.", status, "provider_quote_failed");
  }
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new SwapServiceError("The swap quote provider returned an invalid response.", 502, "invalid_provider_response"); }
  return validateSwapQuote(body, request);
}
