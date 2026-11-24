export type SlippageMode = "auto" | "manual";

export interface RouteEvidence {
  /** Longest valid token path between the requested sell and buy assets. */
  hops: number;
  /** True when the quote splits across parallel route legs or sources. */
  split: boolean;
}

export const MANUAL_SLIPPAGE_DEFAULT_BPS = 100;
export const AUTO_DISCOVERY_SLIPPAGE_BPS = 100;
export const AUTO_SLIPPAGE_MIN_BPS = 50;
export const AUTO_SLIPPAGE_MAX_BPS = 300;

/**
 * Route-policy tolerance, not a volatility or price-impact prediction.
 * Start at 0.50%, add 0.25% per extra hop and split route, capped at 3.00%.
 */
export function autoSlippageBps(route: RouteEvidence | null | undefined): number | null {
  if (!route || !Number.isInteger(route.hops) || route.hops < 1 || typeof route.split !== "boolean") return null;
  const candidate = AUTO_SLIPPAGE_MIN_BPS + Math.max(0, route.hops - 1) * 25 + (route.split ? 25 : 0);
  return Math.min(AUTO_SLIPPAGE_MAX_BPS, Math.max(AUTO_SLIPPAGE_MIN_BPS, candidate));
}

export function selectedSlippageBps(mode: SlippageMode, manualBps: number, autoBps: number | null): number | null {
  if (mode === "manual") return Number.isInteger(manualBps) && manualBps >= 10 && manualBps <= 500 ? manualBps : null;
  return autoBps !== null && autoBps >= AUTO_SLIPPAGE_MIN_BPS && autoBps <= AUTO_SLIPPAGE_MAX_BPS ? autoBps : null;
}

export function swapQuoteQueryKey(args: {
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  taker: string | undefined;
  slippageBps: number;
}) {
  return ["robinhood-swap-quote", args.sellToken.toLowerCase(), args.buyToken.toLowerCase(), args.sellAmount, args.taker?.toLowerCase(), args.slippageBps] as const;
}

export function swapQuoteSearchParams(args: {
  sellToken: string;
  buyToken: string;
  sellAmount: string;
  taker: string;
  slippageBps: number;
}): URLSearchParams {
  return new URLSearchParams({
    sellToken: args.sellToken,
    buyToken: args.buyToken,
    sellAmount: args.sellAmount,
    taker: args.taker,
    slippageBps: String(args.slippageBps),
  });
}
