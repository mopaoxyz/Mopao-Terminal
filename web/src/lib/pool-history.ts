import { api, type PoolTimeframe, type RobinhoodPoolHistory } from "./api";

const publicCache = new Map<string, { value: RobinhoodPoolHistory; expires: number }>();
let cooldownUntil = 0;
const frames: Partial<Record<PoolTimeframe, [string, number, number]>> = {
  "1m": ["minute", 1, 60], "5m": ["minute", 5, 72], "15m": ["minute", 15, 96], "1h": ["hour", 1, 24], "4h": ["hour", 4, 42], "24h": ["hour", 1, 24],
};
export function parsePublicCandles(payload: unknown, range: PoolTimeframe): RobinhoodPoolHistory {
  const rows = (payload as { data?: { attributes?: { ohlcv_list?: unknown[] } } })?.data?.attributes?.ohlcv_list;
  const candles = (Array.isArray(rows) ? rows : []).flatMap((row) => {
    if (!Array.isArray(row) || row.length < 6) return [];
    const [timestamp, open, high, low, close, volume] = row.map(Number);
    if (![timestamp, open, high, low, close, volume].every(Number.isFinite) || timestamp <= 0 || low <= 0 || high < low || low > Math.min(open, close) || high < Math.max(open, close) || volume < 0) return [];
    return [{ time: new Date(timestamp * 1000).toISOString(), open, high, low, close, volume }];
  }).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : undefined;
  return { range, candles: days ? candles.slice(-days) : candles, updatedAt: new Date().toISOString() };
}
async function browserHistory(address: string, range: PoolTimeframe, signal: AbortSignal) {
  if (Date.now() < cooldownUntil) throw new Error("Public chart provider is cooling down.");
  const [timeframe, aggregate, limit] = frames[range] ?? ["day", 1, 365];
  const key = `${address.toLowerCase()}:${timeframe}:${aggregate}`;
  const cached = publicCache.get(key);
  if (cached && cached.expires > Date.now()) {
    const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : undefined;
    return { ...cached.value, range, candles: days ? cached.value.candles.slice(-days) : cached.value.candles };
  }
  const query = new URLSearchParams({ aggregate: String(aggregate), limit: String(limit), currency: "usd", token: "base" });
  // This public endpoint explicitly allows cross-origin reads. No private keys,
  // wallet identity or server credentials are sent to it.
  const response = await fetch(`https://api.geckoterminal.com/api/v2/networks/robinhood/pools/${encodeURIComponent(address)}/ohlcv/${timeframe}?${query}`, {
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (response.status === 429) cooldownUntil = Date.now() + Math.max(60000, Number(response.headers.get("retry-after") || 0) * 1000);
  if (!response.ok) throw new Error(`Public chart provider HTTP ${response.status}`);
  const value = parsePublicCandles(await response.json(), "1y");
  if (!value.candles.length) throw new Error("No valid pool candles returned.");
  publicCache.set(key, { value, expires: Date.now() + (timeframe === "day" ? 600000 : 60000) });
  const days = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : undefined;
  return { ...value, range, candles: days ? value.candles.slice(-days) : value.candles };
}
export async function resilientPoolHistory(address: string, range: PoolTimeframe): Promise<RobinhoodPoolHistory> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A saved server response wins immediately. If it is slow or fails, try the
  // browser's public-data connection without waiting through the server queue.
  const direct = new Promise<RobinhoodPoolHistory>((resolve, reject) => {
    timer = setTimeout(() => { void browserHistory(address, range, controller.signal).then(resolve, reject); }, 350);
  });
  const server = api.robinhoodPoolHistory(address, range).then((value) => {
    const age = Date.now() - Date.parse(value.updatedAt);
    const freshFor = frames[range] ? 90000 : 600000;
    // A stale backend snapshot must not continually beat the fresh browser
    // connection just because its database read is faster.
    return Number.isFinite(age) && age <= freshFor ? value : direct.catch(() => value);
  });
  try { return await Promise.any([server, direct]); }
  catch (error) { throw error instanceof AggregateError ? error.errors[0] : error; }
  finally { clearTimeout(timer); controller.abort(); }
}
