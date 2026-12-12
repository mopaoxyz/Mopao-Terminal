import {mopaoCandleEvidence} from "./mopao-candles.js";
import {AI_CHAINS,dataServiceFetch,type AiChain} from "./data-service.js";
/**
 * Tool definitions the agent can call. Each wraps one or more CoinMarketCap
 * endpoints and returns compact JSON. Descriptions are written for the model:
 * they say when to use the tool and what the numbers mean.
 */
import { z } from "zod";
import * as cmc from "../cmc/endpoints.js";
import { CmcApiError } from "../cmc/http.js";
import { correlationByDate, summarizeCandles } from "./analytics.js";
import { explainMove } from "../services/explain.js";
import { analyzePortfolio, type Holding } from "../services/portfolio.js";
import * as gecko from "../services/gecko.js";
import { getMopaoListings } from "../services/mopao-listings.js";
import { getRobinhoodPoolArchive } from "../services/robinhood-pool-archive.js";
import { stockAnalysisData, stockAnalysisEnabled } from "./stock-analysis.js";
import { poolPriceEvidence } from "./pool-analysis.js";
import { normalizeBar, perpsAction, perpsAiEnabled, perpsAnalysisData } from "./perps-analysis.js";

export interface ToolEvent {
  name: string;
  input: unknown;
  ok: boolean;
  ms: number;
  summary: string;
  /** Structured result for tools the UI can chart. Omitted for large or non-visual results. */
  data?: unknown;
}

/** Tools whose results are small and chartable; the UI renders them under the answer. */
const CHARTABLE = new Set(["analyze_series", "get_global_metrics_history", "get_fear_greed", "get_liquidations", "get_ohlcv", "explain_move", "analyze_portfolio"]);

type Emit = (event: ToolEvent) => void;

function betaZodTool<T extends z.ZodType>(definition: { name: string; description: string; inputSchema: T; run: (input: z.infer<T>) => Promise<string> }) {
  return {
    name: definition.name,
    description: definition.description,
    input_schema: z.toJSONSchema(definition.inputSchema) as Record<string, unknown>,
    run: (input: Record<string, unknown>) => definition.run(definition.inputSchema.parse(input)),
  };
}

function json(value: unknown): string {
  return JSON.stringify(value);
}

/** Wrap a tool body with timing, error capture, and event emission. */
function instrument<I>(name: string, emit: Emit, fn: (input: I) => Promise<unknown>) {
  return async (input: I): Promise<string> => {
    const started = performance.now();
    try {
      const result = await fn(input);
      const text = json(result);
      emit({ name, input, ok: true, ms: Math.round(performance.now() - started), summary: `${text.length} chars`, data: CHARTABLE.has(name) ? result : undefined });
      return text;
    } catch (err) {
      const message =
        err instanceof CmcApiError
          ? `CoinMarketCap error ${err.errorCode} on ${err.endpoint}: ${err.message}`
          : err instanceof Error
            ? err.message
            : String(err);
      emit({ name, input, ok: false, ms: Math.round(performance.now() - started), summary: message });
      // Return the error as text so the model can recover (try another endpoint, tell the user).
      return json({ error: message });
    }
  };
}

const symbolList = z
  .array(z.string().min(1).max(12))
  .min(1)
  .max(30)
  .describe("Ticker symbols, e.g. [\"BTC\", \"ETH\"]. Case-insensitive.");

export interface ToolContext {
  /** Holdings the asker's browser sent with this question. Absent for scheduled work. */
  portfolio?: Holding[];
}

export function createTools(emit: Emit, ctx: ToolContext = {}) {
  const searchCoins = betaZodTool({
    name: "search_coins",
    description:
      "Resolve a ticker symbol or slug to CoinMarketCap IDs. Use when a symbol is ambiguous (many tokens share tickers) or when you need a numeric id for other tools. Returns candidates sorted by rank; prefer the lowest rank number unless the user clearly means another project.",
    inputSchema: z.object({
      symbol: z.string().optional().describe("Ticker symbol such as SOL"),
      slug: z.string().optional().describe("URL slug such as solana"),
    }),
    run: instrument("search_coins", emit, (input: { symbol?: string; slug?: string }) =>
      cmc.mapCoins({ symbol: input.symbol?.toUpperCase(), slug: input.slug?.toLowerCase(), limit: 15 }),
    ),
  });

  const getQuotes = betaZodTool({
    name: "get_quotes",
    description:
      "Live price, volume, market cap, dominance and 1h/24h/7d/30d/60d/90d percent changes for specific coins in USD. Use for any question about a named coin's current state. Pass symbols or CMC ids (ids are unambiguous).",
    inputSchema: z.object({
      symbols: symbolList.optional(),
      ids: z.array(z.number().int()).max(30).optional().describe("CoinMarketCap ids, e.g. [1, 1027]"),
    }),
    run: instrument("get_quotes", emit, (input: { symbols?: string[]; ids?: number[] }) =>
      cmc.quotes({ symbols: input.symbols?.map((s) => s.toUpperCase()), ids: input.ids }),
    ),
  });

  const getListings = betaZodTool({
    name: "get_listings",
    description:
      "Ranked list of coins with live market data. Use to answer 'top N by X', to screen the market (filters on market cap and volume), or to get a broad snapshot. Default sort is market cap rank. Each result costs credits per 250 coins, so keep limit modest (<= 200).",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(500).default(30),
      start: z.number().int().min(1).default(1).describe("1-based offset for pagination"),
      sort: z
        .enum(["market_cap", "volume_24h", "percent_change_1h", "percent_change_24h", "percent_change_7d", "date_added", "price"])
        .default("market_cap"),
      sort_dir: z.enum(["asc", "desc"]).optional(),
      market_cap_min: z.number().optional().describe("Only coins with market cap above this USD value"),
      volume_24h_min: z.number().optional().describe("Only coins with 24h volume above this USD value"),
      tag: z.string().optional().describe("Filter by CMC tag such as defi, memes, ai-big-data, layer-1"),
    }),
    run: instrument("get_listings", emit, (input: { limit: number; start: number; sort: cmc.ListingSort; sort_dir?: "asc" | "desc"; market_cap_min?: number; volume_24h_min?: number; tag?: string }) =>
      cmc.listings({
        limit: input.limit,
        start: input.start,
        sort: input.sort,
        sortDir: input.sort_dir,
        marketCapMin: input.market_cap_min,
        volume24hMin: input.volume_24h_min,
        tag: input.tag,
      }),
    ),
  });

  const getCoinInfo = betaZodTool({
    name: "get_coin_info",
    description:
      "Static metadata for coins: description, category, launch date, tags, official links, contract platform. Use when the user asks what a project is or does. Requires CMC ids (use search_coins or get_quotes first).",
    inputSchema: z.object({ ids: z.array(z.number().int()).min(1).max(10) }),
    run: instrument("get_coin_info", emit, (input: { ids: number[] }) => cmc.info(input.ids)),
  });

  const getCategories = betaZodTool({
    name: "get_categories",
    description:
      "All CoinMarketCap sector categories (DeFi, AI, Memes, Layer 1, RWA, Gaming, ...) with aggregate market cap, market cap change, volume, volume change and average price change. Use to answer 'which sectors are moving', 'is capital rotating', or to find a category id for get_category. Returns up to 100 per page.",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(500).default(100),
      start: z.number().int().min(1).default(1),
    }),
    run: instrument("get_categories", emit, (input: { limit: number; start: number }) => cmc.categories(input)),
  });

  const getCategory = betaZodTool({
    name: "get_category",
    description:
      "Detail for one category including its constituent coins with live quotes. Use after get_categories to see which coins drive a sector's move.",
    inputSchema: z.object({
      id: z.string().describe("Category id from get_categories"),
      limit: z.number().int().min(1).max(200).default(25),
    }),
    run: instrument("get_category", emit, (input: { id: string; limit: number }) => cmc.category(input)),
  });

  const getTrending = betaZodTool({
    name: "get_trending",
    description:
      "Coins trending on CoinMarketCap by user attention (searches and page views) over 24h, 7d or 30d, with live quotes. Attention is not the same as price; use it to explain narratives and retail interest.",
    inputSchema: z.object({
      time_period: z.enum(["24h", "7d", "30d"]).default("24h"),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    run: instrument("get_trending", emit, (input: { time_period: "24h" | "7d" | "30d"; limit: number }) =>
      cmc.trending({ timePeriod: input.time_period, limit: input.limit }),
    ),
  });

  const getGainersLosers = betaZodTool({
    name: "get_gainers_losers",
    description:
      "Biggest price gainers or losers over 1h, 24h, 7d or 30d among coins with meaningful volume. Use for 'what pumped/dumped today'. Small caps dominate this list; check market cap and volume before treating a move as significant.",
    inputSchema: z.object({
      time_period: z.enum(["1h", "24h", "7d", "30d"]).default("24h"),
      direction: z.enum(["gainers", "losers"]).default("gainers"),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    run: instrument("get_gainers_losers", emit, (input: { time_period: "1h" | "24h" | "7d" | "30d"; direction: "gainers" | "losers"; limit: number }) =>
      cmc.gainersLosers({ timePeriod: input.time_period, direction: input.direction, limit: input.limit }),
    ),
  });

  const getOhlcv = betaZodTool({
    name: "get_ohlcv",
    description:
      "Historical daily or hourly OHLCV candles with market cap for one coin. Use for price history, ranges, and 'what happened over the last N days'. count is the number of periods back from now (add 1 to skip the incomplete current period). Prefer analyze_series when you need statistics rather than raw candles.",
    inputSchema: z.object({
      symbol: z.string().optional(),
      id: z.number().int().optional(),
      time_period: z.enum(["daily", "hourly"]).default("daily"),
      count: z.number().int().min(2).max(365).default(31),
      time_start: z.string().optional().describe("ISO date, exclusive, e.g. 2026-08-01"),
      time_end: z.string().optional().describe("ISO date, inclusive"),
    }),
    run: instrument("get_ohlcv", emit, (input: { symbol?: string; id?: number; time_period: "daily" | "hourly"; count: number; time_start?: string; time_end?: string }) =>
      cmc.ohlcv({
        symbol: input.symbol?.toUpperCase(),
        id: input.id,
        timePeriod: input.time_period,
        count: input.count,
        timeStart: input.time_start,
        timeEnd: input.time_end,
      }),
    ),
  });

  const analyzeSeries = betaZodTool({
    name: "analyze_series",
    description:
      "Fetch daily candles for one or more coins and compute return, max drawdown, annualized volatility, best and worst day, volume trend, and the correlation of each coin's daily returns with the first coin listed. Use for risk comparisons, 'how volatile is X', 'does X move with BTC', and portfolio questions. This is derived analysis the raw API does not provide.",
    inputSchema: z.object({
      symbols: symbolList,
      days: z.number().int().min(7).max(365).default(90),
    }),
    run: instrument("analyze_series", emit, async (input: { symbols: string[]; days: number }) => {
      const series = await Promise.all(
        input.symbols.map(async (s) => {
          const r = await cmc.ohlcv({ symbol: s.toUpperCase(), timePeriod: "daily", count: input.days + 1 });
          return { symbol: r.symbol, candles: r.candles, source: r.source };
        }),
      );
      const base = series[0];
      return series.map((s) => ({
        ...summarizeCandles(s.symbol, s.candles),
        data_source: s.source === "ohlcv" ? "daily OHLCV candles" : "daily closing quotes (intraday high/low not available on this plan)",
        correlation_with_first: s === base ? 1 : correlationByDate(base.candles, s.candles),
      }));
    }),
  });

  const getPricePerformance = betaZodTool({
    name: "get_price_performance",
    description:
      "All-time high and low with dates, plus open/high/low/close and percent change for rolling 24h, 7d, 30d, 90d, 365d and all_time windows. Use for 'how far from ATH', 'ROI since launch', and period returns without fetching candles.",
    inputSchema: z.object({
      symbols: symbolList.optional(),
      ids: z.array(z.number().int()).max(10).optional(),
      periods: z.array(z.enum(["all_time", "yesterday", "24h", "7d", "30d", "90d", "365d"])).optional(),
    }),
    run: instrument("get_price_performance", emit, (input: { symbols?: string[]; ids?: number[]; periods?: cmc.PerfPeriod[] }) =>
      cmc.pricePerformance({ symbols: input.symbols?.map((s) => s.toUpperCase()), ids: input.ids, periods: input.periods }),
    ),
  });

  const getGlobalMetrics = betaZodTool({
    name: "get_global_metrics",
    description:
      "Whole-market snapshot: total market cap and 24h volume with day-over-day change, BTC and ETH dominance with 24h change, altcoin market cap, DeFi and stablecoin caps, derivatives volume. Start here for any 'how is the market' question.",
    inputSchema: z.object({}),
    run: instrument("get_global_metrics", emit, () => cmc.globalMetrics()),
  });

  const getGlobalHistory = betaZodTool({
    name: "get_global_metrics_history",
    description:
      "Historical total market cap, volume, BTC and ETH dominance at daily (or other) intervals. Use to describe trends in dominance or total cap over weeks and months.",
    inputSchema: z.object({
      count: z.number().int().min(2).max(365).default(30),
      interval: z.enum(["daily", "weekly", "monthly", "1h", "6h", "12h"]).default("daily"),
    }),
    run: instrument("get_global_metrics_history", emit, (input: { count: number; interval: string }) =>
      cmc.globalMetricsHistorical({ count: input.count, interval: input.interval }),
    ),
  });

  const getFearGreed = betaZodTool({
    name: "get_fear_greed",
    description:
      "CoinMarketCap Crypto Fear & Greed index (0 = extreme fear, 100 = extreme greed) with classification. Optionally include recent history to describe the trend in sentiment.",
    inputSchema: z.object({
      history_days: z.number().int().min(0).max(90).default(0).describe("0 for latest only, otherwise number of daily points"),
    }),
    run: instrument("get_fear_greed", emit, async (input: { history_days: number }) => {
      const latest = await cmc.fearGreedLatest();
      if (input.history_days > 0) {
        const history = await cmc.fearGreedHistorical(input.history_days);
        return { latest, history };
      }
      return { latest };
    }),
  });

  const getAltcoinSeason = betaZodTool({
    name: "get_altcoin_season",
    description:
      "CoinMarketCap Altcoin Season Index (0-100): above 75 means altcoin season, below 25 means Bitcoin season. Includes yearly high and low. Use with BTC dominance to answer 'is it altseason'.",
    inputSchema: z.object({}),
    run: instrument("get_altcoin_season", emit, () => cmc.altcoinSeason()),
  });

  const getLiquidations = betaZodTool({
    name: "get_liquidations",
    description:
      "Perpetual and futures liquidations across all exchanges: long, short and total notional over rolling 1h, 4h and 24h windows, plus a per-coin breakdown. Use to explain sharp moves (a long squeeze shows as large long liquidations) and to gauge leverage stress.",
    inputSchema: z.object({
      include_by_coin: z.boolean().default(true),
      limit: z.number().int().min(1).max(30).default(10),
    }),
    run: instrument("get_liquidations", emit, async (input: { include_by_coin: boolean; limit: number }) => {
      const total = await cmc.liquidations();
      if (!input.include_by_coin) return { total };
      try {
        const by_coin = await cmc.liquidationsByCrypto(input.limit);
        return { total, by_coin };
      } catch (err) {
        return { total, by_coin_error: err instanceof Error ? err.message : String(err) };
      }
    }),
  });

  const getNews = betaZodTool({
    name: "get_news",
    description:
      "Latest crypto headlines from CoinMarketCap's news feed, optionally filtered to specific coins. Use to attach a plausible catalyst to a price move. Headlines are evidence of narrative, not proof of cause; say so.",
    inputSchema: z.object({
      symbols: z.array(z.string()).max(5).optional(),
      limit: z.number().int().min(1).max(30).default(12),
    }),
    run: instrument("get_news", emit, (input: { symbols?: string[]; limit: number }) =>
      cmc.news({ symbols: input.symbols?.map((s) => s.toUpperCase()), limit: input.limit }),
    ),
  });

  const explainMoveTool = betaZodTool({
    name: "explain_move",
    description:
      "Quantified attribution of a coin's move over 1h, 24h or 7d: how much is market beta (BTC move × the coin's 30-day beta), how much is its sector moving beyond the market, and how much is coin-specific, plus liquidation pressure. Use this first for any 'why is X moving' question and quote the components. It is a decomposition, not a cause; pair it with news or liquidations for the narrative.",
    inputSchema: z.object({
      symbol: z.string().describe("Ticker symbol such as SOL, or a CoinMarketCap id as a string"),
      window: z.enum(["1h", "24h", "7d"]).default("24h"),
    }),
    run: instrument("explain_move", emit, (input: { symbol: string; window: "1h" | "24h" | "7d" }) => explainMove(input.symbol.toUpperCase(), input.window)),
  });

  const analyzePortfolioTool = betaZodTool({
    name: "analyze_portfolio",
    description:
      "The person's own holdings, priced and decomposed. Returns total value, every position with weight and contribution to today's move, the same market-beta / sector / coin-specific attribution as explain_move but for the whole basket, how it did versus simply holding Bitcoin, concentration (Herfindahl and effective number of positions), sector exposure, and 90-day risk. Use this for any question about \"my portfolio\", \"my holdings\", \"my bags\", \"should I rebalance\", or \"why am I down\". Holdings come from the person's browser; if none are set, say so and point them to the Portfolio tab on the Watchlist screen. There is no cost basis, so never call these numbers profit.",
    inputSchema: z.object({}),
    run: instrument("analyze_portfolio", emit, async () => {
      const holdings = ctx.portfolio ?? [];
      if (holdings.length === 0) {
        return { holdings: 0, message: "This person has not set any holdings. Ask them to add amounts on the Portfolio tab of the Watchlist screen." };
      }
      return analyzePortfolio(holdings);
    }),
  });

  const getRobinhoodMarkets = betaZodTool({
    name: "get_robinhood_markets",
    description:
      "Live Mopao Terminal market data for Robinhood Chain. Use for questions about Robinhood Chain, its tokens, trending markets, pool liquidity, 24h volume, prices, and changes. This returns pool-level data; a token may have multiple pools, so identify assets by chain plus token address and do not treat pools as distinct tokens. Market cap is only present when provided in market data; never substitute FDV. Excludes neither illiquid nor tokenized stock pools, so inspect the fields and disclose limits.",
    inputSchema: z.object({ page: z.number().int().min(1).max(10).default(1) }),
    run: instrument("get_robinhood_markets", emit, async (input: { page: number }) => {
      const result = await gecko.pools(input.page);
      return { ...result, source: "Mopao Terminal Market Data", network: "robinhood" };
    }),
  });

  const getRobinhoodNewListings = betaZodTool({
    name: "get_robinhood_new_listings",
    description:
      "Recently created Robinhood Chain pools from the live Mopao Terminal market feed. Use for questions about new listings, newly launched tokens, or fresh Robinhood Chain opportunities. This is a raw discovery feed: inspect market cap, liquidity, volume, and pool age before treating any listing as established.",
    inputSchema: z.object({ page: z.number().int().min(1).max(10).default(1) }),
    run: instrument("get_robinhood_new_listings", emit, async (input: { page: number }) => {
      const result = await gecko.newPools(input.page);
      return { ...result, source: "Mopao Terminal New Listings", network: "robinhood" };
    }),
  });

  const getMopaoListedTokens = betaZodTool({
    name: "get_mopao_listed_tokens",
    description:
      "MOPAO's admin-curated MOPAO Listed directory on Robinhood Chain. Use only for questions about MOPAO Listed tokens or the MOPAO Listed Explorer filter. This is the official MOPAO selection list, not a global market listing and not the raw new-pool feed. Includes token and pool addresses plus MOPAO listing details.",
    inputSchema: z.object({}),
    run: instrument("get_mopao_listed_tokens", emit, async () => ({
      network: "robinhood",
      source: "Mopao Terminal MOPAO Listed directory",
      listings: getMopaoListings().map(({ name, symbol, tokenAddress, poolAddress, website, xUrl, telegramUrl, description, listedAt, pool }) => ({
        name, symbol, tokenAddress, poolAddress, website, xUrl, telegramUrl, description, listedAt,
        dataStatus: "saved_listing_snapshot", dataUpdatedAt: pool.dataUpdatedAt ?? null,
        freshnessNote: "Saved directory snapshot, not a live price. listedAt is the admin listing time, not the launch or market snapshot time.",
        priceUsd: pool.priceUsd, priceChange24hPct: pool.priceChange24hPct, volume24hUsd: pool.volume24hUsd,
        liquidityUsd: pool.liquidityUsd, marketCapUsd: pool.marketCapUsd,
      })),
    })),
  });

  const getRobinhoodPool = betaZodTool({
    name: "get_robinhood_pool",
    description:
      "Fetch one live Robinhood Chain pool by its exact pool address using Mopao Terminal market data. Prefer this over CoinMarketCap for a Robinhood Chain asset; symbols are not unique. Returns token addresses, pair, price, 24h volume and change, liquidity, reported market cap (possibly null) and FDV separately.",
    inputSchema: z.object({ pool_address: z.string().min(1).max(200) }),
    run: instrument("get_robinhood_pool", emit, async (input: { pool_address: string }) => {
      let result: gecko.RobinhoodPool | null = null;
      try { result = await gecko.pool(input.pool_address); } catch { /* Use a dated snapshot if the upstream is unavailable. */ }
      if (result) return { ...result, source: "Mopao Terminal Market Data", network: "robinhood" };
      const address = input.pool_address.toLowerCase();
      const archived = getRobinhoodPoolArchive().find(pool => pool.address.toLowerCase() === address);
      const listed = getMopaoListings().find(item => item.poolAddress.toLowerCase() === address);
      const snapshots = [archived, listed ? { ...listed.pool, dataStatus: "mopao-snapshot" as const } : undefined]
        .filter((p): p is gecko.RobinhoodPool => Boolean(p))
        .sort((a,b) => (Date.parse(b.dataUpdatedAt ?? "") || 0) - (Date.parse(a.dataUpdatedAt ?? "") || 0));
      return snapshots[0] ? { ...snapshots[0], source: "Mopao Terminal Market Data", network: "robinhood", freshnessNote: "Saved snapshot. Do not treat retrieval time or admin listing time as price observation time." }
        : { pool: null, source: "Mopao Terminal Market Data", network: "robinhood", message: "Pool data unavailable" };
    }),
  });

  const getRobinhoodHistory = betaZodTool({
    name: "get_robinhood_price_history",
    description: "Retrieve actual Robinhood Chain pool candles for risk and conditional entry/exit analysis. First resolve the exact pool address with Robinhood market tools. Use candle evidence for support/resistance and invalidation; missing history means no verified numeric trade levels. Never use global coin candles for a Robinhood pool.",
    inputSchema: z.object({ pool_address: z.string().min(1).max(200), range: z.enum(["1m", "5m", "15m", "1h", "4h", "24h", "7d", "30d", "90d", "1y"]).default("15m") }),
    run: instrument("get_robinhood_price_history", emit, async (input: { pool_address: string; range: gecko.PoolRange }) => {
      let history: gecko.PoolHistory;
      try { history = await gecko.history(input.pool_address, input.range); }
      catch (error) {
        if (input.range === "15m") throw error;
        history = await gecko.history(input.pool_address, "15m");
      }
      return { requestedRange: input.range, range: history.range, updatedAt: history.updatedAt, currency: history.currency ?? "USD", lastTradeAt: history.lastTradeAt, evidence: poolPriceEvidence(history.candles, history.currency, history.marketSource === "pons" ? history : undefined), network: "robinhood", poolAddress: input.pool_address, source: "Mopao Terminal Market Data" };
    }),
  });

  const stockAnalysis = betaZodTool({
    name: "get_stock_analysis",
    description: "Verified Robinhood Chain Stock Token reference bid/ask, underlying share volume and actual token pool candle evidence. Use for NVDA, AAPL, MSFT, AMZN, TSLA, GOOGL, META, AMD, NFLX, COIN, stock risk, momentum and entry/exit analysis. Never substitute crypto/global coin data for stocks. No liquidity, fundamentals, company news or executable quote is supplied.",
    inputSchema: z.object({symbol:z.enum(["NVDA","AAPL","MSFT","AMZN","TSLA","GOOGL","META","AMD","NFLX","COIN"]),interval:z.enum(["15m","1h","4h","1d"]).default("15m")}),
    run: instrument("get_stock_analysis",emit,async(input:{symbol:string;interval:string})=>stockAnalysisData(input.symbol,input.interval)),
  });
  const perpsAnalysis = betaZodTool({
    name: "get_perps_analysis",
    description: "Read a Mopao Perps market (BTC, ETH, SOL, stocks like NVDA, commodities like XAU, and about 80 more) from real candles: trend, EMA20/EMA50, RSI, ATR, volume, funding, open interest and order book imbalance, plus a mechanical LONG, SHORT or WAIT signal with entry zone, stop loss, two take-profits and a suggested maximum leverage. Use for any question about perps, futures, leverage, long or short, or entry/stop/target on a Perps market. Pass the plain market symbol such as BTC. Levels are conditional, never guaranteed.",
    inputSchema: z.object({ symbol: z.string().min(1).max(20), interval: z.string().max(20).default("1h").describe("Candle size such as 5m, 15m, 1h, 4h or 1d. Any other size is rounded to the nearest of these, and the result says which one was used.") }),
    run: instrument("get_perps_analysis", emit, async (input: { symbol: string; interval: string }) => {
      const result = await perpsAnalysisData(input.symbol, normalizeBar(input.interval));
      // The chat shows a confirmation card for a LONG or SHORT; nothing is sent until the user confirms it.
      const action = perpsAction(result);
      if (action) emit({ name: "perps_action", input, ok: true, ms: 0, summary: "order card", data: action });
      return result;
    }),
  });
  const mopaoMarkets=betaZodTool({name:'get_mopao_markets',description:'Read current verified Mopao Spot markets on BSC, Solana, Base, Ethereum or Robinhood Chain (use robinhood for $MOPAO). Filter by token name, symbol, or contract. Includes risk status, liquidity, market cap and recent volume; never treat listing as proof of safety.',inputSchema:z.object({chain:z.enum(['bsc','sol','base','eth','robinhood']).default('sol'),search:z.string().max(100).default('')}),run:instrument('get_mopao_markets',emit,async(input:{chain:AiChain;search:string})=>{const r=await dataServiceFetch(`/api/markets?chain=${AI_CHAINS[input.chain]}&kind=all&page=1&search=${encodeURIComponent(input.search)}`,3104);if(!r.ok)throw Error('Mopao market data unavailable');const data=await r.json() as {pools:Array<{base:{address:string;symbol?:string};quote?:{symbol?:string};address?:string;dex?:string;marketCap:unknown;price:unknown;liquidity:unknown;volume:unknown;change24h:unknown;riskStatus:unknown;activity:unknown;discoveredAt:unknown}>;asOf:unknown};return{chain:input.chain,asOf:data.asOf,markets:data.pools.slice(0,12).map(p=>({pair:`${p.base.symbol||"TOKEN"}/${p.quote?.symbol||"USD"}`,token:p.base,quote:p.quote,dex:p.dex,poolAddress:p.address,price:p.price,marketCap:p.marketCap,liquidity:p.liquidity,volume24h:p.volume,change24h:p.change24h,riskStatus:p.riskStatus,activity:p.activity,listedAt:p.discoveredAt}))};})});
  const mopaoCandles=betaZodTool({name:'get_mopao_token_candles',description:'Read the SAME token candle history used by Mopao Spot/Trenches charts for an exact BSC, Solana, Base, Ethereum or Robinhood Chain token CONTRACT address, not pool. Use before entry setups, stop/target reference levels, recent momentum or volatility. No user API key required. Returns closed-candle observed extremes, recent OHLCV, return/drawdown and freshness. Do not call global CMC OHLCV for these tokens.',inputSchema:z.object({chain:z.enum(['bsc','sol','base','eth','robinhood']),address:z.string(),interval:z.enum(['1m','5m','15m','1H']).default('5m')}),run:instrument('get_mopao_token_candles',emit,mopaoCandleEvidence)});
  return [
    ...(perpsAiEnabled() ? [perpsAnalysis] : []),
    mopaoCandles,
    mopaoMarkets,
    ...(stockAnalysisEnabled() ? [stockAnalysis] : []),
    getRobinhoodHistory,
    explainMoveTool,
    analyzePortfolioTool,
    getGlobalMetrics,
    getFearGreed,
    getAltcoinSeason,
    getQuotes,
    searchCoins,
    getListings,
    getCategories,
    getCategory,
    getTrending,
    getGainersLosers,
    getPricePerformance,
    getOhlcv,
    analyzeSeries,
    getGlobalHistory,
    getLiquidations,
    getNews,
    getCoinInfo,
    getRobinhoodMarkets,
    getRobinhoodNewListings,
    getMopaoListedTokens,
    getRobinhoodPool,
  ];
}
