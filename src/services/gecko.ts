import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "../storage/files.js";
import { background } from "../storage/background.js";
import { ponsPool, ponsHistory, ponsKnownMarkets } from "./pons-market.js";
import { getRobinhoodPoolArchive } from "./robinhood-pool-archive.js";
import { getMopaoListings } from "./mopao-listings.js";
import { marketProviderRequest } from "./market-provider.js";
const NETWORK = "robinhood";
const TTL_MS = 60_000;
const CHART_TTL_MS = 10 * 60_000;
// The public API currently allows approximately 10 calls/minute. Keep a small
// buffer for other requests sharing the upstream IP and prioritize detail work.
const REQUEST_INTERVAL_MS = 6_500;
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

type Json = Record<string, unknown>;
type Token = { address: string; name: string | null; symbol: string | null; imageUrl: string | null; isTokenizedStock: boolean };
export interface RobinhoodPool {
  id: string;
  address: string;
  name: string;
  baseToken: Token;
  quoteToken: Token;
  priceUsd: number | null;
  priceChange5mPct: number | null;
  priceChange15mPct: number | null;
  priceChange30mPct: number | null;
  priceChange1hPct: number | null;
  priceChange6hPct: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  createdAt: string | null;
  /** First time MOPAO archived this pool for its market feed. */
  discoveredAt?: string;
  dataStatus?: "cached" | "mopao-snapshot" | "archived";
  dataUpdatedAt?: string;
  marketSource?: "pons";
  quoteSymbol?: string;
  priceQuote?: number | null;
  quoteUsd?: number | null;
  quoteReserveUsd?: number | null;
  lastTradeAt?: string;
}
export interface RobinhoodTokenInfo {
  address: string;
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  description: string | null;
  websites: string[];
  discordUrl: string | null;
  telegramHandle: string | null;
  twitterHandle: string | null;
  metadataUpdatedAt: string | null;
}
export interface PoolPage { network: string; pools: RobinhoodPool[]; page: number; updatedAt: string }
export interface PoolOhlcv { prices: number[]; change7dPct: number | null; updatedAt: string }
export type PoolRange = "1m" | "5m" | "15m" | "1h" | "4h" | "24h" | "7d" | "30d" | "90d" | "1y";
export interface PoolHistory {
  range: PoolRange;
  candles: Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }>;
  updatedAt: string;
  currency?: string;
  marketSource?: "pons";
  lastTradeAt?: string;
  intervalSeconds?: number;
}

interface CacheEntry { value: unknown; expiresAt: number }
const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<unknown>>();
type RequestTask = { path: string; priority: number; resolve: (value: Json) => void; reject: (error: unknown) => void };
const requestQueue: RequestTask[] = [];
let schedulingRequests = false;
let nextRequestAt = 0;
let rateLimitedUntil = 0;

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}
function record(value: unknown): Json { return value && typeof value === "object" ? value as Json : {}; }
function tokenMap(payload: Json): Map<string, Token> {
  const included = Array.isArray(payload.included) ? payload.included : [];
  return new Map(included.map((entry) => {
    const item = record(entry);
    const attrs = record(item.attributes);
    return [String(item.id ?? ""), {
      address: String(attrs.address ?? ""), name: typeof attrs.name === "string" ? attrs.name : null,
      symbol: typeof attrs.symbol === "string" ? attrs.symbol : null,
      imageUrl: typeof attrs.image_url === "string" ? attrs.image_url : null,
      isTokenizedStock: /tokenized[-_ ](?:stock|equity)/i.test(String(attrs.coingecko_coin_id ?? ""))
        || /\brobinhood\s+token\b|\btokenized\s+(?:stock|equity)\b/i.test(String(attrs.name ?? "")),
    }] as const;
  }));
}
function mapPool(entry: unknown, tokens: Map<string, Token>): RobinhoodPool {
  const item = record(entry);
  const attrs = record(item.attributes);
  const address = String(attrs.address ?? "");
  const baseId = String(record(record(record(item.relationships).base_token).data).id ?? "");
  const quoteId = String(record(record(record(item.relationships).quote_token).data).id ?? "");
  const fallbackToken = (id: string): Token => ({ address: id.startsWith(`${NETWORK}_`) ? id.slice(NETWORK.length + 1) : id, name: null, symbol: null, imageUrl: null, isTokenizedStock: false });
  const changes = record(attrs.price_change_percentage);
  const volume = record(attrs.volume_usd);
  return {
    id: String(item.id ?? `${NETWORK}_${address}`), address, name: String(attrs.name ?? "Unknown pool"),
    baseToken: tokens.get(baseId) ?? fallbackToken(baseId), quoteToken: tokens.get(quoteId) ?? fallbackToken(quoteId),
    priceUsd: numberOrNull(attrs.base_token_price_usd), priceChange5mPct: numberOrNull(changes.m5),
    priceChange15mPct: numberOrNull(changes.m15), priceChange30mPct: numberOrNull(changes.m30),
    priceChange1hPct: numberOrNull(changes.h1), priceChange6hPct: numberOrNull(changes.h6), volume24hUsd: numberOrNull(volume.h24),
    priceChange24hPct: numberOrNull(changes.h24), liquidityUsd: numberOrNull(attrs.reserve_in_usd),
    fdvUsd: numberOrNull(attrs.fdv_usd), marketCapUsd: numberOrNull(attrs.market_cap_usd),
    createdAt: typeof attrs.pool_created_at === "string" ? attrs.pool_created_at : null,
    dataUpdatedAt: new Date().toISOString(),
  };
}

async function runRequest(task: RequestTask): Promise<void> {
  try {
    const provider = marketProviderRequest(task.path);
    const response = await fetch(provider.url, { headers: provider.headers, signal: AbortSignal.timeout(12_000) });
    if (!response.ok) {
      const retryAfterHeader = response.headers.get("retry-after");
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const retryAfterMs = response.status === 429
        ? (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1_000 : DEFAULT_RATE_LIMIT_WAIT_MS)
        : undefined;
      if (retryAfterMs) rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + retryAfterMs);
      const error = new Error(`Mopao Terminal market data returned HTTP ${response.status}`) as Error & { status: number; retryAfterMs?: number };
      error.status = response.status;
      error.retryAfterMs = retryAfterMs;
      throw error;
    }
    task.resolve(record(await response.json()));
  } catch (error) { task.reject(error); }
}
async function scheduleRequests(): Promise<void> {
  if (schedulingRequests) return;
  schedulingRequests = true;
  while (requestQueue.length) {
    const cooldownMs = rateLimitedUntil - Date.now();
    if (cooldownMs > 0) {
      const error = new Error("Mopao Terminal market data is temporarily rate-limiting requests") as Error & { status: number; retryAfterMs: number };
      error.status = 429;
      error.retryAfterMs = cooldownMs;
      for (const task of requestQueue.splice(0)) task.reject(error);
      break;
    }
    const delay = Math.max(0, nextRequestAt - Date.now());
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (rateLimitedUntil > Date.now()) continue;
    // Pick the next task after waiting so a chart/detail request that arrives
    // during the delay can jump ahead of background market pagination.
    requestQueue.sort((a, b) => b.priority - a.priority);
    const task = requestQueue.shift();
    if (!task) continue;
    // Authenticated Demo capacity is separate from the shared public-IP limit.
    // Stay below its documented 100/minute ceiling while avoiding 6.5s chart queues.
    nextRequestAt = Date.now() + (process.env.COINGECKO_DEMO_API_KEY?.trim() ? 1000 : REQUEST_INTERVAL_MS);
    // Serialize requests so a 429 can pause the remaining queue before more calls
    // are sent into the same rate-limit window.
    await runRequest(task);
  }
  schedulingRequests = false;
}
function requestJson(path: string, priority = 0): Promise<Json> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      const index = requestQueue.indexOf(task);
      if (index < 0) return;
      requestQueue.splice(index, 1);
      reject(Object.assign(new Error("Market provider is busy. Please retry shortly."), { status: 429, retryAfterMs: 15000 }));
    }, priority >= 5 ? 8000 : 20000);
    const task: RequestTask = { path, priority,
      resolve: (value) => { clearTimeout(timeout); resolve(value); },
      reject: (error) => { clearTimeout(timeout); reject(error); },
    };
    requestQueue.push(task);
    void scheduleRequests();
  });
}
function knownPool(address: string): RobinhoodPool | undefined {
  const normalized = address.toLowerCase();
  return (cache.get(`pool:${normalized}`)?.value as RobinhoodPool | undefined)
    ?? getRobinhoodPoolArchive().find(p => p.address.toLowerCase() === normalized)
    ?? getMopaoListings().find(p => p.poolAddress.toLowerCase() === normalized)?.pool;
}
async function cached<T>(key: string, load: () => Promise<T>, fallback?: () => Promise<T>): Promise<T> {
  const persistentPath = `.cache/market-cache/${createHash("sha256").update(key).digest("hex")}.json`;
  let hit = cache.get(key) as CacheEntry | undefined;
  if (!hit && process.env.MOPAO_WORKERS === "1") {
    try { hit = JSON.parse(readFileSync(persistentPath, "utf8")) as CacheEntry; cache.set(key, hit); } catch { /* First request has no saved provider response. */ }
  }
  const observedAt = (hit?.value as { dataUpdatedAt?: string; updatedAt?: string } | undefined);
  const age = Date.now() - Date.parse(observedAt?.dataUpdatedAt ?? observedAt?.updatedAt ?? "");
  const authenticatedUpgrade = Boolean(process.env.COINGECKO_DEMO_API_KEY?.trim()) && (hit?.value as { marketSource?: string } | undefined)?.marketSource === "pons";
  if (hit && !authenticatedUpgrade && hit.expiresAt > Date.now() && (!fallback || age <= 120000)) return hit.value as T;
  const inFlight = pending.get(key) as Promise<T> | undefined;
  if (inFlight) return hit && !fallback ? hit.value as T : inFlight;
  const task = (async () => {
    // A stale seeded snapshot must not win over an available independent
    // provider forever. Try the verified launch indexer before serving it.
    if (fallback && !process.env.COINGECKO_DEMO_API_KEY?.trim() && ((hit && (!Number.isFinite(age) || age > 120000)) || rateLimitedUntil > Date.now())) {
      try { return await fallback(); } catch { /* The pool may not be indexed by Pons. */ }
    }
    try { return await load(); }
    catch (error) { if (fallback) return fallback(); throw error; }
  })().then((value) => {
    const ttl = key.startsWith("ohlcv-short:") ? TTL_MS : key.startsWith("ohlcv:") ? CHART_TTL_MS : TTL_MS;
    const entry = { value, expiresAt: Date.now() + ttl };
    cache.set(key, entry);
    if (process.env.MOPAO_WORKERS === "1") {
      try { mkdirSync(".cache/market-cache", { recursive: true }); writeFileSync(persistentPath, JSON.stringify(entry)); }
      catch (error) { console.error("[market-cache] Persistence failed", error instanceof Error ? error.message : "Unknown error"); }
    }
    return value;
  }).catch((error) => {
    // Preserve a previous successful response during upstream outages/rate limits.
    if (hit) {
      cache.set(key, { ...hit, expiresAt: Date.now() + 60000 });
      return hit.value as T;
    }
    throw error;
  }).finally(() => pending.delete(key));
  pending.set(key, task);
  if (hit && !fallback) { background(task); return hit.value as T; }
  return task;
}

export function pools(page = 1): Promise<PoolPage> {
  const boundedPage = Math.max(1, Math.min(10, Math.floor(page)));
  const key = `pools:${boundedPage}`;
  return cached(key, async () => {
    // Match GeckoTerminal's Robinhood market page, which is ranked by 6-hour trending activity.
    const payload = await requestJson(`/networks/${NETWORK}/trending_pools?page=${boundedPage}&duration=6h&include=base_token,quote_token`, 3);
    const tokens = tokenMap(payload);
    const data = Array.isArray(payload.data) ? payload.data : [];
    return { network: NETWORK, pools: data.map((entry) => mapPool(entry, tokens)), page: boundedPage, updatedAt: new Date().toISOString() };
  }, () => ponsKnownMarkets(boundedPage, [...getRobinhoodPoolArchive(), ...getMopaoListings().map(listing => listing.pool)]));
}

export function newPools(page = 1): Promise<PoolPage> {
  const boundedPage = Math.max(1, Math.min(10, Math.floor(page)));
  const key = `new-pools:${boundedPage}`;
  return cached(key, async () => {
    const payload = await requestJson(`/networks/${NETWORK}/new_pools?page=${boundedPage}&include=base_token,quote_token`, 3);
    const tokens = tokenMap(payload);
    const data = Array.isArray(payload.data) ? payload.data : [];
    return { network: NETWORK, pools: data.map((entry) => mapPool(entry, tokens)), page: boundedPage, updatedAt: new Date().toISOString() };
  });
}

export function pool(address: string): Promise<RobinhoodPool | null> {
  const normalized = address.trim();
  if (!normalized || normalized.length > 200 || /[/?#]/.test(normalized)) {
    const error = new Error("invalid pool address") as Error & { status: number };
    error.status = 400;
    throw error;
  }
  const key = `pool:${normalized.toLowerCase()}`;
  return cached(key, async () => {
    try {
      const payload = await requestJson(`/networks/${NETWORK}/pools/${encodeURIComponent(normalized)}?include=base_token,quote_token`, 5);
      const entry = payload.data;
      return entry ? mapPool(entry, tokenMap(payload)) : null;
    } catch (error) {
      // A detail opened from the explorer may already exist in a recently fetched
      // trending page. If GeckoTerminal rate-limits the extra request, use that known
      // pool record instead of failing the entire detail screen.
      for (let page = 1; page <= 10; page += 1) {
        const pageData = cache.get(`pools:${page}`)?.value as PoolPage | undefined;
        const match = pageData?.pools.find((candidate) => candidate.address.toLowerCase() === normalized.toLowerCase());
        if (match && pageData) return { ...match, dataStatus: "cached", dataUpdatedAt: pageData.updatedAt };
      }
      throw error;
    }
  }, async () => {
    const known = knownPool(normalized);
    if (!known) throw new Error("Pool identity unavailable for fallback");
    return ponsPool(known);
  });
}

export function tokenInfo(address: string): Promise<RobinhoodTokenInfo | null> {
  const normalized = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(normalized)) {
    const error = new Error("invalid token address") as Error & { status: number };
    error.status = 400;
    throw error;
  }
  const key = `token-info:${normalized.toLowerCase()}`;
  return cached(key, async () => {
    try {
      // Token profile data is shown on the active detail page. Prioritize it with
      // pool details so background market pagination cannot leave About loading.
      const payload = await requestJson(`/networks/${NETWORK}/tokens/${encodeURIComponent(normalized)}/info`, 5);
      const attrs = record(record(payload.data).attributes);
      const stringOrNull = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
      const websites = Array.isArray(attrs.websites)
        ? attrs.websites.filter((value): value is string => typeof value === "string" && value.trim().length > 0).map((value) => value.trim()).slice(0, 5)
        : [];
      return {
        address: stringOrNull(attrs.address) ?? normalized,
        name: stringOrNull(attrs.name),
        symbol: stringOrNull(attrs.symbol),
        imageUrl: stringOrNull(attrs.image_url),
        description: stringOrNull(attrs.description),
        websites,
        discordUrl: stringOrNull(attrs.discord_url),
        telegramHandle: stringOrNull(attrs.telegram_handle),
        twitterHandle: stringOrNull(attrs.twitter_handle),
        metadataUpdatedAt: stringOrNull(attrs.metadata_updated_at),
      };
    } catch (error) {
      if (error instanceof Error && "status" in error && Number(error.status) === 404) return null;
      throw error;
    }
  });
}

export function history(address: string, range: PoolRange = "7d"): Promise<PoolHistory> {
  const normalized = address.trim();
  if (!normalized || normalized.length > 200 || /[/?#]/.test(normalized)) {
    const error = new Error("invalid pool address") as Error & { status: number };
    error.status = 400;
    throw error;
  }
  const shortFrames: Partial<Record<PoolRange, { timeframe: "minute" | "hour"; aggregate: number; limit: number }>> = {
    "1m": { timeframe: "minute", aggregate: 1, limit: 60 },
    "5m": { timeframe: "minute", aggregate: 5, limit: 72 },
    "15m": { timeframe: "minute", aggregate: 15, limit: 96 },
    "1h": { timeframe: "hour", aggregate: 1, limit: 24 },
    "4h": { timeframe: "hour", aggregate: 4, limit: 42 },
  };
  const shortFrame = shortFrames[range];
  const timeframe = shortFrame?.timeframe ?? (range === "24h" ? "hour" : "day");
  const aggregate = shortFrame?.aggregate ?? 1;
  const cacheRange = range === "24h" ? "24h" : shortFrame ? `${timeframe}-${aggregate}` : "1y";
  const key = `${shortFrame ? "ohlcv-short" : "ohlcv"}:${normalized.toLowerCase()}:${cacheRange}`;
  return cached(key, async () => {
    // One daily history response can serve every calendar range, so switching
    // 7d/30d/90d/1y does not queue another request to the rate-limited API.
    const limit = shortFrame?.limit ?? (range === "24h" ? 24 : 365);
    const query = new URLSearchParams({ aggregate: String(aggregate), limit: String(limit), currency: "usd", token: "base" });
    const payload = await requestJson(`/networks/${NETWORK}/pools/${encodeURIComponent(normalized)}/ohlcv/${timeframe}?${query}`, 6);
    const attributes = record(record(payload.data).attributes);
    const candles = Array.isArray(attributes.ohlcv_list) ? attributes.ohlcv_list : [];
    const ordered = candles
      .filter((candle): candle is unknown[] => Array.isArray(candle) && candle.length >= 5)
      .map((candle) => ({
        timestamp: numberOrNull(candle[0]) ?? 0,
        open: numberOrNull(candle[1]), high: numberOrNull(candle[2]), low: numberOrNull(candle[3]),
        close: numberOrNull(candle[4]), volume: numberOrNull(candle[5]) ?? 0,
      }))
      .filter((candle) => candle.open !== null && candle.high !== null && candle.low !== null && candle.close !== null)
      .sort((a, b) => a.timestamp - b.timestamp);
    return {
      range: cacheRange as PoolRange,
      candles: ordered.map((candle) => ({
        time: new Date(candle.timestamp * 1000).toISOString(), open: candle.open as number,
        high: candle.high as number, low: candle.low as number, close: candle.close as number, volume: candle.volume,
      })),
      updatedAt: new Date().toISOString(),
    };
  }, async () => {
    const known = knownPool(normalized);
    if (!known) throw new Error("Pool identity unavailable for chart fallback");
    return ponsHistory(known, range);
  }).then((history) => {
    if (["1m", "5m", "15m", "1h", "4h", "24h", "1y"].includes(range)) return { ...history, range };
    const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
    return { ...history, range, candles: history.candles.slice(-days) };
  });
}

export function ohlcv(address: string): Promise<PoolOhlcv> {
  return history(address, "7d").then(({ candles, updatedAt }) => {
    const prices = candles.map((candle) => candle.close);
    const first = prices[0];
    const last = prices[prices.length - 1];
    const change7dPct = first !== undefined && last !== undefined && first !== 0 ? ((last / first) - 1) * 100 : null;
    return { prices, change7dPct, updatedAt };
  });
}

export const isGeckoError = (error: unknown): error is Error & { status?: number } => error instanceof Error && ("status" in error || error.message.startsWith("Mopao Terminal market data"));
