import type { RobinhoodPool, PoolHistory, PoolRange } from "./gecko.js";

type Json = Record<string, any>;
const responses = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
async function read(path: string): Promise<any> {
  const cached = responses.get(path);
  if (cached && Date.now() - cached.at < 30000) return cached.value;
  if (inflight.has(path)) return inflight.get(path);
  const request = fetch(`https://ponsfamily.com/api/launches/${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(7000) })
    .then(async response => {
      if (!response.ok) throw new Error(`Pons market data HTTP ${response.status}`);
      const value = await response.json();
      if (responses.size > 500) responses.delete(responses.keys().next().value!);
      responses.set(path, { at: Date.now(), value }); return value;
    }).finally(() => inflight.delete(path));
  inflight.set(path, request); return request;
}
const number = (n: unknown): number | null => n != null && n !== "" && Number.isFinite(Number(n)) ? Number(n) : null;
export function validatePonsLaunch(value: unknown, pool: RobinhoodPool): Json {
  const launch = value as Json;
  const venues = launch?.stage === "curve" ? [launch.curve] : [launch?.pool, launch?.poolId];
  const matches = launch && typeof launch.address === "string" && launch.address.toLowerCase() === pool.baseToken.address.toLowerCase()
    && venues.some(address => typeof address === "string" && address.toLowerCase() === pool.address.toLowerCase());
  if (!matches || !(number(launch.priceUsd)! > 0) || typeof launch.quote?.symbol !== "string") throw new Error("Pons market identity or price could not be verified");
  return launch;
}
export function ponsPoolSnapshot(launch: Json, pool: RobinhoodPool): RobinhoodPool {
  const checkedAt = new Date().toISOString();
  return { ...pool, name: `${launch.symbol} / ${launch.quote.symbol}`, priceUsd: number(launch.priceUsd),
    // Pons volumeUsd is not documented as a rolling 24h amount. raisedUsd is
    // curve proceeds, not two-sided AMM liquidity. Never relabel either.
    priceChange5mPct: null, priceChange15mPct: null, priceChange30mPct: null,
    priceChange1hPct: null, priceChange6hPct: null, priceChange24hPct: null,
    volume24hUsd: null, liquidityUsd: number(launch.liquidityUsd), marketCapUsd: number(launch.marketCapUsd), fdvUsd: null,
    dataStatus: undefined, dataUpdatedAt: checkedAt, marketSource: "pons", quoteSymbol: launch.quote.symbol,
    priceQuote: number(launch.priceQuote), quoteUsd: number(launch.quoteUsd),
    quoteReserveUsd: launch.stage === "curve" ? number(launch.raisedUsd) : null,
    lastTradeAt: number(launch.lastTradeAt) ? new Date(Number(launch.lastTradeAt) * 1000).toISOString() : undefined,
  };
}
export async function ponsPool(pool: RobinhoodPool): Promise<RobinhoodPool> {
  if (!/^0x[a-f0-9]{40}$/i.test(pool.baseToken.address)) throw new Error("Unknown Pons token identity");
  return ponsPoolSnapshot(validatePonsLaunch(await read(pool.baseToken.address), pool), pool);
}
export async function ponsKnownMarkets(page: number, known: RobinhoodPool[]) {
  const payload = await read(`?limit=40&cursor=${(page - 1) * 40}`);
  const pools = (Array.isArray(payload.items) ? payload.items : []).flatMap((launch: Json) => {
    const match = known.find(pool => typeof launch.address === "string" && launch.address.toLowerCase() === pool.baseToken.address.toLowerCase()
      && [launch.curve, launch.pool, launch.poolId].some(address => typeof address === "string" && address.toLowerCase() === pool.address.toLowerCase()));
    if (!match) return [];
    try { return [ponsPoolSnapshot(validatePonsLaunch(launch, match), match)]; } catch { return []; }
  });
  if (!pools.length) throw new Error("No matching Pons market snapshots on this page");
  return { network: "robinhood", pools, page, updatedAt: new Date().toISOString(), ranking: "Pons provider order; not GeckoTerminal 6h trending", marketSource: "pons" };
}
export function parsePonsCandles(rows: unknown, range: PoolRange, unit: string): PoolHistory {
  if (!Array.isArray(rows)) throw new Error("Pons returned no candle series");
  const candles = rows.flatMap(row => {
    const time = number(row?.time), open = number(row?.open), high = number(row?.high), low = number(row?.low), close = number(row?.close), volume = number(row?.volumeQuote);
    if (!time || !open || !high || !low || !close || low <= 0 || high < Math.max(open, close) || low > Math.min(open,close) || (volume ?? -1) < 0) return [];
    return [{ time: new Date(time * 1000).toISOString(), open, high, low, close, volume: volume! }];
  }).sort((a,b) => Date.parse(a.time) - Date.parse(b.time));
  if (!candles.length) throw new Error("No valid Pons candles");
  return { range, candles, updatedAt: new Date().toISOString(), currency: unit, marketSource: "pons" };
}
export async function ponsHistory(pool: RobinhoodPool, range: PoolRange): Promise<PoolHistory> {
  const launch = validatePonsLaunch(await read(pool.baseToken.address), pool);
  const seconds = ({ "1m":60,"5m":300,"15m":900,"1h":3600,"4h":14400,"24h":3600 } as Partial<Record<PoolRange,number>>)[range] ?? 86400;
  const interval = seconds === 86400 ? "1d" : seconds === 14400 ? "4h" : seconds === 3600 ? "1h" : seconds === 900 ? "15m" : seconds === 300 ? "5m" : "1m";
  const data = parsePonsCandles(await read(`${pool.baseToken.address}?view=candles&interval=${interval}&limit=1000`), range, launch.quote.symbol);
  const days = ({ "1m":1/24,"5m":6/24,"15m":1,"1h":1,"4h":7,"24h":1,"7d":7,"30d":30,"90d":90,"1y":365 } as Record<PoolRange,number>)[range];
  const cutoff = Date.now() - days * 86400000;
  return { ...data, intervalSeconds: seconds, candles: data.candles.filter(c => Date.parse(c.time) >= cutoff), lastTradeAt: number(launch.lastTradeAt) ? new Date(Number(launch.lastTradeAt) * 1000).toISOString() : undefined };
}
