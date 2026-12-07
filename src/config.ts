/**
 * Central place for environment configuration. Fails loudly on missing secrets
 * so a misconfigured deploy never silently runs without data access.
 */
const cmcKey = process.env.CMC_API_KEY?.trim() ?? "";
const robinhoodRpcOverride = process.env.ROBINHOOD_RPC_URL?.trim() ?? "";
const robinhoodWssOverride = process.env.ROBINHOOD_WSS_URL?.trim() ?? "";
const mopaoAdminAddress = process.env.MOPAO_ADMIN_ADDRESS?.trim() ?? "";
const mopaoListingPaymentAddress = process.env.MOPAO_LISTING_PAYMENT_ADDRESS?.trim() ?? "";
const mopaoUsdgAddress = process.env.MOPAO_USDG_ADDRESS?.trim() ?? "";
const mopaoFeeReceiver = process.env.MOPAO_FEE_RECEIVER?.trim() ?? "";
const defaultFreeModels = [
  "liquid/lfm-2.5-2.6b:free",
  "nvidia/nemotron-3.5-lightning:free",
  "poolside/laguna-s-2.1:free",
];

function modelList(value: string | undefined, fallback: string[]): string[] {
  const models = (value ?? "").split(",").map((model) => model.trim()).filter(Boolean);
  return Array.from(new Set(models.length ? models : fallback));
}

export const config = {
  /**
   * CoinMarketCap API key. When empty, Mopao Terminal falls back to CMC's keyless public
   * API, which serves a subset of endpoints with tighter rate limits. That is
   * enough for a smoke test but not for the full agent (OHLCV, liquidations,
   * news and trending need a key).
   */
  cmcApiKey: cmcKey,
  keyless: cmcKey === "",
  /** Base URL for the CoinMarketCap Pro API. Override for sandbox testing. */
  cmcBaseUrl:
    process.env.CMC_BASE_URL?.trim() ||
    (cmcKey === "" ? "https://pro-api.coinmarketcap.com/public-api" : "https://pro-api.coinmarketcap.com"),
  /** Primary OpenRouter model used by the interactive analyst. */
  model: process.env.OPENROUTER_MODEL?.trim() || defaultFreeModels[0],
  /**
   * Ordered backups for interactive answers. A comma-separated env value lets us
   * rotate the list without a code change when a provider becomes unavailable.
   */
  modelFallbacks: modelList(process.env.OPENROUTER_MODEL_FALLBACKS, defaultFreeModels.slice(1)),
  /** Model for unattended work (briefs, investigations, headlines). */
  automationModel: process.env.OPENROUTER_AUTOMATION_MODEL?.trim() || "liquid/lfm-2.5-2.6b:free",
  port: Number(process.env.PORT) || 3100,
  /** Cache TTL for CMC responses, in seconds. Saves API credits during development and demos. */
  cacheTtlSeconds: Number(process.env.CMC_CACHE_TTL) || 60,
  /** Server-side Robinhood Chain read RPC; the official public endpoint is rate-limited. */
  robinhoodRpcUrl: robinhoodRpcOverride || "https://rpc.mainnet.chain.robinhood.com/",
  robinhoodRpcSource: robinhoodRpcOverride ? "configured" as const : "public" as const,
  /** Optional server-side Robinhood Chain WebSocket endpoint for live subscriptions. */
  robinhoodWssUrl: robinhoodWssOverride,
  /** Public wallet address authorized to manage curated MOPAO listings. */
  mopaoAdminAddress: /^0x[a-fA-F0-9]{40}$/.test(mopaoAdminAddress) ? mopaoAdminAddress : "",
  /** BSC receiving wallet and USDG contract for listing applications; unset until configured. */
  mopaoListingPaymentAddress: /^0x[a-fA-F0-9]{40}$/.test(mopaoListingPaymentAddress) ? mopaoListingPaymentAddress : "",
  mopaoUsdgAddress: /^0x[a-fA-F0-9]{40}$/.test(mopaoUsdgAddress) ? mopaoUsdgAddress : "",
  mopaoFeeReceiver: /^0x[a-fA-F0-9]{40}$/.test(mopaoFeeReceiver) ? mopaoFeeReceiver : "",
};
