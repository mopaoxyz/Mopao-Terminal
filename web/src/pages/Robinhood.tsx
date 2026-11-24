import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowUpDown, BadgeCheck, ChevronDown, Clock3, Search, Star, TrendingDown, TrendingUp } from "lucide-react";
import clsx from "clsx";
import { api, type RobinhoodPool } from "../lib/api";
import { pct, usd } from "../lib/format";
import { isMopaoListed } from "../lib/mopao-listing";
import { comparePoolObservations } from "../lib/pool-order";
import { Skeleton } from "../components/ui/Skeleton";
import { PageHeader } from "../components/ui/PageHeader";

type SortKey = "pair" | "price" | "change" | "liquidity" | "volume" | "marketCap" | "fdv";
type QuotePairFilter = "all" | "usdg" | "weth";
type MarketView = "all" | "new" | "listed" | "gainers" | "losers";
const NEW_LISTING_WINDOW_MS = 24 * 60 * 60 * 1000;
const ROBINHOOD_USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const ROBINHOOD_WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const MIN_POOL_LIQUIDITY_USD = 50_000;
const MIN_POOL_VOLUME_USD = 50_000;
const MIN_DISPLAY_CAP_USD = 250_000;
const MIN_NEW_LISTING_LIQUIDITY_USD = 5_000;
const MIN_NEW_LISTING_VOLUME_USD = 1_000;
const MIN_NEW_LISTING_CAP_USD = 25_000;
const STOCK_TICKERS = new Set(["AAPL", "AMZN", "AMD", "COIN", "GOOG", "GOOGL", "HOOD", "META", "MSFT", "MSTR", "NFLX", "NVDA", "PLTR", "TSLA"]);
const ROBINHOOD_POOL_PAGES = 10;
const WATCHLIST_KEY = "mopao.robinhoodWatchlist";
function readRobinhoodWatchlist(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(WATCHLIST_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string").map((value) => value.toLowerCase()) : [];
  } catch { return []; }
}
function readSavedRobinhoodPoolPage(page: number) {
  try {
    const raw = localStorage.getItem(`mopao-robinhood-pools-page-${page}`);
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as { network?: string; pools?: RobinhoodPool[]; page?: number; updatedAt?: string };
    if (!Array.isArray(saved.pools) || !saved.updatedAt) return undefined;
    return { network: saved.network ?? "robinhood", pools: saved.pools.map((pool) => ({ ...pool, dataStatus: "cached" as const, dataUpdatedAt: saved.updatedAt })), page, updatedAt: saved.updatedAt };
  } catch { return undefined; }
}
const displayCap = (pool: RobinhoodPool) => pool.marketCapUsd;
const valueFor = (pool: RobinhoodPool, key: SortKey): number | string => {
  if (key === "pair") return pool.name.toLowerCase();
  const values: Record<Exclude<SortKey, "pair">, number | null> = {
    price: pool.priceUsd, change: pool.priceChange24hPct, liquidity: pool.liquidityUsd,
    volume: pool.volume24hUsd, marketCap: displayCap(pool), fdv: pool.fdvUsd,
  };
  return values[key] ?? Number.NEGATIVE_INFINITY;
};
function SortHead({ label, column, sort, direction, onSort, className }: {
  label: string; column: SortKey; sort: SortKey; direction: 1 | -1; onSort: (key: SortKey) => void; className?: string;
}) {
  const active = sort === column;
  return <th aria-sort={active ? direction === 1 ? "ascending" : "descending" : "none"} className={clsx("px-3 py-2.5 text-[11px] font-medium uppercase tracking-wider text-ink-3", className)}>
    <button type="button" onClick={() => onSort(column)} className={clsx("inline-flex items-center gap-1 hover:text-ink", active && "text-ink")}>
      {label}<ArrowUpDown size={11} className={clsx(active ? "opacity-100" : "opacity-30", active && direction === 1 && "rotate-180")} />
    </button>
  </th>;
}
function PoolTrend({ pool, width = 96, height = 28 }: { pool: RobinhoodPool; width?: number; height?: number }) {
  const current = pool.priceUsd;
  const checkpoints: Array<[number, number | null]> = [
    [24, pool.priceChange24hPct], [6, pool.priceChange6hPct], [1, pool.priceChange1hPct],
    [0.5, pool.priceChange30mPct], [0.25, pool.priceChange15mPct], [1 / 12, pool.priceChange5mPct], [0, 0],
  ];
  const points = current && current > 0 ? checkpoints.flatMap(([hours, change]) => {
    if (change == null || change <= -100) return [];
    const price = hours === 0 ? current : current / (1 + change / 100);
    return Number.isFinite(price) && price > 0 ? [{ x: ((24 - hours) / 24) * width, price }] : [];
  }) : [];
  if (points.length < 2) return <div className="flex h-full items-center justify-end text-[11px] text-ink-3">—</div>;
  const min = Math.min(...points.map((point) => point.price));
  const max = Math.max(...points.map((point) => point.price));
  const span = max - min || max * 0.01 || 1;
  const coords = points.map(({ x, price }) => `${x.toFixed(1)},${(height - 2 - ((price - min) / span) * (height - 4)).toFixed(1)}`);
  const line = `M ${coords.join(" L ")}`;
  const area = `${line} L ${width},${height} L 0,${height} Z`;
  const rising = points.at(-1)!.price >= points[0].price;
  const color = rising ? "#4adea1" : "#f87171";
  return <div className="flex items-center justify-end" title="24h trend · derived from MOPAO market checkpoints">
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-label="Price trend over 24 hours" role="img">
      <path d={area} fill={color} fillOpacity="0.1" />
      <path d={line} fill="none" stroke={color} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  </div>;
}
function PoolIdentity({ pool, listedAddresses, watched, onWatch }: { pool: RobinhoodPool; listedAddresses: ReadonlySet<string>; watched: boolean; onWatch: () => void }) {
  return <div className="flex items-center gap-2.5">
    {pool.baseToken.imageUrl
      ? <img src={pool.baseToken.imageUrl} alt="" className="h-6 w-6 shrink-0 rounded-full bg-surface-2" loading="lazy" />
      : <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 font-mono text-[10px] text-ink-2">{(pool.baseToken.symbol ?? pool.name).slice(0, 1).toUpperCase()}</span>}
    <div className="flex min-w-0 items-center gap-2">
      <Link to={`/robinhood/pool/${encodeURIComponent(pool.address)}`} className="min-w-0 truncate text-left hover:text-gold">
        <span className="text-[13px] font-medium">{pool.baseToken.name ?? pool.baseToken.symbol ?? pool.name}</span>
        <span className="ml-2 text-[12px] text-ink-3">{pool.baseToken.symbol ?? "—"} / {pool.quoteToken.symbol ?? "—"}</span>
      </Link>
      {isMopaoListed(pool, listedAddresses) && <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-up/20 bg-up-dim px-1.5 py-0.5 text-[9px] font-medium leading-none tracking-wide text-up">
        <BadgeCheck size={10} aria-hidden="true" /> MOPAO Listed
      </span>}
    </div>
    <button type="button" onClick={onWatch} aria-label={watched ? `Remove ${pool.baseToken.symbol ?? pool.name} from watchlist` : `Add ${pool.baseToken.symbol ?? pool.name} to watchlist`} title={watched ? "Remove from Watchlist" : "Add to Watchlist"} className={clsx("ml-auto shrink-0 rounded-md p-1.5", watched ? "text-gold" : "text-ink-3 hover:text-ink") }><Star size={14} fill={watched ? "currentColor" : "none"} /></button>
  </div>;
}

export default function Robinhood() {
  const pagesToLoad = ROBINHOOD_POOL_PAGES;
  const [marketView, setMarketView] = useState<MarketView>("all");
  const [watchlist, setWatchlist] = useState<string[]>(readRobinhoodWatchlist);
  const poolQueries = useQueries({
    queries: Array.from({ length: pagesToLoad }, (_, index) => {
      const page = index + 1;
      return {
        queryKey: ["robinhood-pools", page],
        queryFn: async () => {
          const result = await api.robinhoodPools(page);
          try { localStorage.setItem(`mopao-robinhood-pools-page-${page}`, JSON.stringify(result)); } catch { /* Keep the live result when storage is full or unavailable. */ }
          return result;
        },
        initialData: () => readSavedRobinhoodPoolPage(page),
        initialDataUpdatedAt: () => {
          const saved = readSavedRobinhoodPoolPage(page);
          return saved ? Date.parse(saved.updatedAt) : undefined;
        },
        staleTime: index === 0 ? 60_000 : 6 * 60 * 60_000, gcTime: 7 * 24 * 60 * 60_000,
        refetchInterval: index === 0 ? 60_000 : (query: { state: { status: string } }) => query.state.status === "error" ? 60_000 : false,
        retry: (failureCount: number, error: unknown) => failureCount < 2 && error instanceof Error && "status" in error && [429, 502].includes(Number(error.status)),
        retryDelay: (attempt: number, error: unknown) => error instanceof Error && "retryAfterMs" in error && Number(error.retryAfterMs) > 0
          ? Number(error.retryAfterMs)
          : Math.min(2_000 * (attempt + 1), 8_000),
      };
    }),
  });
  const newPoolsQuery = useQuery({
    queryKey: ["robinhood-new-pools", 1], queryFn: () => api.robinhoodNewPools(1),
    enabled: true, staleTime: 60_000, gcTime: 30 * 60_000,
    // Keep discovering new Robinhood Chain pools while the market page is open.
    refetchInterval: 5 * 60_000,
  });
  const archiveQuery = useQuery({
    queryKey: ["robinhood-pool-archive"], queryFn: api.robinhoodPoolArchive,
    staleTime: 30_000, gcTime: 30 * 60_000, refetchInterval: 60_000,
  });
  const mopaoListingsQuery = useQuery({ queryKey: ["mopao-listings"], queryFn: api.mopaoListings, staleTime: 30_000, refetchInterval: 60_000 });
  const data = poolQueries[0]?.data;
  const marketPools = useMemo(() => {
    const latestByPool = new Map<string, RobinhoodPool>();
    const archiveByAddress = new Map((archiveQuery.data?.pools ?? []).map((pool) => [pool.address.toLowerCase(), pool]));
    const archivedAddresses = new Set(archiveByAddress.keys());
    const pagePools = poolQueries.flatMap((query) => query.data?.pools ?? []).filter((pool) => pool.dataStatus !== "cached" || !archiveQuery.data || archivedAddresses.has(pool.address.toLowerCase()));
    for (const pool of [...(archiveQuery.data?.pools ?? []), ...pagePools, ...(newPoolsQuery.data?.pools ?? [])]) {
      const key = pool.address.toLowerCase();
      const archived = archiveByAddress.get(key);
      const candidate = archived ? { ...pool, discoveredAt: archived.discoveredAt, dataStatus: "archived" as const } : pool;
      const previous = latestByPool.get(key);
      const freshness = (item: RobinhoodPool) => item.dataStatus === "cached" ? 2 : item.dataStatus === "archived" ? 1 : 0;
      const observedAt = (pool: RobinhoodPool) => Date.parse(pool.dataUpdatedAt ?? "") || 0;
      if (!previous || observedAt(candidate) > observedAt(previous) || (observedAt(candidate) === observedAt(previous) && freshness(candidate) < freshness(previous))) latestByPool.set(key, candidate);
      else if (archived && !previous.discoveredAt) latestByPool.set(key, { ...previous, discoveredAt: archived.discoveredAt, dataStatus: "archived" });
    }
    return [...latestByPool.values()];
  }, [archiveQuery.data, marketView, newPoolsQuery.data, poolQueries]);
  const listedMetadata = useMemo(() => new Map((mopaoListingsQuery.data?.listings ?? []).map((listing) => [listing.tokenAddress.toLowerCase(), listing])), [mopaoListingsQuery.data]);
  const listedAddresses = useMemo(() => new Set(listedMetadata.keys()), [listedMetadata]);
  const liveListedPoolAddresses = useMemo(() => new Set(marketPools.map((pool) => pool.address.toLowerCase())), [marketPools]);
  const allPools = useMemo(() => {
    const listedTokenAddresses = new Set(listedMetadata.keys());
    const livePools = marketPools
      .filter((pool) => !listedTokenAddresses.has(pool.baseToken.address.toLowerCase())
        || listedMetadata.get(pool.baseToken.address.toLowerCase())?.poolAddress.toLowerCase() === pool.address.toLowerCase())
      .map((pool) => {
        const listing = listedMetadata.get(pool.baseToken.address.toLowerCase());
        return listing ? { ...pool, baseToken: { ...pool.baseToken, name: listing.name, symbol: listing.symbol } } : pool;
      });
    const cachedListedPools = (mopaoListingsQuery.data?.listings ?? []).filter((listing) => !liveListedPoolAddresses.has(listing.poolAddress.toLowerCase())).map((listing) => ({
      ...listing.pool,
      baseToken: { ...listing.pool.baseToken, address: listing.tokenAddress, name: listing.name, symbol: listing.symbol },
      dataStatus: "mopao-snapshot" as const,
      dataUpdatedAt: listing.listedAt,
    }));
    return [...livePools, ...cachedListedPools];
  }, [liveListedPoolAddresses, listedMetadata, marketPools, mopaoListingsQuery.data]);
  const hasSavedMarketData = Boolean(archiveQuery.data?.pools.length || mopaoListingsQuery.data?.listings.length);
  const isLoading = marketView === "new"
    ? !newPoolsQuery.data && newPoolsQuery.isLoading && !mopaoListingsQuery.data
    : !data && !hasSavedMarketData && (poolQueries[0]?.isLoading ?? true);
  const error = marketView === "new" ? newPoolsQuery.error : poolQueries[0]?.error;
  const isFetching = poolQueries.some((query) => query.isFetching) || newPoolsQuery.isFetching;
  const loadedPages = poolQueries.filter((query) => query.data).length;
  const failedPages = marketView === "new" ? 0 : poolQueries.filter((query) => query.isError && !query.data).length;
  const rateLimited = poolQueries.some((query) => query.isError && query.error instanceof Error && "status" in query.error && Number(query.error.status) === 429);
  const [search, setSearch] = useState("");
  const [quotePairFilter, setQuotePairFilter] = useState<QuotePairFilter>("all");
  const [pairMenuOpen, setPairMenuOpen] = useState(false);
  const pairMenuRef = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<SortKey>("volume");
  const [direction, setDirection] = useState<1 | -1>(-1);
  const [sortOverride, setSortOverride] = useState(false);

  const toggleWatch = (address: string) => {
    const key = address.toLowerCase();
    setWatchlist((current) => {
      const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
      try { localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next)); } catch { /* Browser storage is optional; live market remains usable. */ }
      return next;
    });
  };

  useEffect(() => {
    if (!pairMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!pairMenuRef.current?.contains(event.target as Node)) setPairMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPairMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [pairMenuOpen]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const now = Date.now();
    const listingDateFor = (pool: RobinhoodPool) => listedMetadata.get(pool.baseToken.address.toLowerCase())?.listedAt;
    const newestDateFor = (pool: RobinhoodPool) => {
      const firstListed = listingDateFor(pool);
      const date = firstListed ?? pool.discoveredAt ?? pool.createdAt;
      return date ? Date.parse(date) : Number.NEGATIVE_INFINITY;
    };
    const bestPoolByToken = new Map<string, RobinhoodPool>();
    for (const pool of [...allPools].sort((a, b) => comparePoolObservations(a,b,now))) {
      const selectedQuoteAddress = quotePairFilter === "usdg" ? ROBINHOOD_USDG : quotePairFilter === "weth" ? ROBINHOOD_WETH : null;
      const quoteAddress = pool.quoteToken.address.toLowerCase();
      const nativeEthQuote = ["0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", "0x0000000000000000000000000000000000000000"].includes(quoteAddress)
        && ["ETH", "WETH"].includes((pool.quoteToken.symbol ?? "").toUpperCase());
      if (selectedQuoteAddress && quoteAddress !== selectedQuoteAddress && !(quotePairFilter === "weth" && nativeEthQuote)) continue;
      if (pool.baseToken.isTokenizedStock || pool.quoteToken.isTokenizedStock) continue;
      if (STOCK_TICKERS.has((pool.baseToken.symbol ?? "").toUpperCase()) || STOCK_TICKERS.has((pool.quoteToken.symbol ?? "").toUpperCase())) continue;
      const curated = listedMetadata.has(pool.baseToken.address.toLowerCase()) || isMopaoListed(pool);
      const retained = pool.dataStatus === "archived";
      const cap = displayCap(pool);
      // Never show an unpriced pool as a market listing. New pools can be early,
      // but MOPAO still requires a reported market cap before exposing one.
      // New listings are an early discovery feed. A freshly created pool rarely
      // has enough liquidity, volume, or reported cap to pass the main market's
      // quality screen, so applying that screen here made the tab look empty.
      // The main market keeps the stricter thresholds.
      if (marketView === "new") {
        if (!curated && (cap == null || cap <= 0)) continue;
        // The discovery tab intentionally excludes raw factory spam and pools
        // without real trading. These thresholds are lower than the mature
        // market, while still rejecting zero-liquidity dev-farmer launches.
        if (!curated && (pool.liquidityUsd == null || pool.liquidityUsd < MIN_NEW_LISTING_LIQUIDITY_USD)) continue;
        if (!curated && (pool.volume24hUsd == null || pool.volume24hUsd < MIN_NEW_LISTING_VOLUME_USD)) continue;
        if (!curated && (cap == null || cap < MIN_NEW_LISTING_CAP_USD)) continue;
      } else {
        // Keep archived markets listed if market-cap data is missing; the
        // archive removes only zero-liquidity pools and confirmed extreme drops.
        if (!curated && !retained && (cap == null || cap <= 0)) continue;
        if (!curated && !retained && (pool.liquidityUsd == null || pool.liquidityUsd < MIN_POOL_LIQUIDITY_USD)) continue;
        if (!curated && !retained && (pool.volume24hUsd == null || pool.volume24hUsd < MIN_POOL_VOLUME_USD)) continue;
        if (!curated && !retained && (cap == null || cap < MIN_DISPLAY_CAP_USD)) continue;
      }
      const address = pool.baseToken.address.toLowerCase();
      if (!address || address === "0x0000000000000000000000000000000000000000" || bestPoolByToken.has(address)) continue;
      bestPoolByToken.set(address, pool);
    }
    return [...bestPoolByToken.values()].filter((pool) => {
      const curatedListed = isMopaoListed(pool, listedAddresses);
      if (marketView === "listed" && !curatedListed) return false;
      if (marketView === "gainers" && !curatedListed && !(pool.priceChange24hPct != null && pool.priceChange24hPct > 0)) return false;
      if (marketView === "losers" && !curatedListed && !(pool.priceChange24hPct != null && pool.priceChange24hPct < 0)) return false;
      if (marketView === "new") {
        const addedAt = newestDateFor(pool);
        if (!Number.isFinite(addedAt) || now - addedAt < 0 || now - addedAt > NEW_LISTING_WINDOW_MS) return false;
      }
      return !needle || [pool.name, pool.baseToken.name, pool.baseToken.symbol, pool.quoteToken.name, pool.quoteToken.symbol, pool.address, pool.baseToken.address, pool.quoteToken.address]
        .some((part) => part?.toLowerCase().includes(needle));
    }).sort((a, b) => {
      const mopaoAddress = "0x68f451f49cac0bddf5d0a05f46242d044aa95d2a";
      const pinnedDelta = Number(b.baseToken.address.toLowerCase() === mopaoAddress) - Number(a.baseToken.address.toLowerCase() === mopaoAddress);
      if (pinnedDelta) return pinnedDelta;
      const watchDelta = Number(watchlist.includes(b.address.toLowerCase())) - Number(watchlist.includes(a.address.toLowerCase()));
      if (watchDelta) return watchDelta;
      if (!sortOverride && marketView === "new") return newestDateFor(b) - newestDateFor(a);
      if (!sortOverride && (marketView === "gainers" || marketView === "losers")) {
        const matchesView = (pool: RobinhoodPool) => marketView === "gainers"
          ? (pool.priceChange24hPct ?? 0) > 0
          : (pool.priceChange24hPct ?? 0) < 0;
        const aMatches = matchesView(a); const bMatches = matchesView(b);
        if (aMatches !== bMatches) return aMatches ? -1 : 1;
        return marketView === "gainers"
          ? (b.priceChange24hPct ?? 0) - (a.priceChange24hPct ?? 0)
          : (a.priceChange24hPct ?? 0) - (b.priceChange24hPct ?? 0);
      }
      const left = valueFor(a, sort); const right = valueFor(b, sort);
      return (typeof left === "string" && typeof right === "string" ? left.localeCompare(right) : Number(left) - Number(right)) * direction;
    });
  }, [allPools, quotePairFilter, search, sort, direction, sortOverride, listedMetadata, listedAddresses, marketView, watchlist]);

  const onSort = (key: SortKey) => {
    setSortOverride(true);
    if (key === sort) setDirection((current) => current === 1 ? -1 : 1);
    else { setSort(key); setDirection(key === "pair" ? 1 : -1); }
  };
  const selectMarketView = (view: MarketView) => {
    setMarketView(view);
    setSortOverride(false);
    if (view === "gainers") { setSort("change"); setDirection(-1); }
    else if (view === "losers") { setSort("change"); setDirection(1); }
    else if (view === "new") { setSort("pair"); setDirection(1); }
    else { setSort("volume"); setDirection(-1); }
  };
  const marketViews: Array<{ id: MarketView; label: string; icon?: typeof Clock3; detail: string }> = [
    { id: "all", label: "All Market", detail: "Robinhood Chain markets screened by MOPAO." },
    { id: "new", label: "New Listing", icon: Clock3, detail: "Pools added to the MOPAO feed in the last 24 hours; then retained in All Market while liquidity remains." },
    { id: "listed", label: "MOPAO Listed", icon: BadgeCheck, detail: "Projects selected for the MOPAO Listed directory." },
    { id: "gainers", label: "Top Gainers", icon: TrendingUp, detail: "Positive 24h price changes, ranked highest first." },
    { id: "losers", label: "Top Losers", icon: TrendingDown, detail: "Negative 24h price changes, ranked lowest first." },
  ];

  return <div className="space-y-5">
    <PageHeader
      className="market-page-header"
      eyebrow="ROBINHOOD CHAIN · MARKET EXPLORER"
      title="Market Explorer"
      description={<>Explore tokens and live activity across Robinhood Chain.</>}
    />

    <div className="market-workspace">
    <div className="market-control-rail">
      <div className="market-control-tabs robinhood-market-tabs scrollbar-invisible" data-tour="robinhood-market-views" role="tablist" aria-label="Market views">
        {marketViews.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={marketView === id} onClick={() => selectMarketView(id)} className={clsx("market-rail-tab inline-flex items-center gap-1.5 px-3 py-2 text-[11px] transition", marketView === id ? "is-active" : "text-ink-3 hover:text-ink-2")}>
            {Icon && <Icon size={12} aria-hidden="true" />}{label}
        </button>)}
      </div>
      <div className="market-control-tools">
      <label className="control-shell flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-line bg-bg-2 px-3 py-2.5 transition hover:border-line-2 focus-within:border-up/40 focus-within:ring-2 focus-within:ring-up/10 sm:flex-initial">
        <Search size={15} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-ink-3" />
        <input type="text" aria-label="Search pair or contract address" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search pair or contract address" className="embedded-control min-w-0 flex-1 bg-transparent text-[12px] placeholder:text-ink-3 focus:outline-none sm:w-[230px] sm:flex-initial" />
      </label>
      <div ref={pairMenuRef} className="relative">
        <button type="button" aria-label="Filter by quote pair" aria-haspopup="listbox" aria-expanded={pairMenuOpen} onClick={() => setPairMenuOpen((open) => !open)} className="market-rail-tab inline-flex items-center gap-2 px-2.5 py-2 text-[12px] text-ink-2 transition hover:text-ink">
          <span className="text-ink-3">Pair</span>
          <span className="text-ink">{{ all: "All Pairs", usdg: "USDG", weth: "WETH" }[quotePairFilter]}</span>
          <ChevronDown size={12} aria-hidden="true" className={clsx("text-ink-3 transition-transform", pairMenuOpen && "rotate-180")} />
        </button>
        {pairMenuOpen && <div role="listbox" aria-label="Quote pair" className="absolute right-0 top-[calc(100%+6px)] z-30 min-w-[148px] overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-xl">
          {([{ id: "all", label: "All Pairs" }, { id: "usdg", label: "USDG" }, { id: "weth", label: "WETH" }] as const).map((item) => <button key={item.id} type="button" role="option" aria-selected={quotePairFilter === item.id} onClick={() => { setQuotePairFilter(item.id); setPairMenuOpen(false); }} className={clsx("flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[12px] transition hover:bg-surface-2", quotePairFilter === item.id ? "bg-surface-2 text-ink" : "text-ink-2")}>{item.label}{quotePairFilter === item.id && <span className="text-up">✓</span>}</button>)}
        </div>}
      </div>
      </div>
    </div>

    {error && !rows.length && <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[13px] text-ink-2">
      <span><span className="font-medium">Robinhood markets are reconnecting.</span> MOPAO is retrying automatically.</span>
    </div>}
    {!error && failedPages > 0 && !isFetching && !rows.length && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[13px] text-ink-2">
      <span>{rateLimited ? "Robinhood market feed is busy." : "Robinhood market data is reconnecting."} MOPAO will retry automatically.</span>
    </div>}

    <div className="space-y-2 sm:hidden">
      {isLoading && Array.from({ length: 7 }, (_, index) => <Skeleton key={index} className="h-[76px]" />)}
      {rows.map((pool) => <div key={`${pool.address}:${pool.baseToken.address}:${pool.quoteToken.address}`} className="glass overflow-hidden rounded-2xl border border-line">
        <Link to={`/robinhood/pool/${encodeURIComponent(pool.address)}`} className="flex w-full min-w-0 items-center gap-3 p-3.5 text-left">
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 font-mono text-[12px] font-medium text-ink-2 shadow-sm">
            {(pool.baseToken.symbol ?? pool.baseToken.name ?? pool.name).slice(0, 1).toUpperCase()}
            {pool.baseToken.imageUrl && <img src={pool.baseToken.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold tracking-tight">{pool.baseToken.name ?? pool.name} <span className="font-medium text-ink-3">{pool.baseToken.symbol ?? ""}</span></div>
            {isMopaoListed(pool, listedAddresses) && <span className="mt-0.5 inline-flex items-center gap-1 text-[9px] font-medium text-up"><BadgeCheck size={10} /> MOPAO Listed</span>}
            <div className="mt-1 truncate text-[10.5px] text-ink-3">{pool.baseToken.symbol ?? "—"} <span className="px-0.5 text-ink-3/60">/</span> {pool.quoteToken.symbol ?? "—"}</div>
          </div>
          <div className="shrink-0 rounded-xl bg-surface-2/60 px-2 py-1.5">
            <PoolTrend pool={pool} width={48} height={20} />
          </div>
          <div className="shrink-0 text-right"><div className="font-mono text-[12.5px] font-medium tabular">{usd(pool.priceUsd)}</div><ChangeText value={pool.priceChange24hPct} /></div>
        </Link>
        <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-center border-t border-line px-3.5 py-2 text-[10px] text-ink-3"><span>Vol <span className="font-mono text-ink-2">{usd(pool.volume24hUsd, { compact: true })}</span></span><span className="text-center">Liquidity <span className="font-mono text-ink-2">{usd(pool.liquidityUsd, { compact: true })}</span></span><span className="text-right">MC <span className="font-mono text-ink-2"><MarketCapValue pool={pool} compact /></span></span><button type="button" onClick={() => toggleWatch(pool.address)} aria-label={watchlist.includes(pool.address.toLowerCase()) ? "Remove from Watchlist" : "Add to Watchlist"} className={clsx("ml-2 p-1", watchlist.includes(pool.address.toLowerCase()) ? "text-gold" : "text-ink-3")}><Star size={13} fill={watchlist.includes(pool.address.toLowerCase()) ? "currentColor" : "none"} /></button></div>
      </div>)}
      {marketView !== "new" && loadedPages < pagesToLoad && <div role="status" className="glass px-3 py-2 text-center text-[11px] text-ink-3">Loading all market pages automatically · {loadedPages}/{pagesToLoad}</div>}
      {!isLoading && !error && rows.length === 0 && <div className="glass px-4 py-10 text-center text-[13px] text-ink-3">{allPools.length ? "No markets match this search or view." : "No Robinhood Chain pools were returned."}</div>}
      {error && !rows.length && !isLoading && <div className="glass px-4 py-10 text-center text-[13px] text-ink-3">Robinhood markets are reconnecting. MOPAO will retry automatically.</div>}
    </div>

    <div className="market-results glass hidden overflow-hidden p-0 sm:block">
      <div className="scroll-thin overflow-x-auto"><table className="w-full min-w-[1160px] border-collapse">
        <thead className="border-b border-line"><tr>
          <th className="w-12 px-3 py-2.5 text-left text-[11px] font-medium uppercase tracking-wider text-ink-3">#</th>
          <th className="px-3 py-2.5 text-left text-[11px] font-medium uppercase tracking-wider text-ink-3">Pool</th>
          <SortHead label="Price USD" column="price" sort={sort} direction={direction} onSort={onSort} className="text-right" />
          <SortHead label="24H" column="change" sort={sort} direction={direction} onSort={onSort} className="text-right" />
          <th className="px-3 py-2.5 text-right text-[11px] font-medium uppercase tracking-wider text-ink-3">6H</th>
          <th className="px-3 py-2.5 text-right text-[11px] font-medium uppercase tracking-wider text-ink-3">Market Cap</th>
          <th className="px-3 py-2.5 text-right text-[11px] font-medium uppercase tracking-wider text-ink-3">Volume 24H</th>
          <SortHead label="Liquidity" column="liquidity" sort={sort} direction={direction} onSort={onSort} className="text-right" />
          <SortHead label="FDV" column="fdv" sort={sort} direction={direction} onSort={onSort} className="text-right" />
          <th className="px-3 py-2.5 text-right text-[11px] font-medium uppercase tracking-wider text-ink-3">Trend 24H</th>
        </tr></thead>
        <tbody>
          {isLoading && Array.from({ length: 10 }, (_, index) => <tr key={index}><td colSpan={10} className="px-3 py-2"><Skeleton className="h-8" /></td></tr>)}
          {rows.map((pool, index) => <FragmentRow key={`${pool.address}:${pool.baseToken.address}:${pool.quoteToken.address}`} pool={pool} rank={index + 1} listedAddresses={listedAddresses} watched={watchlist.includes(pool.address.toLowerCase())} onWatch={() => toggleWatch(pool.address)} />)}
          {marketView !== "new" && loadedPages < pagesToLoad && data && <tr><td colSpan={10} className="px-3 py-4 text-center text-[12px] text-ink-3">Loading all market pages automatically · {loadedPages}/{pagesToLoad}</td></tr>}
          {!isLoading && !error && rows.length === 0 && <tr><td colSpan={10} className="px-3 py-12 text-center text-[13px] text-ink-3">{allPools.length ? "No markets match this search or view." : "No Robinhood Chain pools were returned."}</td></tr>}
          {error && !rows.length && !isLoading && <tr><td colSpan={10} className="px-3 py-10 text-center text-[13px] text-ink-3">Robinhood markets are reconnecting. MOPAO will retry automatically.</td></tr>}
        </tbody>
      </table></div>
    </div>
    <div className="flex items-center justify-end gap-2">
          {marketView !== "new" && loadedPages < pagesToLoad && <span className="text-[11px] text-ink-3">Loading all market pages automatically…</span>}
    </div>
    </div>
  </div>;
}

function ChangeText({ value }: { value: number | null }) {
  return <div className={clsx("text-[11px]", value == null ? "text-ink-3" : value > 0 ? "text-up" : value < 0 ? "text-down" : "text-ink-3")}>{pct(value)}</div>;
}
function MarketCapValue({ pool, compact = false }: { pool: RobinhoodPool; compact?: boolean }) {
  const value = displayCap(pool);
  if (value == null) return <span title="MOPAO market data does not include market cap for this asset" className="font-sans text-[10px] tracking-wide text-ink-3">N/A</span>;
  return <span title="Market cap in MOPAO market data">{usd(value, { compact })}</span>;
}
function FragmentRow({ pool, rank, listedAddresses, watched, onWatch }: { pool: RobinhoodPool; rank: number; listedAddresses: ReadonlySet<string>; watched: boolean; onWatch: () => void }) {
  return <>
    <tr className="group border-b border-line last:border-0 hover:bg-surface-2">
      <td className="px-3 py-2.5 font-mono text-[12px] text-ink-3">{rank}</td>
      <td className="px-3 py-2.5"><PoolIdentity pool={pool} listedAddresses={listedAddresses} watched={watched} onWatch={onWatch} /></td>
      <td className="px-3 py-2.5 text-right font-mono text-[12.5px]">{usd(pool.priceUsd)}</td>
      <td className="px-3 py-2.5 text-right"><ChangeText value={pool.priceChange24hPct} /></td>
      <td className="px-3 py-2.5 text-right"><ChangeText value={pool.priceChange6hPct} /></td>
      <td className="px-3 py-2.5 text-right font-mono text-[12.5px] text-ink-2"><MarketCapValue pool={pool} compact /></td>
      <td className="px-3 py-2.5 text-right font-mono text-[12.5px] text-ink-2">{usd(pool.volume24hUsd, { compact: true })}</td>
      <td className="px-3 py-2.5 text-right font-mono text-[12.5px] text-ink-2">{usd(pool.liquidityUsd, { compact: true })}</td>
      <td className="px-3 py-2.5 text-right font-mono text-[12.5px] text-ink-2">{usd(pool.fdvUsd, { compact: true })}</td>
      <td className="px-3 py-2.5"><div className="ml-auto w-[96px]"><PoolTrend pool={pool} /></div></td>
    </tr>
  </>;
}
