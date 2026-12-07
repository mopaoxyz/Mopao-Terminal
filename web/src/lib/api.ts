import { stockMarketQuote } from "./stock-provider";
import { createId } from "./ids";
import { swapQuoteSearchParams } from "./slippage";

/** Typed fetch helpers for the MOPAO JSON API. Shapes mirror src/services/market.ts on the server. */

export interface Quote {
  price: number | null;
  volume_24h: number | null;
  volume_change_24h?: number | null;
  percent_change_1h: number | null;
  percent_change_24h: number | null;
  percent_change_7d: number | null;
  percent_change_30d?: number | null;
  percent_change_60d?: number | null;
  percent_change_90d?: number | null;
  market_cap: number | null;
  market_cap_dominance?: number | null;
  fully_diluted_market_cap?: number | null;
  last_updated?: string;
}
export interface Coin {
  id: number;
  name: string;
  symbol: string;
  slug: string;
  cmc_rank?: number | null;
  circulating_supply?: number | null;
  max_supply?: number | null;
  date_added?: string;
  tags?: string[];
  platform?: { name?: string } | null;
  quote: Quote;
}
export interface CoinRow extends Coin {
  sparkline: number[];
}
export interface RobinhoodPool {
  id: string; address: string; name: string;
  baseToken: { address: string; name: string | null; symbol: string | null; imageUrl: string | null; isTokenizedStock: boolean };
  quoteToken: { address: string; name: string | null; symbol: string | null; imageUrl: string | null; isTokenizedStock: boolean };
  priceUsd: number | null; priceChange5mPct: number | null; priceChange15mPct: number | null; priceChange30mPct: number | null;
  priceChange1hPct: number | null; priceChange6hPct: number | null; volume24hUsd: number | null; priceChange24hPct: number | null;
  liquidityUsd: number | null; fdvUsd: number | null; marketCapUsd: number | null; createdAt: string | null; discoveredAt?: string;
  dataStatus?: "cached" | "mopao-snapshot" | "archived"; dataUpdatedAt?: string;
}
export interface RobinhoodTokenInfo {
  address: string; name: string | null; symbol: string | null; imageUrl: string | null;
  description: string | null; websites: string[]; discordUrl: string | null;
  telegramHandle: string | null; twitterHandle: string | null; metadataUpdatedAt: string | null;
}
export interface RobinhoodPoolPage { network: string; pools: RobinhoodPool[]; page: number; updatedAt: string }
export interface MopaoListing { name: string; symbol: string; tokenAddress: string; poolAddress: string; geckoTerminalUrl: string; website?: string | null; xUrl?: string | null; telegramUrl?: string | null; description?: string | null; applicationId?: string | null; listedAt: string; pool: RobinhoodPool }
export interface MopaoAdminStatus { configured: boolean; adminAddress: string | null }
export interface MopaoAdminRuntime { analystPaused: boolean; automationPaused: boolean }
export interface MopaoListingPaymentInfo { configured: boolean; chainId: 4663; network: string; amount: string; token: "USDG"; tokenAddress: string | null; paymentAddress: string | null }
export interface MopaoListingApplication {
  id: string; projectName: string; ticker: string; contractAddress: string; network: "robinhood"; geckoTerminalUrl: string;
  website: string; xUrl: string; telegramUrl: string; description: string;
  payment: { transactionHash: string; sender: string; recipient: string; tokenAddress: string; amount: string; amountBaseUnits: string; blockNumber: string; verifiedAt: string };
  status: "in_review" | "approved" | "rejected"; submittedAt: string; decidedAt?: string; rejectionReason?: string;
}
export interface RobinhoodPoolOhlcv { prices: number[]; change7dPct: number | null; updatedAt: string }
export interface RobinhoodPoolHistory {
  currency?: string;
  marketSource?: "pons";
  lastTradeAt?: string;
  range: PoolTimeframe;
  candles: Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }>;
  updatedAt: string;
}
export interface RobinhoodNativeBalance {
  address: string;
  chainId: 4663;
  token: "ETH";
  /** Integer base units, represented as a string to preserve full precision. */
  balanceWei: string;
  updatedAt: string;
  rpcSource: "configured" | "public";
  stale?: boolean;
}
export interface RobinhoodWalletToken {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  balance: string;
  priceUsd: number | null;
  valueUsd: number | null;
  iconUrl: string | null;
  kind?: "token" | "stock";
  marketUrl?: string;
}
export interface RobinhoodWalletTokenBalances {
  address: string;
  chainId: 4663;
  tokens: RobinhoodWalletToken[];
  updatedAt: string;
  source: "Robinhood Chain Explorer" | "MOPAO Market · Robinhood RPC";
  partial?: boolean;
  checkedTokens?: number;
  stale?: boolean;
}
export interface RobinhoodSwapStatus { configured: boolean; chainId: 4663 }
export interface RobinhoodSwapQuote {
  chainId: 4663;
  sellToken: string; buyToken: string; sellAmount: string; buyAmount: string; minBuyAmount: string;
  allowanceTarget: string | null; allowanceSpender: string | null; allowanceActual: string | null;
  liquidityAvailable: true; simulationIncomplete: boolean; estimatedPriceImpact: number | null;
  totalNetworkFeeWei: string | null;
  slippageBps: number; route: { hops: number; split: boolean } | null;
  transaction: { to: string; data: string; value: string; gas: string | null };
  platformFee?: { bps: number; recipient: string; token: string; chargeSide: "input" | "output" };
  quotedAt: number;
}
export interface AdminMetrics {
  today: { uniqueVisitors: number; swaps: number; traders: number; pairs: Record<string, number> };
  last7: Array<{ date: string; uniqueVisitors: number; swaps: number; traders: number }>;
  transactions: Array<{ hash: string; date: string; at: string; pair: string }>;
  privacy: string;
}
export interface AnalystHealthModel { model: string; successes: number; failures: number; consecutiveFailures: number; lastSuccessAt: string | null; lastFailureAt: string | null; lastOutcome: "success" | "rate_limited" | "unavailable" | "error" | null }
export interface AnalystHealth { currentModel: string | null; lastFallbackAt: string | null; updatedAt: string | null; alerts: number; models: AnalystHealthModel[] }
export interface IntelligencePromo {
    id: string; tokenAddress: string; geckoTerminalUrl?: string; projectName?: string; symbol?: string; website?: string | null; imageUrl?: string | null; title: string; description: string; amountUsdg: string; paymentReference: string;
  startsAt: string; endsAt: string; createdAt: string; active: boolean;
}
export interface GlobalMetrics {
  btc_dominance: number;
  eth_dominance: number;
  btc_dominance_24h_percentage_change?: number;
  eth_dominance_24h_percentage_change?: number;
  active_cryptocurrencies?: number;
  active_exchanges?: number;
  defi_market_cap?: number;
  stablecoin_market_cap?: number;
  derivatives_volume_24h?: number;
  total_market_cap: number;
  total_volume_24h: number;
  altcoin_market_cap?: number;
  total_market_cap_yesterday_percentage_change?: number;
  total_volume_24h_yesterday_percentage_change?: number;
  last_updated?: string;
}
export interface FearGreed { value: number; value_classification: string; timestamp?: string }
export interface AltcoinSeason { altcoin_index: number; altcoin_marketcap: number; snapshot_time: string; yearly_high?: number; yearly_low?: number }
export interface Liquidations {
  total_liquidations_1h: number; long_liquidations_1h: number; short_liquidations_1h: number;
  total_liquidations_4h: number; long_liquidations_4h: number; short_liquidations_4h: number;
  total_liquidations_24h: number; long_liquidations_24h: number; short_liquidations_24h: number;
}
export interface Overview { global: GlobalMetrics; fearGreed: FearGreed; altcoinSeason: AltcoinSeason; liquidations: Liquidations | null; updatedAt: string }
export interface GlobalPoint { timestamp: string; btc_dominance: number; eth_dominance: number; total_market_cap: number; total_volume_24h: number; altcoin_market_cap?: number }
export interface History { global: GlobalPoint[]; fearGreed: FearGreed[] }
export interface Movers { gainers: Coin[]; losers: Coin[] }
export interface Sector { id: string; name: string; num_tokens?: number; avg_price_change?: number; market_cap?: number; market_cap_change?: number; volume?: number; volume_change?: number }
export interface Candle { time_open: string; time_close: string; open: number; high: number; low: number; close: number; volume: number; market_cap: number }
export type Range = "24h" | "7d" | "30d" | "90d" | "1y";
export type PoolTimeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "24h" | "7d" | "30d" | "90d" | "1y";
export interface CoinHistory { range: Range; source: "ohlcv" | "quotes_historical"; candles: Candle[] }
export interface SeriesStats {
  symbol: string; days: number; first_close: number; last_close: number; total_return_pct: number; max_drawdown_pct: number;
  annualized_volatility_pct: number; best_day: { date: string; return_pct: number } | null; worst_day: { date: string; return_pct: number } | null;
  avg_daily_volume: number; volume_trend_ratio: number | null;
}
export interface CoinInfo { id: number; name: string; symbol: string; category?: string; description?: string; date_launched?: string | null; tags?: string[]; urls?: Record<string, string[]>; platform?: { name?: string; symbol?: string; token_address?: string } | null }
export interface PerformancePeriod { open: number; high: number; high_timestamp?: string | null; low: number; low_timestamp?: string | null; close: number; percent_change: number; price_change: number }
export interface PerformanceStats { id: number; symbol: string; periods: Record<string, PerformancePeriod> }
export interface CoinDetail { coin: Coin; info: CoinInfo | null; performance: PerformanceStats | null; risk: (SeriesStats & { correlation_with_btc: number | null; source: "ohlcv" | "quotes_historical" }) | null }
export interface CompareResult { days: number; stats: Array<SeriesStats & { source: string }>; normalized: Array<{ date: string; values: Record<string, number | null> }>; correlation: Array<{ a: string; b: string; r: number | null }> }
export interface MapEntry { id: number; name: string; symbol: string; slug: string; rank?: number }
export interface Capability { name: string; endpoint: string; ok: boolean; note?: string }
export interface Automation { automationPaused: boolean; adminLocked?: boolean }
export interface UsageBucket { runs: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }
export interface UsageReport {
  today: { date: string; usd: number; runs: number; visitorRuns: number; kinds: Record<"analyst" | "brief" | "investigation" | "headline", UsageBucket> };
  last7: { usd: number; runs: number };
  days: Array<{ date: string; usd: number; runs: number }>;
  schedule: { briefMinutes: number; scanMinutes: number; investigationsPerDay: number; investigationsToday: number };
  sharedAnalyst: { perHour: number; perDay: number; usedToday: number };
  cmcBudget: { lean: boolean; simulateBasic: boolean; frozen: boolean; limitMonthly: number | null; rateLimitMinute: number | null; usedToday: number; budgetToday: number | null; until: string | null; checkedAt: string | null };
}
export interface KeyStatus { serverKey: boolean; serverKeyHealthy: boolean | null; serverKeyCheckedAt: string | null; cmcKey: boolean }
export interface PortfolioPosition {
  id: number; symbol: string; name: string; rank: number | null; amount: number; price: number;
  value_usd: number; weight_pct: number; change_24h_pct: number | null; change_7d_pct: number | null;
  pnl_24h_usd: number | null; contribution_24h_pp: number | null; beta_to_btc: number | null; sector: string | null;
}
export interface Portfolio {
  total_value_usd: number;
  positions: PortfolioPosition[];
  change_24h_pct: number | null; change_24h_usd: number | null;
  change_7d_pct: number | null; change_7d_usd: number | null;
  attribution: {
    total_pct: number; btc_change_pct: number; beta_to_btc: number | null;
    market_component_pct: number | null; sector_excess_pct: number | null; coin_specific_pct: number | null;
    read: string; read_text: string;
  } | null;
  vs_btc_pct: number | null; vs_market_pct: number | null;
  concentration: { top1_pct: number; top3_pct: number; hhi: number; effective_positions: number; stablecoin_pct: number };
  sectors: Array<{ name: string; value_usd: number; weight_pct: number; change_24h_pct: number | null }>;
  contributors: { up: PortfolioPosition[]; down: PortfolioPosition[] };
  risk: { days: number; annualized_volatility_pct: number; max_drawdown_pct: number; best_day_pct: number; worst_day_pct: number; correlation_to_btc: number | null; return_pct: number } | null;
  history: Array<{ date: string; value: number }>;
  btc_history: Array<{ date: string; value: number }>;
  computed_at: string;
  caveats: string[];
}
export interface Status {
  automationPaused?: boolean; keyless: boolean;
  plan: { credit_limit_monthly?: number; credit_limit_monthly_reset?: string; rate_limit_minute?: number } | null;
  usage: { current_minute?: { requests_made?: number; requests_left?: number }; current_day?: { credits_used?: number; credits_left?: number }; current_month?: { credits_used?: number; credits_left?: number } } | null;
  capabilities: Capability[];
  brief: { generatedAt: string; calls: number; credits: number; durationMs: number } | null;
  checkedAt: string;
}
export interface Explanation {
  symbol: string; name: string; id: number; window: "1h" | "24h" | "7d";
  coin_change_pct: number; btc_change_pct: number; total_market_change_pct: number | null;
  beta_to_btc: number | null; correlation_to_btc: number | null; market_component_pct: number | null;
  sector: { name: string; change_pct: number; excess_pct: number } | null; coin_specific_pct: number | null;
  leverage: { coin_liquidations_usd: number | null; long_share_pct: number | null; market_liquidations_24h_usd: number | null; market_long_share_pct: number | null } | null;
  read: "market beta" | "sector rotation" | "coin-specific" | "mixed"; read_text: string;
  price: number | null; market_cap: number | null; volume_24h: number | null; volume_change_24h_pct: number | null; computed_at: string; caveats: string[];
}
export interface Finding {
  id: string; fingerprint: string; kind: string; title: string; detail: string; headline: string; deck: string;
  subject: { type: "robinhood_pool"; poolAddress: string; tokenAddress: string; symbol: string; name: string; imageUrl: string | null } | { type: "coin"; id: number; symbol: string; name: string } | { type: "sector"; name: string } | { type: "market" };
  severity: 1 | 2 | 3; metric: number; observedAt: string; summary: string; question: string; attribution: Explanation | null; calls: number; credits: number; investigatedAt: string;
}
export interface Findings { findings: Finding[]; lastScanAt: string | null; nextScanAt: string | null; intervalMinutes: number; investigationsToday: number; dailyCap: number; scanning: boolean; paused?: boolean; model?: string; briefIntervalMinutes?: number }
export interface Story {
    id: string; type: "finding" | "brief"; category: "market" | "trending" | "mopao_listed" | "project_update"; kicker: string; headline: string; deck: string; body: string;
  accent: "gold" | "up" | "down" | "blue";
    subject: {type:"market_token";chain:string;tokenAddress:string;symbol:string;imageUrl:string|null} | { type: "robinhood_pool"; poolAddress: string; tokenAddress: string; symbol: string; imageUrl: string | null } | { type: "robinhood_project"; tokenAddress: string; symbol: string; imageUrl: string | null; website: string | null } | { type: "coin"; id: number; symbol: string } | { type: "topic"; key: string } | { type: "market" };
  question: string; at: string; severity?: number; attribution?: Explanation | null; meta?: { calls: number; credits: number };
}
export interface Stream { stories: Story[]; lastScanAt: string | null; intervalMinutes: number; scanning: boolean }
export interface Brief { text: string; generatedAt: string; model: string; calls: number; credits: number; durationMs: number }
export interface CallRecord { id: number; endpoint: string; query: Record<string, string>; httpStatus: number; creditCount: number; elapsedMs: number; cached: boolean; at: string; preview: string }

export class ApiError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const VISITOR_ID_KEY = "mopao.anonymousVisitor";
export function visitorHeaders(): Record<string, string> {
  try {
    let id = localStorage.getItem(VISITOR_ID_KEY);
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) { id = createId(); localStorage.setItem(VISITOR_ID_KEY, id); }
    return { "x-mopao-visitor": id };
  } catch { return {}; }
}

const MOPAO_ADMIN_SESSION_KEY = "mopao.adminSession";
export function getMopaoAdminSession(): string {
  try { return sessionStorage.getItem(MOPAO_ADMIN_SESSION_KEY) ?? ""; } catch { return ""; }
}
export function setMopaoAdminSession(token: string): void {
  try { if (token) sessionStorage.setItem(MOPAO_ADMIN_SESSION_KEY, token); else sessionStorage.removeItem(MOPAO_ADMIN_SESSION_KEY); } catch { /* private browsing */ }
}

async function mopaoAdminRequest<T>(path: string, method: "POST" | "DELETE", body?: unknown, token = ""): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({})) as { message?: string; error?: string };
    const message = payload.message ?? payload.error ?? res.statusText;
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

async function mopaoAuthenticatedGet<T>(path: string, token = ""): Promise<T> {
  const res = await fetch(`/api${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({})) as { message?: string; error?: string };
    throw new ApiError(res.status, payload.message ?? payload.error ?? res.statusText);
  }
  return await res.json() as T;
}

async function mopaoPublicPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({})) as { message?: string; error?: string };
    throw new ApiError(res.status, payload.message ?? payload.error ?? res.statusText);
  }
  return await res.json() as T;
}

/** Owner token for switches that change what the deployment spends. Kept in this browser. */
const ADMIN_KEY = "mopao.adminToken";
export function getAdminToken(): string {
  try { return localStorage.getItem(ADMIN_KEY) ?? ""; } catch { return ""; }
}
export function setAdminToken(token: string): void {
  try { if (token.trim()) localStorage.setItem(ADMIN_KEY, token.trim()); else localStorage.removeItem(ADMIN_KEY); } catch { /* private mode */ }
}
function adminHeaders(): Record<string, string> {
  const t = getAdminToken();
  return t ? { "x-admin-token": t } : {};
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`, { headers: visitorHeaders(), signal: AbortSignal.timeout(25000) });
  if (!res.ok) {
    let msg = res.statusText;
    let retryAfterMs = Number(res.headers.get("Retry-After")) * 1_000 || undefined;
    try {
      const body = (await res.json()) as { message?: string; error?: string; retryAfterMs?: number };
      msg = body.message ?? body.error ?? msg;
      retryAfterMs = body.retryAfterMs ?? retryAfterMs;
    } catch { /* ignore */ }
    throw new ApiError(res.status, msg, retryAfterMs);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(502, "Market connection interrupted. Please retry shortly.");
  }
}

export const api = {
  overview: () => get<Overview>("/market/overview"),
  history: (days = 90) => get<History>(`/market/history?days=${days}`),
  movers: () => get<Movers>("/market/movers"),
  sectors: () => get<Sector[]>("/market/sectors"),
  coins: (limit = 200) => get<{ coins: CoinRow[]; updatedAt: string }>(`/coins?limit=${limit}`),
  coinsByIds: (ids: number[]) => ids.length
    ? get<{ coins: CoinRow[]; updatedAt: string }>(`/coins/quotes?ids=${ids.join(",")}`)
    : Promise.resolve({ coins: [], updatedAt: new Date().toISOString() }),
  robinhoodPools: (page = 1) => get<RobinhoodPoolPage>(`/robinhood/pools?page=${page}`),
  robinhoodNewPools: (page = 1) => get<RobinhoodPoolPage>(`/robinhood/new-pools?page=${page}`),
  robinhoodPoolArchive: () => get<RobinhoodPoolPage>("/robinhood/pool-archive"),
  mopaoAdminStatus: () => get<MopaoAdminStatus>("/robinhood/mopao-admin/status"),
  mopaoAdminSession: (token: string) => fetch(`/api/robinhood/mopao-admin/session`, { headers: { authorization: `Bearer ${token}` } }).then(async (res) => {
    if (!res.ok) throw new ApiError(res.status, "Could not check the admin session.");
    return await res.json() as { authenticated: boolean };
  }),
  mopaoAdminChallenge: (address: string) => mopaoAdminRequest<{ message: string; expiresInSeconds: number }>("/robinhood/mopao-admin/challenge", "POST", { address }),
  mopaoAdminVerify: (address: string, message: string, signature: string) => mopaoAdminRequest<{ token: string; expiresInSeconds: number }>("/robinhood/mopao-admin/verify", "POST", { address, message, signature }),
  mopaoListings: () => get<{ listings: MopaoListing[] }>("/robinhood/mopao-listings"),
  mopaoListingPaymentInfo: () => get<MopaoListingPaymentInfo>("/mopao-listing/payment-info"),
  submitMopaoListingApplication: (entry: Omit<MopaoListingApplication, "id" | "status" | "submittedAt" | "decidedAt" | "payment"> & { transactionHash: string }) => mopaoPublicPost<{ application: MopaoListingApplication }>("/mopao-listing/applications", entry),
  mopaoListingApplication: (id: string) => get<{ application: MopaoListingApplication }>(`/mopao-listing/applications/${encodeURIComponent(id)}`),
  mopaoAdminApplications: (token: string) => mopaoAuthenticatedGet<{ applications: MopaoListingApplication[] }>("/robinhood/mopao-admin/applications", token),
  mopaoAdminMetrics: (token: string) => mopaoAuthenticatedGet<AdminMetrics>("/robinhood/mopao-admin/metrics", token),
  mopaoAdminAnalystHealth: (token: string) => mopaoAuthenticatedGet<AnalystHealth>("/robinhood/mopao-admin/analyst-health", token),
  mopaoAdminRuntime: (token: string) => mopaoAuthenticatedGet<MopaoAdminRuntime>("/robinhood/mopao-admin/runtime", token),
  intelligenceRefreshStatus: (token: string) => mopaoAuthenticatedGet<{ scanning: boolean; lastScanAt: string | null; nextScanAt: string | null }>("/robinhood/mopao-admin/intelligence-refresh", token),
  refreshIntelligence: (token: string) => mopaoAdminRequest<{ scanning: boolean }>("/robinhood/mopao-admin/intelligence-refresh", "POST", {}, token),
  setMopaoAdminRuntime: (entry: Partial<MopaoAdminRuntime>, token: string) => mopaoAdminRequest<MopaoAdminRuntime>("/robinhood/mopao-admin/runtime", "POST", entry, token),
  mopaoAdminIntelligencePromos: (token: string) => mopaoAuthenticatedGet<{ promos: IntelligencePromo[] }>("/robinhood/mopao-admin/intelligence-promos", token),
  addMopaoAdminIntelligencePromo: (entry: { geckoTerminalUrl: string; title: string; description: string; amountUsdg: string; paymentReference: string; startsAt: string; endsAt: string }, token: string) => mopaoAdminRequest<{ promo: IntelligencePromo }>("/robinhood/mopao-admin/intelligence-promos", "POST", entry, token),
  deactivateMopaoAdminIntelligencePromo: (id: string, token: string) => mopaoAdminRequest<{ ok: boolean }>(`/robinhood/mopao-admin/intelligence-promos/${encodeURIComponent(id)}`, "DELETE", undefined, token),
  approveMopaoApplication: (id: string, token: string) => mopaoAdminRequest<{ application: MopaoListingApplication; listing: MopaoListing }>(`/robinhood/mopao-admin/applications/${encodeURIComponent(id)}/approve`, "POST", {}, token),
  rejectMopaoApplication: (id: string, reason: string, token: string) => mopaoAdminRequest<{ application: MopaoListingApplication }>(`/robinhood/mopao-admin/applications/${encodeURIComponent(id)}/reject`, "POST", { reason }, token),
  addMopaoListing: (entry: { name: string; symbol: string; tokenAddress: string; geckoTerminalUrl: string }, token: string) => mopaoAdminRequest<{ listing: MopaoListing }>("/robinhood/mopao-listings", "POST", entry, token),
  removeMopaoListing: (tokenAddress: string, token: string) => mopaoAdminRequest<{ ok: boolean }>(`/robinhood/mopao-listings/${encodeURIComponent(tokenAddress)}`, "DELETE", undefined, token),
  robinhoodPool: (address: string) => get<RobinhoodPool>(`/robinhood/pools/${encodeURIComponent(address)}`),
  robinhoodTokenInfo: (address: string) => get<RobinhoodTokenInfo | null>(`/robinhood/tokens/${encodeURIComponent(address)}/info`),
  robinhoodPoolOhlcv: (address: string) => get<RobinhoodPoolOhlcv>(`/robinhood/pools/${encodeURIComponent(address)}/ohlcv`),
  robinhoodPoolHistory: (address: string, range: PoolTimeframe) => get<RobinhoodPoolHistory>(`/robinhood/pools/${encodeURIComponent(address)}/history?range=${range}`),
  robinhoodNativeBalance: (address: string) => get<RobinhoodNativeBalance>(`/wallet/robinhood/balance?address=${encodeURIComponent(address)}`),
  robinhoodWalletTokens: (address: string) => get<RobinhoodWalletTokenBalances>(`/wallet/robinhood/tokens?address=${encodeURIComponent(address)}`),
  robinhoodSwapStatus: () => get<RobinhoodSwapStatus>("/robinhood/swap/status"),
  stockSwapQuote: (args: { sellToken: string; buyToken: string; sellAmount: string; taker: string; slippageBps: number }) => stockMarketQuote(args),
  robinhoodSwapQuote: (args: { sellToken: string; buyToken: string; sellAmount: string; taker: string; slippageBps: number }) => {
    const params = swapQuoteSearchParams(args);
    return get<RobinhoodSwapQuote>(`/robinhood/swap/quote?${params}`);
  },
  recordSwap: async (input: { hash: string; sellSymbol: string; buySymbol: string }) => {
    const res = await fetch("/api/robinhood/swap/record", { method: "POST", headers: { "content-type": "application/json", ...visitorHeaders() }, body: JSON.stringify(input) });
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { message?: string }).message ?? res.statusText);
    return await res.json() as { recorded: boolean; duplicate: boolean };
  },
  coin: (id: number) => get<CoinDetail>(`/coins/${id}`),
  coinHistory: (id: number, range: Range) => get<CoinHistory>(`/coins/${id}/history?range=${range}`),
  compare: (symbols: string[], days = 90) => get<CompareResult>(`/compare?symbols=${encodeURIComponent(symbols.join(","))}&days=${days}`),
  search: (q: string) => get<MapEntry[]>(`/coins/search?q=${encodeURIComponent(q)}`),
  calls: () => get<CallRecord[]>("/calls"),
  brief: () => get<Brief>("/brief"),
  status: () => get<Status>("/status"),
  explain: (symbol: string, window: "1h" | "24h" | "7d" = "24h") => get<Explanation>(`/explain?symbol=${encodeURIComponent(symbol)}&window=${window}`),
  findings: () => get<Findings>("/findings"),
  stream: () => get<Stream>("/stream"),
  automation: () => get<Automation>("/automation"),
  share: async (title: string, messages: unknown[]) => {
    const res = await fetch("/api/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, messages }) });
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
    return (await res.json()) as { id: string; url: string };
  },
  readShare: (id: string) => get<{ id: string; title: string; createdAt: string; messages: import("./chat").ChatMessage[] }>(`/share/${encodeURIComponent(id)}`),
  setAutomation: async (paused: boolean) => {
    const res = await fetch("/api/automation", { method: "POST", headers: { "content-type": "application/json", ...adminHeaders() }, body: JSON.stringify({ paused }) });
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { message?: string }).message ?? res.statusText);
    return (await res.json()) as Automation;
  },
  scanNow: async () => {
    const res = await fetch("/api/watch/scan", { method: "POST" });
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { message?: string }).message ?? res.statusText);
    return (await res.json()) as Findings & { fresh?: Array<{ id: string }> };
  },
  keys: () => get<KeyStatus>("/keys"),
  usage: () => get<UsageReport>("/usage"),
  portfolio: async (holdings: Array<{ id: number; amount: number }>) => {
    const res = await fetch("/api/portfolio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ holdings }) });
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
    return (await res.json()) as Portfolio;
  },
};

