import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, Globe2, Sparkles } from "lucide-react";
import clsx from "clsx";
import { api, type PoolTimeframe, type RobinhoodPool, type RobinhoodPoolHistory, type RobinhoodPoolPage } from "../lib/api";
import { useChartTheme, useEChart } from "../lib/chart";
import { pct, usd } from "../lib/format";
import { isMopaoListed } from "../lib/mopao-listing";
import { Card, CardTitle } from "../components/ui/Card";
import { Change } from "../components/ui/Change";
import { Skeleton } from "../components/ui/Skeleton";
import { TradePanel } from "../components/robinhood/TradePanel";
import { resilientPoolHistory } from "../lib/pool-history";

const INTRADAY_RANGES: PoolTimeframe[] = ["1m", "5m", "15m", "1h", "4h"];
const HISTORY_RANGES: PoolTimeframe[] = ["7d", "30d", "90d", "1y"];
const RANGE_DETAIL: Record<PoolTimeframe, string> = {
  "1m": "1m candles · 1h", "5m": "5m candles · 6h", "15m": "15m candles · 24h",
  "1h": "1h candles · 24h", "4h": "4h candles · 7d", "24h": "1h candles · 24h",
  "7d": "1d candles · 7d", "30d": "1d candles · 30d", "90d": "1d candles · 90d", "1y": "1d candles · 1y",
};
const MIN_RELATED_LIQUIDITY_USD = 50_000;
const MIN_RELATED_MARKET_CAP_USD = 1_000_000;
const POOL_HISTORY_CACHE_PREFIX = "mopao:robinhood-pool-history:";
const POOL_DETAIL_CACHE_PREFIX = "mopao:robinhood-pool-detail:";
type CachedPoolHistory = { savedAt: number; value: RobinhoodPoolHistory };
type CachedPoolDetail = { savedAt: number; value: RobinhoodPool };
function readCachedPoolDetail(address: string): CachedPoolDetail | undefined {
  const key = `${POOL_DETAIL_CACHE_PREFIX}${address.toLowerCase()}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const cached = JSON.parse(raw) as CachedPoolDetail;
      if (Number.isFinite(cached.savedAt) && cached.value?.address?.toLowerCase() === address.toLowerCase()) return cached;
    }
    for (let page = 1; page <= 10; page += 1) {
      const saved = localStorage.getItem(`mopao-robinhood-pools-page-${page}`);
      if (!saved) continue;
      const data = JSON.parse(saved) as { pools?: RobinhoodPool[]; updatedAt?: string };
      const pool = data.pools?.find((item) => item.address.toLowerCase() === address.toLowerCase());
      const savedAt = Date.parse(data.updatedAt ?? "");
      if (pool && Number.isFinite(savedAt)) return { savedAt, value: { ...pool, dataStatus: "cached", dataUpdatedAt: data.updatedAt } };
    }
  } catch { /* Cached pool data only speeds up first paint; the API remains the source of updates. */ }
  return undefined;
}
function readCachedPoolHistory(address: string, range: PoolTimeframe): CachedPoolHistory | undefined {
  try {
    const raw = localStorage.getItem(`${POOL_HISTORY_CACHE_PREFIX}${address.toLowerCase()}:${range}`);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as CachedPoolHistory;
    return Number.isFinite(value.savedAt) && Array.isArray(value.value?.candles) ? value : undefined;
  } catch { return undefined; }
}
async function loadPoolHistory(address: string, range: PoolTimeframe): Promise<RobinhoodPoolHistory> {
  const value = await resilientPoolHistory(address, range);
  try { localStorage.setItem(`${POOL_HISTORY_CACHE_PREFIX}${address.toLowerCase()}:${range}`, JSON.stringify({ savedAt: Date.now(), value } satisfies CachedPoolHistory)); } catch { /* Cached chart data is an optional speed-up. */ }
  return value;
}
const displayedMarketCap = (pool: NonNullable<Awaited<ReturnType<typeof api.robinhoodPool>>>) => pool.marketCapUsd;

function Stat({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return <div className="glass-2 rounded-2xl p-3.5">
    <div className="text-[11px] text-ink-3">{label}</div>
    <div className="mt-1 font-mono text-[15px] text-ink">{value}</div>
    {sub && <div className="mt-0.5 text-[11px] text-ink-3">{sub}</div>}
  </div>;
}

function PoolChart({ pool, symbol, onSettled }: { pool: RobinhoodPool; symbol: string; onSettled: (available: boolean) => void }) {
  const address = pool.address;
  const chart = useChartTheme();
  const [range, setRange] = useState<PoolTimeframe>("15m");
  const [mode, setMode] = useState<"area" | "candles">("area");
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["robinhood-pool-history", address, range],
    queryFn: () => loadPoolHistory(address, range),
    initialData: () => readCachedPoolHistory(address, range)?.value,
    initialDataUpdatedAt: () => readCachedPoolHistory(address, range)?.savedAt,
    staleTime: ["1m", "5m", "15m", "1h", "4h"].includes(range) ? 30_000 : 10 * 60_000,
    gcTime: 7 * 24 * 60 * 60_000,
    refetchInterval: (query) => query.state.error ? 30_000 : ["1m", "5m", "15m", "1h", "4h"].includes(range) ? 60_000 : 10 * 60_000,
    retry: false,
    retryDelay: (attempt, queryError) => {
      const retryAfterMs = queryError instanceof Error && "retryAfterMs" in queryError ? Number(queryError.retryAfterMs) : 0;
      return Math.max(Number.isFinite(retryAfterMs) ? retryAfterMs : 0, Math.min(1_000 * (attempt + 1), 3_000));
    },
    placeholderData: (previous) => previous,
  });
  useEffect(() => {
    if (!isLoading && (data || error)) onSettled((data?.candles.length ?? 0) > 1);
  }, [data, error, isLoading, onSettled]);
  const hasData = (data?.candles.length ?? 0) > 1;
  const checkpointTrend = useMemo(() => {
    if (range !== "1h" || pool.priceUsd == null || pool.priceUsd <= 0) return null;
    const checkpoints = [
      { hours: 24, change: pool.priceChange24hPct },
      { hours: 6, change: pool.priceChange6hPct },
      { hours: 1, change: pool.priceChange1hPct },
      { hours: 0.5, change: pool.priceChange30mPct },
      { hours: 0.25, change: pool.priceChange15mPct },
      { hours: 1 / 12, change: pool.priceChange5mPct },
      { hours: 0, change: 0 },
    ];
    const points = checkpoints.flatMap(({ hours, change }) => {
      if (change == null || !Number.isFinite(change) || change <= -100) return [];
      const price = hours === 0 ? pool.priceUsd! : pool.priceUsd! / (1 + change / 100);
      return Number.isFinite(price) && price > 0 ? [{ hours, price }] : [];
    }).sort((a, b) => b.hours - a.hours);
    if (points.length < 2) return null;
    const prices = points.map((point) => point.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const padding = Math.max((max - min) * 0.12, max * 0.002);
    const low = Math.max(0, min - padding);
    const high = max + padding;
    const coords = points.map((point, index) => ({
      x: 24 + (index / (points.length - 1)) * 752,
      y: 22 + (1 - (point.price - low) / (high - low || 1)) * 220,
      point,
    }));
    const path = coords.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
    return { coords, path, rising: points[points.length - 1].price >= points[0].price };
  }, [pool.priceUsd, pool.priceChange24hPct, pool.priceChange6hPct, pool.priceChange1hPct, pool.priceChange30mPct, pool.priceChange15mPct, pool.priceChange5mPct, range]);
  const option = useMemo(() => {
    if (!data || !hasData) return null;
    const candles = data.candles;
    const labels = candles.map((candle) => {
      const date = new Date(candle.time);
      return ["1m", "5m", "15m", "1h", "4h", "24h"].includes(range)
        ? date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        : date.toLocaleDateString("en-GB", { month: "2-digit", day: "2-digit" });
    });
    const up = candles[candles.length - 1].close >= candles[0].close;
    const color = up ? chart.palette.up : chart.palette.down;
    return {
      animationDuration: 450,
      grid: [{ left: 8, right: 8, top: 16, bottom: 90, containLabel: true }, { left: 8, right: 8, height: 50, bottom: 28, containLabel: true }],
      tooltip: { ...chart.tooltipStyle, trigger: "axis", axisPointer: { type: "cross", lineStyle: { color: chart.palette.line }, label: { backgroundColor: chart.palette.surface2, color: chart.palette.ink, fontFamily: "JetBrains Mono, monospace" } } },
      xAxis: [
        { type: "category", data: labels, boundaryGap: mode === "candles", ...chart.axisStyle, splitLine: { show: false } },
        { type: "category", gridIndex: 1, data: labels, boundaryGap: true, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: false } },
      ],
      yAxis: [
        { type: "value", scale: true, ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (value: number) => data.currency && data.currency !== "USD" ? `${Number(value.toPrecision(4))} ${data.currency}` : usd(value, { compact: value >= 1e5 }) } },
        { type: "value", gridIndex: 1, scale: false, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: false } },
      ],
      dataZoom: [{ type: "inside", xAxisIndex: [0, 1] }],
      series: [
        mode === "candles"
          ? { name: symbol, type: "candlestick", data: candles.map((candle) => [candle.open, candle.close, candle.low, candle.high]), itemStyle: { color: chart.palette.up, color0: chart.palette.down, borderColor: chart.palette.up, borderColor0: chart.palette.down } }
          : { name: symbol, type: "line", smooth: 0.2, showSymbol: false, data: candles.map((candle) => candle.close), lineStyle: { color, width: 2 }, areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: up ? "rgba(111,211,156,0.3)" : "rgba(239,111,111,0.3)" }, { offset: 1, color: "rgba(0,0,0,0)" }] } } },
        { name: `Volume (${data.currency ?? "USD"})`, type: "bar", xAxisIndex: 1, yAxisIndex: 1, data: candles.map((candle, index) => ({ value: candle.volume, itemStyle: { color: candle.close >= (candles[index - 1]?.close ?? candle.close) ? "rgba(111,211,156,0.35)" : "rgba(239,111,111,0.35)" } })), barMaxWidth: 12 },
      ],
    };
  }, [data, hasData, mode, range, symbol, chart]);
  const chartRef = useEChart(option);

  return <Card className="h-full">
    <CardTitle right={<div className="flex max-w-full flex-wrap items-center justify-end gap-2">
      <span className="hidden whitespace-nowrap text-[10px] text-ink-3 sm:inline">{RANGE_DETAIL[range]}</span>
      {hasData && <div className="glass-2 pill flex p-0.5">{(["area", "candles"] as const).map((item) => <button key={item} aria-pressed={mode === item} onClick={() => setMode(item)} className={clsx("pill px-2.5 py-1 text-[11px]", mode === item ? "bg-gold-dim text-gold" : "text-ink-2")}>{item === "area" ? "Area" : "Candles"}</button>)}</div>}
      <div aria-label="Intraday chart intervals" className="glass-2 pill flex max-w-full gap-0.5 overflow-x-auto p-0.5">{INTRADAY_RANGES.map((item) => <button key={item} aria-pressed={range === item} onClick={() => setRange(item)} className={clsx("pill shrink-0 px-2.5 py-1 font-mono text-[11px]", range === item ? "bg-gold-dim text-gold" : "text-ink-2 hover:text-ink")}>{item}</button>)}</div>
      <div aria-label="Historical chart ranges" className="glass-2 pill flex shrink-0 gap-0.5 p-0.5">{HISTORY_RANGES.map((item) => <button key={item} aria-pressed={range === item} onClick={() => setRange(item)} className={clsx("pill px-2.5 py-1 font-mono text-[11px]", range === item ? "bg-gold-dim text-gold" : "text-ink-2 hover:text-ink")}>{item.toUpperCase()}</button>)}</div>
    </div>}>Price{data?.currency && data.currency !== "USD" ? ` · ${data.currency}` : ""}</CardTitle>
    {isLoading && !data && !checkpointTrend ? <Skeleton className="h-[380px]" /> : hasData ? <div className="relative">
      <div ref={chartRef} className="h-[380px] w-full" />
      {isFetching && <div className="absolute right-2 top-2 rounded-full bg-surface-2/90 px-2.5 py-1 text-[10px] text-ink-3">Updating chart…</div>}
      {error && <div role="status" className="absolute bottom-2 right-2 rounded-lg bg-surface-2/90 px-2 py-1 text-[10px] text-ink-3">Showing last available chart · checking again automatically</div>}
    </div> : checkpointTrend ? <div className="relative">
      <svg viewBox="0 0 800 300" className="h-[380px] w-full" role="img" aria-label={`${symbol} 24-hour price trend estimated from market checkpoints; not OHLCV candle data`}>
        {[60, 120, 180, 240].map((y) => <line key={y} x1="24" x2="776" y1={y} y2={y} stroke={chart.palette.line} strokeOpacity="0.55" />)}
        <path d={`${checkpointTrend.path} L776,266 L24,266 Z`} fill={checkpointTrend.rising ? "rgba(111,211,156,0.10)" : "rgba(239,111,111,0.10)"} />
        <path d={checkpointTrend.path} fill="none" stroke={checkpointTrend.rising ? chart.palette.up : chart.palette.down} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {checkpointTrend.coords.map(({ x, y, point }) => <circle key={`${point.hours}-${point.price}`} cx={x} cy={y} r="3" fill={checkpointTrend.rising ? chart.palette.up : chart.palette.down}><title>{point.hours === 0 ? "Now" : `${point.hours}h checkpoint`}: {usd(point.price)}</title></circle>)}
        <text x="24" y="290" fill="var(--color-ink-3)" fontSize="11">24h ago</text><text x="730" y="290" fill="var(--color-ink-3)" fontSize="11">Now</text>
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-1 pt-2 text-[10px] text-ink-3"><span>24h trend checkpoints · market price data · not OHLCV</span><button onClick={() => void refetch()} className="text-ink-2 hover:text-ink">{isFetching ? "Loading full chart…" : "Load full chart"}</button></div>
    </div> : error ? <div role="status" className="flex h-[380px] flex-col items-center justify-center gap-2 text-center text-[13px] text-ink-3"><div>{error instanceof Error && "status" in error && Number(error.status) === 429 ? "MOPAO market data is temporarily busy. The chart will check again automatically." : "Price history is temporarily unavailable for this pool. Checking again automatically."}</div></div> : <div className="flex h-[380px] items-center justify-center text-[13px] text-ink-3">No OHLCV history is available for this period.</div>}
  </Card>;
}

function Address({ label, address }: { label: string; address: string }) {
  return <div className="min-w-0"><div className="mb-1 text-[11px] text-ink-3">{label}</div><div className="break-all font-mono text-[11px] text-ink-2">{address || "N/A"}</div></div>;
}

function externalUrl(value: string | null | undefined, host?: string): string | null {
  if (!value?.trim()) return null;
  const input = value.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${host ?? ""}/${input.replace(/^@/, "")}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (host) {
      const allowedHosts: Record<string, string[]> = {
        "x.com": ["x.com", "www.x.com", "twitter.com", "www.twitter.com"],
        "t.me": ["t.me", "www.t.me", "telegram.me", "www.telegram.me"],
        "discord.gg": ["discord.gg", "www.discord.gg", "discord.com", "www.discord.com"],
      };
      if (!allowedHosts[host]?.includes(url.hostname.toLowerCase())) return null;
    }
    return url.toString();
  } catch { return null; }
}

function RiskProfile({ address, enabled, settled }: { address: string; enabled: boolean; settled: boolean }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["robinhood-pool-history", address, "90d"],
    queryFn: () => resilientPoolHistory(address, "90d"), staleTime: 10 * 60_000, retry: false, enabled,
  });
  const risk = useMemo(() => {
    const candles = data?.candles ?? [];
    const elapsedDays = candles.length > 1
      ? (Date.parse(candles[candles.length - 1].time) - Date.parse(candles[0].time)) / 86_400_000
      : 0;
    if (candles.length < 30 || elapsedDays < 29) return null;
    const changes = candles.slice(1).map((candle, index) => ({
      date: candle.time.slice(0, 10), value: candles[index].close ? ((candle.close / candles[index].close) - 1) * 100 : 0,
    }));
    const mean = changes.reduce((sum, item) => sum + item.value, 0) / changes.length;
    const variance = changes.reduce((sum, item) => sum + (item.value - mean) ** 2, 0) / changes.length;
    let peak = candles[0].close;
    let maxDrawdown = 0;
    for (const candle of candles) {
      peak = Math.max(peak, candle.close);
      if (peak > 0) maxDrawdown = Math.min(maxDrawdown, ((candle.close / peak) - 1) * 100);
    }
    const avgVolume = candles.reduce((sum, candle) => sum + candle.volume, 0) / candles.length;
    const lastWeek = candles.slice(-7);
    const weekVolume = lastWeek.reduce((sum, candle) => sum + candle.volume, 0) / lastWeek.length;
    return {
      returnPct: ((candles[candles.length - 1].close / candles[0].close) - 1) * 100,
      volatility: Math.sqrt(variance * 365), maxDrawdown, avgVolume,
      volumeRatio: avgVolume > 0 ? weekVolume / avgVolume : null,
      best: changes.reduce((best, item) => item.value > best.value ? item : best, changes[0]),
      worst: changes.reduce((worst, item) => item.value < worst.value ? item : worst, changes[0]),
    };
  }, [data]);

  return <Card>
    <CardTitle right={<span className="text-[11px] text-ink-3">90 days · computed by MOPAO</span>}>Risk profile</CardTitle>
    {!settled ? <div className="text-[12px] text-ink-3">Risk metrics load after the chart.</div>
      : !enabled ? <div className="text-[12px] text-ink-3">Historical chart data is unavailable; risk metrics are paused.</div>
      : isLoading ? <div className="grid grid-cols-2 gap-2.5"><Skeleton className="h-[70px]" /><Skeleton className="h-[70px]" /><Skeleton className="h-[70px]" /><Skeleton className="h-[70px]" /></div>
      : error || !risk ? <div className="flex min-h-24 items-center rounded-xl border border-dashed border-line bg-bg-2/45 px-3.5 text-[12px] leading-relaxed text-ink-3">Not enough history for reliable 90-day risk metrics.</div>
        : <div className="grid grid-cols-2 gap-2.5">
          <Stat label="Return" value={pct(risk.returnPct)} />
          <Stat label="Annualized vol" value={`${risk.volatility.toFixed(1)}%`} />
          <Stat label="Max drawdown" value={pct(risk.maxDrawdown)} />
          <Stat label="Best day" value={pct(risk.best.value)} sub={risk.best.date} />
          <Stat label="Worst day" value={pct(risk.worst.value)} sub={risk.worst.date} />
          <Stat label="Avg daily volume" value={usd(risk.avgVolume, { compact: true })} sub={risk.volumeRatio === null ? undefined : `7d vs 90d ratio ${risk.volumeRatio.toFixed(2)}×`} />
        </div>}
  </Card>;
}

function RelatedMarkets({ market }: { market: Awaited<ReturnType<typeof api.robinhoodPool>> }) {
  const { data } = useQuery({ queryKey: ["robinhood-pools", 1], queryFn: () => api.robinhoodPools(1), staleTime: 60_000 });
  const archive = useQuery({ queryKey: ["robinhood-pool-archive"], queryFn: api.robinhoodPoolArchive, staleTime: 60_000, retry: false });
  const listings = useQuery({ queryKey: ["mopao-listings"], queryFn: api.mopaoListings, staleTime: 30_000, retry: false });
  if (!market) return null;
  const pairTokens = new Set([market.baseToken.address, market.quoteToken.address].map((address) => address.toLowerCase()));
  const pairSymbols = new Set([market.baseToken.symbol, market.quoteToken.symbol].filter(Boolean).map((symbol) => symbol!.toLowerCase()));
  const seenAssets = new Set<string>();
  const seenSymbols = new Set<string>();
  const candidates = new Map<string, RobinhoodPool>();
  for (const item of [...(archive.data?.pools ?? []), ...(listings.data?.listings.map((listing) => listing.pool) ?? []), ...(data?.pools ?? [])]) candidates.set(item.address.toLowerCase(), item);
  const related = [...candidates.values()].sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)).filter((item) => {
    const tokenAddress = item.baseToken.address.toLowerCase();
    const symbol = (item.baseToken.symbol ?? item.baseToken.name ?? "").toLowerCase();
    const cap = displayedMarketCap(item);
    if (item.baseToken.isTokenizedStock || item.quoteToken.isTokenizedStock
      || cap == null || cap < MIN_RELATED_MARKET_CAP_USD
      || item.liquidityUsd == null || item.liquidityUsd < MIN_RELATED_LIQUIDITY_USD
      || item.address.toLowerCase() === market.address.toLowerCase() || pairTokens.has(tokenAddress)
      || pairSymbols.has(symbol) || seenAssets.has(tokenAddress) || seenSymbols.has(symbol)) return false;
    seenAssets.add(tokenAddress);
    seenSymbols.add(symbol);
    return true;
  }).slice(0, 6);
  if (!related.length) return null;
  return <Card><CardTitle right={<span className="text-[11px] text-ink-3">unique assets</span>}>Other Robinhood assets</CardTitle>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">{related.map((item) => <Link key={item.address} to={`/robinhood/pool/${encodeURIComponent(item.address)}`} className="glass-2 glass-hover flex items-center gap-3 rounded-2xl p-3">
      {item.baseToken.imageUrl ? <img src={item.baseToken.imageUrl} alt="" className="h-7 w-7 rounded-full bg-surface-2" loading="lazy" /> : <span className="h-7 w-7 rounded-full bg-surface-2" />}
      <div className="min-w-0 flex-1"><div className="truncate text-[13px]">{item.baseToken.symbol ?? item.baseToken.name} / {item.quoteToken.symbol ?? "—"}</div><div className="font-mono text-[11px] text-ink-3">{usd(item.priceUsd)} · {usd(item.volume24hUsd, { compact: true })} vol</div></div>
      <Change value={item.priceChange24hPct} className="text-[12px]" />
    </Link>)}</div>
  </Card>;
}

export default function RobinhoodPoolPage() {
  const { address = "" } = useParams();
  const queryClient = useQueryClient();
  const [chartSettled, setChartSettled] = useState(false);
  const [chartHasHistory, setChartHasHistory] = useState(false);
  const handleChartSettled = useCallback((available: boolean) => { setChartSettled(true); setChartHasHistory(available); }, []);
  const { data: rawPool, isLoading, error } = useQuery({
    queryKey: ["robinhood-pool", address], queryFn: async () => {
      const remember = (value: RobinhoodPool) => {
        try { localStorage.setItem(`${POOL_DETAIL_CACHE_PREFIX}${address.toLowerCase()}`, JSON.stringify({ savedAt: Date.now(), value } satisfies CachedPoolDetail)); } catch { /* Optional cache. */ }
        return value;
      };
      try { return remember(await api.robinhoodPool(address)); }
      catch (error) {
        const normalized = address.toLowerCase();
        const cachedArchive = queryClient.getQueryData<RobinhoodPoolPage>(["robinhood-pool-archive"]);
        const cachedMatch = cachedArchive?.pools.find((item) => item.address.toLowerCase() === normalized);
        if (cachedMatch) return remember(cachedMatch);
        // Pool archive is served from MOPAO storage, so it can still render the
        // market if the upstream provider is rate-limiting its detail endpoint.
        const archive = await api.robinhoodPoolArchive().catch(() => null);
        const archivedMatch = archive?.pools.find((item) => item.address.toLowerCase() === normalized);
        if (archivedMatch) return remember(archivedMatch);
        throw error;
      }
    },
    enabled: Boolean(address), staleTime: 60_000, refetchInterval: 60_000,
    initialData: () => {
      const browserCache = readCachedPoolDetail(address);
      if (browserCache) return browserCache.value;
      const normalized = address.toLowerCase();
      for (let page = 1; page <= 10; page += 1) {
        const cached = queryClient.getQueryData<RobinhoodPoolPage>(["robinhood-pools", page]);
        const match = cached?.pools.find((item) => item.address.toLowerCase() === normalized);
        if (match) return match;
      }
      const cachedArchive = queryClient.getQueryData<RobinhoodPoolPage>(["robinhood-pool-archive"]);
      const archivedMatch = cachedArchive?.pools.find((item) => item.address.toLowerCase() === normalized);
      if (archivedMatch) return archivedMatch;
      return undefined;
    },
    initialDataUpdatedAt: () => readCachedPoolDetail(address)?.savedAt
      ?? queryClient.getQueryState<RobinhoodPool>(["robinhood-pool", address])?.dataUpdatedAt,
  });
  useEffect(() => {
    if (!address || !rawPool?.priceUsd) return;
    const source = new EventSource(`/api/robinhood/pools/${encodeURIComponent(address)}/live`);
    const onPrice = (event: Event) => {
      try {
        const update = JSON.parse((event as MessageEvent<string>).data) as { priceUsd: number; timestamp: string };
        if (!Number.isFinite(update.priceUsd) || update.priceUsd <= 0) return;
        queryClient.setQueryData<RobinhoodPool>(["robinhood-pool", address], (current) => {
          if (!current) return current;
          const ratio = current.priceUsd && current.priceUsd > 0 ? update.priceUsd / current.priceUsd : 1;
          return { ...current, priceUsd: update.priceUsd, marketCapUsd: current.marketCapUsd == null ? null : current.marketCapUsd * ratio, fdvUsd: current.fdvUsd == null ? null : current.fdvUsd * ratio, dataUpdatedAt: update.timestamp };
        });
        queryClient.setQueriesData<RobinhoodPoolHistory>({ queryKey: ["robinhood-pool-history", address] }, (previous) => {
          if (!previous?.candles.length || (previous.currency && previous.currency !== "USD")) return previous;
          const candles = [...previous.candles];
          const last = candles[candles.length - 1];
          candles[candles.length - 1] = { ...last, high: Math.max(last.high, update.priceUsd), low: Math.min(last.low, update.priceUsd), close: update.priceUsd };
          return { ...previous, candles, updatedAt: update.timestamp };
        });
      } catch { /* Ignore malformed stream messages and keep the last market snapshot. */ }
    };
    source.addEventListener("price", onPrice);
    return () => { source.removeEventListener("price", onPrice); source.close(); };
  }, [address, rawPool?.priceUsd, queryClient]);
  const { data: tokenInfo, isLoading: isTokenInfoLoading, isError: tokenInfoError } = useQuery({
    queryKey: ["robinhood-token-info", rawPool?.baseToken.address],
    queryFn: () => api.robinhoodTokenInfo(rawPool!.baseToken.address),
    enabled: Boolean(rawPool?.baseToken.address), staleTime: 10 * 60_000,
    retry: (failureCount, queryError) => failureCount < 2 && queryError instanceof Error && "status" in queryError
      && [429, 500, 502, 503, 504].includes(Number(queryError.status)),
    retryDelay: (attempt, queryError) => {
      const retryAfterMs = queryError instanceof Error && "retryAfterMs" in queryError ? Number(queryError.retryAfterMs) : 0;
      return Math.max(retryAfterMs, Math.min(1_500 * (attempt + 1), 5_000));
    },
  });
  const mopaoListings = useQuery({ queryKey: ["mopao-listings"], queryFn: api.mopaoListings, staleTime: 30_000 });
  const adminListedAddresses = new Set((mopaoListings.data?.listings ?? []).map((listing) => listing.tokenAddress.toLowerCase()));
  const adminListing = mopaoListings.data?.listings.find((listing) => listing.tokenAddress.toLowerCase() === rawPool?.baseToken.address.toLowerCase());
  const pool = rawPool && adminListing ? { ...rawPool, baseToken: { ...rawPool.baseToken, name: adminListing.name, symbol: adminListing.symbol } } : rawPool;
  const projectLinks = [
    ...((tokenInfo?.websites ?? []).flatMap((site, index) => {
      const href = externalUrl(site);
      return href ? [{ label: index === 0 ? "Website" : `Website ${index + 1}`, href }] : [];
    })),
    ...[
      { label: "X", value: tokenInfo?.twitterHandle, host: "x.com" },
      { label: "Telegram", value: tokenInfo?.telegramHandle, host: "t.me" },
      { label: "Discord", value: tokenInfo?.discordUrl, host: "discord.gg" },
    ].flatMap(({ label, value, host }) => {
      const href = externalUrl(value, host);
      return href ? [{ label, href }] : [];
    }),
    ...[
      { label: "Website", href: adminListing?.website },
      { label: "X", href: adminListing?.xUrl },
      { label: "Telegram", href: adminListing?.telegramUrl },
    ].flatMap(({ label, href }) => href ? [{ label, href }] : []),
  ].filter((item, index, all) => all.findIndex((candidate) => candidate.label === item.label || candidate.href === item.href) === index);

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-[420px]" /></div>;
  if (!pool) return <div className="space-y-4"><Link to="/robinhood" className="inline-flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink"><ArrowLeft size={13} /> Robinhood Market</Link><Card><div className="text-[13px] text-ink-2">Could not load this Robinhood market. {error instanceof Error ? error.message : "Asset not found."} Checking again automatically.</div></Card></div>;

  const name = pool.baseToken.name ?? pool.baseToken.symbol ?? pool.name;
  const symbol = pool.baseToken.symbol ?? "Asset";

  return <div className="space-y-5">
    <Link to="/robinhood" className="inline-flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink"><ArrowLeft size={13} /> Robinhood Market</Link>
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
        {pool.baseToken.imageUrl ? <img src={pool.baseToken.imageUrl} alt="" className="h-12 w-12 rounded-full bg-surface-2" /> : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 font-mono text-[18px] text-ink-2">{symbol.slice(0, 1).toUpperCase()}</span>}
        <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2"><span className="font-mono">{symbol}</span><span className="pill bg-surface-2 px-2 py-0.5 text-[11px]">Robinhood Chain</span></div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h1 className="font-display break-words text-[28px] font-light leading-tight tracking-tight sm:text-[32px]">{name}</h1>
            {isMopaoListed(pool, adminListedAddresses) && <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-up/20 bg-up-dim px-1.5 py-0.5 text-[9px] font-medium leading-none tracking-wide text-up"><BadgeCheck size={10} aria-hidden="true" /> MOPAO Listed</span>}
          </div>
          <div className="mt-1 text-[12px] text-ink-3">{pool.baseToken.symbol ?? "—"} / {pool.quoteToken.symbol ?? "—"}</div>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="text-right">
          <div className="font-display text-[34px] font-medium leading-none tabular">{usd(pool.priceUsd)}</div>
          <div className="mt-1.5 flex justify-end gap-1.5">{pool.priceChange1hPct !== null && <Change value={pool.priceChange1hPct} chip className="text-[11px]" />}<Change value={pool.priceChange24hPct} chip className="text-[11px]" /></div>
          <div className="mt-1 font-mono text-[10.5px] text-ink-3">{pool.priceChange1hPct !== null ? "1h · " : ""}24h</div>
        </div>
      </div>
    </div>

    <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      {(pool.dataStatus || error) && <div role="status" className="flex min-w-0 items-start gap-1.5 text-[11px] leading-relaxed text-ink-3">
        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-3/60" />
        <span className="break-words">Last verified MOPAO snapshot{pool.dataUpdatedAt ? ` · ${new Date(pool.dataUpdatedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : ""}</span>
      </div>}
      <Link
        to={`/analyst?q=${encodeURIComponent(`Analyze ${name} (${symbol}) on Robinhood Chain. Use pool address ${pool.address} and token contract ${pool.baseToken.address}; report current price, 24h volume, liquidity, reported market cap and price change, clearly separating missing market cap from FDV.`)}`}
        className="inline-flex max-w-full shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface-1 px-3 py-1.5 text-[12px] text-ink-2 transition hover:border-up/30 hover:bg-surface-2 hover:text-ink"
      ><Sparkles size={13} /> Ask MOPAO about this market</Link>
    </div>

    <div className="grid items-start gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2"><PoolChart pool={pool} symbol={symbol} onSettled={handleChartSettled} /></div>
      <div className="order-2 lg:order-none lg:col-start-3 lg:row-start-1 lg:row-span-2"><TradePanel market={pool} /></div>
      <div className="order-3 lg:order-none lg:col-span-2 lg:col-start-1 lg:row-start-2"><RelatedMarkets market={pool} /></div>
    </div>

    <div className="space-y-4">
      <Card><CardTitle>Key stats</CardTitle><div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
        <Stat label="Market cap" value={displayedMarketCap(pool) == null ? "N/A" : usd(displayedMarketCap(pool), { compact: true })} sub={pool.marketCapUsd == null ? "Not provided in MOPAO market data" : "MOPAO Protocol market data"} />
        <Stat label="Volume 24h" value={usd(pool.volume24hUsd, { compact: true })} />
        <Stat label="Fully diluted" value={pool.fdvUsd == null ? "N/A" : usd(pool.fdvUsd, { compact: true })} />
        <Stat label="Liquidity" value={usd(pool.liquidityUsd, { compact: true })} />
        <Stat label="Price change 24h" value={pct(pool.priceChange24hPct)} />
      </div></Card>
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <RiskProfile address={pool.address} enabled={chartSettled && chartHasHistory} settled={chartSettled} />
        <Card className="h-full">
          <CardTitle right={<span className="inline-flex items-center gap-1 text-[10px] text-ink-3"><Globe2 size={11} /> Public profile</span>}>About</CardTitle>
          <div className="rounded-xl border border-line bg-surface-2/50 px-3.5 py-3">
            {tokenInfo?.description ? (
              <p className="scroll-thin max-h-36 overflow-y-auto whitespace-pre-line text-[12.5px] leading-relaxed text-ink-2">{tokenInfo.description}</p>
            ) : adminListing?.description ? (
              <p className="scroll-thin max-h-36 overflow-y-auto whitespace-pre-line text-[12.5px] leading-relaxed text-ink-2">{adminListing.description}</p>
            ) : isTokenInfoLoading ? (
              <div className="space-y-2" aria-live="polite">
                <p className="text-[12.5px] leading-relaxed text-ink-2">{name} ({symbol}) trades on Robinhood Chain in the {pool.baseToken.symbol ?? "—"} / {pool.quoteToken.symbol ?? "—"} market.</p>
                <p className="text-[11px] text-ink-3">Checking for a public project description and links…</p>
              </div>
            ) : tokenInfoError ? (
              <p className="text-[12px] leading-relaxed text-ink-3">The public token profile is temporarily unavailable. Market data above is still available from this pool.</p>
            ) : (
              <p className="text-[12px] leading-relaxed text-ink-3">No public project description is available for this token. Market data above is reported for its Robinhood Chain pool.</p>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {projectLinks.map(({ label, href }) => <a key={`${label}:${href}`} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] text-ink-2 transition hover:border-up/30 hover:text-ink">{label}</a>)}
          </div>
          {pool.createdAt && <div className="mt-3 text-[11px] text-ink-3">Pool created {new Date(pool.createdAt).toLocaleDateString()}</div>}
          <details className="mt-4 border-t border-line pt-3"><summary className="cursor-pointer text-[12px] text-ink-3 hover:text-ink-2">On-chain identifiers</summary><div className="mt-3 grid gap-3 sm:grid-cols-3"><Address label="Market address" address={pool.address} /><Address label={`Token · ${pool.baseToken.symbol ?? "Base"}`} address={pool.baseToken.address} /><Address label={`Token · ${pool.quoteToken.symbol ?? "Quote"}`} address={pool.quoteToken.address} /></div></details>
        </Card>
      </div>
      </div>
  </div>;
}
