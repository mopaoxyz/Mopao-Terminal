import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChartLines, type ChartApi } from "./PerpsChartLines";
import { CandlestickSeries, ColorType, createChart, HistogramSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { ChevronDown, Droplet, Flame, Search, Star, X } from "lucide-react";
import { BARS, readBook, readCandles, readFunding, readMarkets, readTrades, SECONDS, watchTrades, type Bar, type Candle, type Category, type Level, type Market } from "../lib/lighter";
import { logoSources } from "../lib/lighter-logos";
import { Positions, Ticket, useTrading } from "./PerpsTrade";
import "./perps.css";

const TABS = ["★", "All", "Crypto", "Stocks", "Commodities"] as const;
const SORTS = ["Volume", "Gainers", "Losers"] as const;
const STARS_KEY = "mopao.perps.stars";
const readStars = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STARS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
/** Commodities have no company logo, so they get their element symbol or an icon. */
const COMMODITY_MARKS: Record<string, string | typeof Flame> = { XAU: "Au", XAG: "Ag", SLV: "Ag", WTI: Droplet, BRENTOIL: Droplet, USO: Droplet, NATGAS: Flame };

const money = (value: number) =>
  value >= 1e9 ? `$${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `$${(value / 1e6).toFixed(2)}M` : value >= 1e3 ? `$${(value / 1e3).toFixed(1)}K` : `$${value.toFixed(0)}`;
const price = (value: number, decimals: number) => value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const percent = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;

function Coin({ market, size = 34 }: { market: Market; size?: number }) {
  const sources = logoSources(market);
  const [failed, setFailed] = useState({ id: market.id, count: 0 });
  const index = failed.id === market.id ? failed.count : 0;
  const Mark = COMMODITY_MARKS[market.symbol];
  return (
    <span className={`pp-coin is-${market.category.toLowerCase()}${index < sources.length ? " has-logo" : ""}`} style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden="true">
      {index < sources.length ? <img key={sources[index]} src={sources[index]} alt="" loading="lazy" onError={() => setFailed({ id: market.id, count: index + 1 })} />
        : typeof Mark === "string" ? Mark : Mark ? <Mark size={size * 0.52} /> : market.symbol.slice(0, 2)}
    </span>
  );
}

function Chart({ market, bar, trading }: { market: Market; bar: Bar; trading: ReturnType<typeof useTrading> }) {
  const [api, setApi] = useState<ChartApi | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<{ candles: ISeriesApi<"Candlestick">; volume: ISeriesApi<"Histogram"> } | null>(null);
  const fitted = useRef("");
  /** The newest candle, which live trades keep moving between refreshes. */
  const latest = useRef<Candle | null>(null);
  const query = useQuery({ queryKey: ["perps-candles", market.id, bar], queryFn: () => readCandles(market.id, bar), refetchInterval: 10_000 });

  useEffect(() => {
    const dark = document.documentElement.dataset.theme === "dark";
    const created = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#8b8b95" : "#97836a", fontSize: 11 },
      grid: { vertLines: { color: dark ? "rgba(255,255,255,.04)" : "rgba(190,135,55,.08)" }, horzLines: { color: dark ? "rgba(255,255,255,.055)" : "rgba(190,135,55,.11)" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.24 } },
      timeScale: { borderVisible: false, timeVisible: true },
    });
    const candles = created.addSeries(CandlestickSeries, { upColor: "#3ddc97", downColor: "#ff6b6b", wickUpColor: "#3ddc97", wickDownColor: "#ff6b6b", borderVisible: false });
    const volume = created.addSeries(HistogramSeries, { priceScaleId: "volume", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    created.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
    chart.current = created;
    series.current = { candles, volume };
    setApi({ chart: created, candles, box: box.current! });
    return () => { setApi(null); chart.current = null; series.current = null; created.remove(); };
  }, []);

  useEffect(() => {
    const target = series.current;
    if (!target) return;
    const rows = query.data ?? [];
    latest.current = rows.at(-1) ?? null;
    const step = 10 ** -market.priceDecimals;
    target.candles.applyOptions({ priceFormat: { type: "price", precision: market.priceDecimals, minMove: step } });
    target.candles.setData(rows.map((c) => ({ time: (c.t / 1000) as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c })));
    target.volume.setData(rows.map((c) => ({ time: (c.t / 1000) as UTCTimestamp, value: c.v, color: c.c >= c.o ? "rgba(61,220,151,.28)" : "rgba(255,107,107,.28)" })));
    // Fit once per market and timeframe, so a refresh never undoes the visitor's zoom.
    const key = `${market.id}:${bar}`;
    if (rows.length && fitted.current !== key) {
      chart.current?.timeScale().setVisibleLogicalRange({ from: rows.length - (window.innerWidth < 700 ? 60 : 120), to: rows.length + 4 });
      fitted.current = key;
    }
  }, [query.data, market.id, market.priceDecimals, bar]);

  useEffect(() => {
    const length = SECONDS[bar] * 1000;
    return watchTrades(market.id, (price, time) => {
      const last = latest.current;
      const start = Math.floor(time / length) * length;
      if (!last || !price || start < last.t) return;
      const next = start > last.t
        ? { t: start, o: last.c, h: Math.max(last.c, price), l: Math.min(last.c, price), c: price, v: 0 }
        : { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price };
      latest.current = next;
      series.current?.candles.update({ time: (next.t / 1000) as UTCTimestamp, open: next.o, high: next.h, low: next.l, close: next.c });
    });
  }, [market.id, bar]);

  return (
    <div className="pp-chart">
      <div ref={box} className="pp-chart-canvas" />
      {api && <ChartLines api={api} market={market} trading={trading} />}
      {!query.data?.length && <span className="pp-chart-note">{query.isError ? "Chart is unavailable right now" : "Loading chart…"}</span>}
    </div>
  );
}

function Depth({ market }: { market: Market }) {
  const [view, setView] = useState<"book" | "trades">("book");
  return (
    <section className="pp-card pp-book">
      <div className="pp-switch">
        <button type="button" aria-pressed={view === "book"} onClick={() => setView("book")}>Order Book</button>
        <button type="button" aria-pressed={view === "trades"} onClick={() => setView("trades")}>Trades</button>
      </div>
      {view === "book" ? <OrderBook market={market} /> : <Trades market={market} />}
    </section>
  );
}

/** Each level with the value of everything from the best price down to it. */
const stack = (levels: Level[]) => {
  let total = 0;
  return levels.map((l) => ({ price: l.price, value: l.price * l.size, total: (total += l.price * l.size) }));
};
/** How many levels each side of the book shows. The panel clips what does not fit. */
const DEPTH = 20;

function OrderBook({ market }: { market: Market }) {
  const query = useQuery({ queryKey: ["perps-book", market.id], queryFn: () => readBook(market.id), refetchInterval: 3_000 });
  if (!query.data) return <p className="pp-muted">{query.isError ? "Order book is unavailable" : "Loading…"}</p>;
  const asks = stack(query.data.asks.slice(0, DEPTH));
  const bids = stack(query.data.bids.slice(0, DEPTH));
  const sell = asks.at(-1)?.total ?? 0;
  const buy = bids.at(-1)?.total ?? 0;
  const deepest = Math.max(1e-9, sell, buy);
  const share = buy + sell > 0 ? Math.round((buy / (buy + sell)) * 100) : 50;
  const best = asks[0] && bids[0] ? { mid: (asks[0].price + bids[0].price) / 2, spread: ((asks[0].price - bids[0].price) / asks[0].price) * 100 } : null;
  const row = (level: (typeof asks)[number], side: "ask" | "bid") => (
    <li key={`${side}${level.price}`} className={`pp-level is-${side}`}>
      <i style={{ width: `${(level.total * 100) / deepest}%` }} />
      <b>{price(level.price, market.priceDecimals)}</b>
      <span>{money(level.value)}</span>
      <span>{money(level.total)}</span>
    </li>
  );
  return (
    <>
      <div className="pp-cols"><span>Price</span><span>Size</span><span>Total</span></div>
      {/* Sells are listed from the best price upward, so the closest one sits next to the middle. */}
      <ul className="pp-asks">{asks.map((l) => row(l, "ask"))}</ul>
      <div className="pp-mid">{price(best?.mid ?? market.price, market.priceDecimals)}{best && <small>Spread {best.spread.toFixed(3)}%</small>}</div>
      <ul className="pp-bids">{bids.map((l) => row(l, "bid"))}</ul>
      <div className="pp-pressure" role="img" aria-label={`${share}% buy orders, ${100 - share}% sell orders in view`}>
        <span style={{ width: `${share}%` }} />
        <b>Buy {share}%</b>
        <b>{100 - share}% Sell</b>
      </div>
    </>
  );
}

function Trades({ market }: { market: Market }) {
  const query = useQuery({ queryKey: ["perps-trades", market.id], queryFn: () => readTrades(market.id), refetchInterval: 3_000 });
  if (!query.data) return <p className="pp-muted">{query.isError ? "Trades are unavailable" : "Loading…"}</p>;
  return (
    <>
      <div className="pp-cols"><span>Price</span><span>Size</span><span>Time</span></div>
      <ul className="pp-trades">
        {query.data.map((t) => (
          <li key={t.id} className={`pp-level is-${t.buy ? "bid" : "ask"}`}>
            <b>{price(t.price, market.priceDecimals)}</b>
            <span>{money(t.size * t.price)}</span>
            <span>{new Date(t.time).toLocaleTimeString("en-GB")}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function Perps() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<(typeof TABS)[number]>("All");
  const [sort, setSort] = useState<(typeof SORTS)[number]>("Volume");
  const [stars, setStars] = useState(readStars);
  const [side, setSide] = useState<"long" | "short">(params.get("side") === "short" ? "short" : "long");
  const [picking, setPicking] = useState(false);
  const [ticketSeen, setTicketSeen] = useState(false);
  const ticket = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [bar, setBar] = useState<Bar>("15m");
  const markets = useQuery({ queryKey: ["perps-markets"], queryFn: readMarkets, refetchInterval: 8_000 });
  const funding = useQuery({ queryKey: ["perps-funding"], queryFn: readFunding, refetchInterval: 60_000 });
  const all = useMemo(() => markets.data ?? [], [markets.data]);
  const market = all.find((m) => m.symbol === params.get("market")) ?? all.find((m) => m.symbol === "BTC") ?? all[0];
  const shown = all
    .filter((m) => (tab === "All" || (tab === "★" ? stars.includes(m.symbol) : m.category === (tab as Category))) && m.symbol.toLowerCase().includes(search.trim().toLowerCase()))
    // The list already arrives ordered by volume.
    .sort((a, b) => (sort === "Gainers" ? b.change - a.change : sort === "Losers" ? a.change - b.change : 0));
  const toggleStar = (symbol: string) => {
    const next = stars.includes(symbol) ? stars.filter((x) => x !== symbol) : [...stars, symbol];
    setStars(next);
    localStorage.setItem(STARS_KEY, JSON.stringify(next));
  };
  const pick = (symbol: string) => {
    setParams({ market: symbol }, { replace: true });
    setPicking(false);
  };
  // On phones the Long and Short bar steps aside once the order ticket itself is on screen.
  const hasMarket = !!market;
  useEffect(() => {
    const element = ticket.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setTicketSeen(entry.isIntersecting), { rootMargin: "0px 0px -45% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMarket]);
  const openTicket = (next: "long" | "short") => {
    setSide(next);
    ticket.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const rate = market ? funding.data?.get(market.id) : undefined;
  const trading = useTrading();

  return (
    <div className="pp">
      <header className="pp-bar">
        <h1>Mopao <span>Perps</span> <em>Beta</em></h1>
        <dl className="pp-totals">
          <div><dt>24h Volume</dt><dd>{all.length ? money(all.reduce((sum, m) => sum + m.volume, 0)) : "…"}</dd></div>
          <div><dt>Open Interest</dt><dd>{all.length ? money(all.reduce((sum, m) => sum + m.openInterest, 0)) : "…"}</dd></div>
          <div><dt>Markets</dt><dd>{all.length || "…"}</dd></div>
        </dl>
      </header>

      {!market ? (
        <div className="pp-card pp-empty">{markets.isError ? "Market data is unavailable right now." : "Loading markets…"}</div>
      ) : (
        <div className="pp-grid">
          <aside className={`pp-card pp-markets${picking ? " is-open" : ""}`}>
            <div className="pp-search">
              <Search size={15} /><input className="embedded-control" placeholder="Search markets" aria-label="Search markets" value={search} onChange={(e) => setSearch(e.target.value)} />
              <button type="button" className="pp-close" aria-label="Close markets" onClick={() => setPicking(false)}><X size={17} /></button>
            </div>
            <div className="pp-tabs">{TABS.map((t) => <button type="button" key={t} aria-pressed={tab === t} aria-label={t === "★" ? "Favourites" : undefined} onClick={() => setTab(t)}>{t}</button>)}</div>
            <button type="button" className="pp-sort" onClick={() => setSort(SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length])}>Sorted by <b>{sort}</b></button>
            <ul>
              {shown.map((m) => (
                <li key={m.id}>
                  <button type="button" className="pp-star" aria-pressed={stars.includes(m.symbol)} aria-label={`Favourite ${m.symbol}`} onClick={() => toggleStar(m.symbol)}><Star size={13} /></button>
                  <button type="button" className="pp-row" aria-current={m.id === market.id} onClick={() => pick(m.symbol)}>
                    <Coin market={m} size={30} />
                    <span><b>{m.symbol}</b><small>Vol {money(m.volume)}</small></span>
                    <span><b>{price(m.price, m.priceDecimals)}</b><small className={m.change >= 0 ? "is-up" : "is-down"}>{percent(m.change)}</small></span>
                  </button>
                </li>
              ))}
              {!shown.length && <li className="pp-muted">{tab === "★" && !search ? "Tap a star to keep a market here" : "No markets found"}</li>}
            </ul>
          </aside>

          <main className="pp-main">
            <section className="pp-card pp-head">
              <button type="button" className="pp-pair" onClick={() => setPicking(true)}>
                <Coin market={market} size={38} />
                <span><b>{market.symbol}-PERP <ChevronDown size={15} /></b><small>Up to {market.maxLeverage}x</small></span>
              </button>
              <div className="pp-last">
                <b>${price(market.price, market.priceDecimals)}</b>
                <span className={market.change >= 0 ? "is-up" : "is-down"}>{percent(market.change)}</span>
              </div>
              <dl>
                <div><dt>Mark</dt><dd>{price(market.markPrice, market.priceDecimals)}</dd></div>
                <div><dt>24h High</dt><dd>{price(market.high, market.priceDecimals)}</dd></div>
                <div><dt>24h Low</dt><dd>{price(market.low, market.priceDecimals)}</dd></div>
                <div><dt>24h Volume</dt><dd>{money(market.volume)}</dd></div>
                <div><dt>Open Interest</dt><dd>{money(market.openInterest)}</dd></div>
                {rate != null && <div><dt>Funding</dt><dd className="pp-gold">{(rate * 100).toFixed(4)}%</dd></div>}
              </dl>
            </section>
            <section className="pp-card pp-chart-card">
              <div className="pp-bars">{BARS.map((b) => <button type="button" key={b} aria-pressed={bar === b} onClick={() => setBar(b)}>{b}</button>)}</div>
              <Chart market={market} bar={bar} trading={trading} />
            </section>
            <Positions markets={all} trading={trading} icon={(m) => <Coin market={m} size={28} />} />
          </main>

          <div className="pp-side">
            <div className="pp-ticket-slot" ref={ticket}><Ticket market={market} trading={trading} side={side} onSide={setSide} /></div>
            <Depth market={market} />
          </div>
          <div className={`pp-dock${ticketSeen || picking ? " is-hidden" : ""}`}>
            <button type="button" className="is-long" onClick={() => openTicket("long")}>Long {market.symbol}</button>
            <button type="button" className="is-short" onClick={() => openTicket("short")}>Short {market.symbol}</button>
          </div>
        </div>
      )}
    </div>
  );
}
