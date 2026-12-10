import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CHAIN_META } from "../lib/chains";
import { CHAINS, GatedLink, addressOf, column, num, usd, useFeed, type FeedToken } from "./landing-shared";

/* The hero "product shot" of /welcome-3, drawn in HTML instead of a screenshot so it stays sharp and live:
   the most traded graduated tokens from the real feed, with sparklines and a candle chart from the real candle endpoint.
   Nothing is invented: a row or chart without data shows nothing rather than a placeholder line. */

const THEME = "/themes/light";
const BARS = ["1m", "5m", "15m", "1H", "4H", "1D"] as const;
type Bar = (typeof BARS)[number];
type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

/** Our own token is always the first row; its market cap is the live price times the fixed supply. */
const MOPAO: FeedToken = { chainIndex: "4663", tokenAddress: "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096", symbol: "MOPAO", name: "Mopao", logoUrl: "/mopao-token-logo.png" };
const MOPAO_SUPPLY = 1_000_000_000;

const MOPAO_POOL = "0x42ed1ba12e6f131f8ee8baa4777dbbb489be08b85dfd89fe5383c52d9f00e861";
const GECKO_BARS: Record<Bar, string> = { "1m": "minute?aggregate=1", "5m": "minute?aggregate=5", "15m": "minute?aggregate=15", "1H": "hour?aggregate=1", "4H": "hour?aggregate=4", "1D": "day?aggregate=1" };

async function geckoCandles(bar: Bar): Promise<string[][]> {
  const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/robinhood/pools/${MOPAO_POOL}/ohlcv/${GECKO_BARS[bar]}&limit=60&currency=usd&token=${MOPAO.tokenAddress}`);
  if (!r.ok) throw Error("chart unavailable");
  const list = ((await r.json()).data?.attributes?.ohlcv_list ?? []) as number[][];
  return list.map(([t, o, h, l, c, v]) => [t * 1000, o, h, l, c, v].map(String));
}

/** Shared query options, so the hero can prefetch a token's candles before it rotates into view. */
function candlesQuery(chain: string, address: string, bar: Bar) {
  return {
    queryKey: ["landing-candles", chain, address, bar],
    queryFn: async () => {
      // Our own token has a second source, so its row never sits empty when our data server is down.
      const own = address === MOPAO.tokenAddress;
      try {
        const r = await fetch(`/api/trenches/candles?chain=${chain}&address=${encodeURIComponent(address)}&bar=${bar}`, { signal: AbortSignal.timeout(own ? 6000 : 20000) });
        if (!r.ok) throw Error("chart unavailable");
        const rows = ((await r.json()).candles ?? []) as string[][];
        if (rows.length || !own) return rows;
      } catch (error) {
        if (!own) throw error;
      }
      return geckoCandles(bar);
    },
    staleTime: 15000,
    retry: 1,
  };
}

function useCandles(token: FeedToken | undefined, bar: Bar, size: number) {
  const chain = token?.chainIndex ?? "";
  const address = token ? addressOf(token) : "";
  const q = useQuery({ ...candlesQuery(chain, address, bar), enabled: !!address, refetchInterval: 60000 });
  return useMemo(() => {
    const rows = (q.data ?? [])
      .map(c => ({ t: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[6] ?? c[5]) }))
      .filter(c => [c.t, c.o, c.h, c.l, c.c].every(Number.isFinite) && c.c > 0)
      .sort((a, b) => a.t - b.t)
      .slice(-size);
    // Drop broken ticks (a close 50x off the median), which would draw a fake -100% or +5000% move.
    const closes = rows.map(c => c.c).sort((a, b) => a - b);
    const median = closes[Math.floor(closes.length / 2)] ?? 0;
    const clean = rows.filter(c => median > 0 && c.c < median * 50 && c.c > median / 50 && c.l > median / 50 && c.h < median * 50);
    return { candles: clean as Candle[], loading: q.isLoading };
  }, [q.data, q.isLoading, size]);
}

const change = (cs: Candle[]) => (cs.length > 1 && cs[0].o > 0 ? ((cs[cs.length - 1].c - cs[0].o) / cs[0].o) * 100 : null);
const pct = (v: number | null) => (v == null ? null : `${v >= 0 ? "+" : ""}${Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1)}%`);
function price(v: number | undefined) {
  if (!v || !Number.isFinite(v)) return null;
  return `$${v.toLocaleString("en-US", v >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 4, maximumFractionDigits: 14 })}`;
}

function Sparkline({ candles, loading }: { candles: Candle[]; loading?: boolean }) {
  if (candles.length < 2) return <span className={`lp-spark${loading ? " lp-skel" : ""}`} />;
  const cs = candles.map(c => c.c);
  const min = Math.min(...cs), max = Math.max(...cs), span = max - min || 1;
  const pts = cs.map((v, i) => `${(i / (cs.length - 1)) * 100},${28 - ((v - min) / span) * 24}`).join(" ");
  const up = cs[cs.length - 1] >= cs[0];
  return (
    <svg className={`lp-spark ${up ? "is-up" : "is-down"}`} viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

const tick = (v: number) => v.toLocaleString("en-US", { maximumSignificantDigits: 4, maximumFractionDigits: 14 });

/** Candles + volume with a price axis on the right and a time axis below (labels are HTML so they stay crisp). */
function CandleChart({ candles, bar }: { candles: Candle[]; bar: Bar }) {
  if (candles.length < 2) return null;
  const W = 300, H = 120, VH = 26, TOTAL = H + VH + 4;
  const hi = Math.max(...candles.map(c => c.h)), lo = Math.min(...candles.map(c => c.l)), span = hi - lo || hi || 1;
  const vmax = Math.max(...candles.map(c => c.v || 0)) || 1;
  const step = W / candles.length, body = Math.max(1.6, step * 0.58);
  const y = (p: number) => 6 + (1 - (p - lo) / span) * (H - 12);
  const prices = [0, 1, 2, 3, 4].map(i => hi - (span * i) / 4);
  const times = [0, 1, 2, 3].map(i => candles[Math.round((i * (candles.length - 1)) / 3)]);
  const timeLabel = (t: number) => new Date(t).toLocaleString([], bar === "1D" ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <div className="lp-plot">
      <div className="lp-plot-area">
        <svg className="lp-candles" viewBox={`0 0 ${W} ${TOTAL}`} preserveAspectRatio="none" aria-hidden="true">
          {prices.map(p => <line key={p} x1="0" x2={W} y1={y(p)} y2={y(p)} className="lp-grid" vectorEffect="non-scaling-stroke" />)}
          {candles.map((c, i) => {
            const x = i * step + step / 2, up = c.c >= c.o;
            const top = y(Math.max(c.o, c.c)), bottom = y(Math.min(c.o, c.c));
            const vh = ((c.v || 0) / vmax) * VH;
            return (
              <g key={c.t} className={up ? "is-up" : "is-down"}>
                <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                <rect x={x - body / 2} y={top} width={body} height={Math.max(1.2, bottom - top)} rx="0.6" fill="currentColor" />
                <rect x={x - body / 2} y={TOTAL - vh} width={body} height={vh} fill="currentColor" opacity=".32" />
              </g>
            );
          })}
        </svg>
        <span className="lp-axis-y" aria-hidden="true">{prices.map(p => <i key={p} style={{ top: `${(y(p) / TOTAL) * 100}%` }}>{tick(p)}</i>)}</span>
      </div>
      <span className="lp-axis-x" aria-hidden="true">{times.map(c => <i key={c.t}>{timeLabel(c.t)}</i>)}</span>
    </div>
  );
}

function Avatar({ token, size, onBroken }: { token: FeedToken; size: number; onBroken?: () => void }) {
  const chain = CHAIN_META[token.chainIndex];
  const [broken, setBroken] = useState(false);
  return (
    <span className="lp-avatar" style={{ width: size, height: size }}>
      {!broken ? <img src={token.logoUrl} alt="" onError={() => { setBroken(true); onBroken?.(); }} /> : <b className="lp-avatar-letter">{(token.symbol ?? "?").slice(0, 1).toUpperCase()}</b>}
      {chain && <img className="lp-avatar-chain" src={chain.logo} alt={chain.name} />}
    </span>
  );
}

/** Holds a value that jumps more than 3x between feed refreshes until the new level shows up twice in a row,
    so one odd feed reading (e.g. $22M then $132M) does not flash on the landing. */
function useSteady(value: number | null) {
  const state = useRef<{ shown: number | null; pending: number | null }>({ shown: null, pending: null });
  const s = state.current;
  if (value == null || value <= 0) return s.shown;
  if (s.shown == null) { s.shown = value; return value; }
  const ratio = value / s.shown;
  if (ratio <= 3 && ratio >= 1 / 3) { s.shown = value; s.pending = null; return value; }
  if (s.pending != null && value / s.pending <= 1.5 && value / s.pending >= 1 / 1.5) { s.shown = value; s.pending = null; return value; }
  s.pending = value;
  return s.shown;
}

function Row({ token, active, onPick, onBroken }: { token: FeedToken; active: boolean; onPick: () => void; onBroken: () => void }) {
  const { candles, loading } = useCandles(token, "1m", 40);
  const delta = change(candles);
  const mcValue = useSteady(num(token.market?.marketCapUsd));
  const mc = mcValue != null && mcValue >= 100 ? usd(mcValue) : null; // a market cap under $100 is bad feed data
  return (
    <button type="button" className={`lp-row${active ? " is-active" : ""}`} onClick={onPick}>
      <Avatar token={token} size={36} onBroken={onBroken} />
      <span className="lp-row-name"><b>{token.symbol}</b><small>{CHAIN_META[token.chainIndex]?.name ?? token.name}</small></span>
      <Sparkline candles={candles} loading={loading} />
      <span className="lp-row-num">{mc && <b>{mc}</b>}{delta != null && <small className={delta >= 0 ? "is-up" : "is-down"}>{pct(delta)}</small>}</span>
    </button>
  );
}

function Detail({ token }: { token: FeedToken }) {
  // Start on the timeframe with the fullest real history (15m preferred), so the chart is never a few scattered ticks.
  const [chosen, setBar] = useState<Bar | null>(null);
  const m15 = useCandles(token, "15m", 46), m5 = useCandles(token, "5m", 46), m1 = useCandles(token, "1m", 46), h1 = useCandles(token, "1H", 46);
  const ranked: [Bar, number][] = [["15m", m15.candles.length], ["5m", m5.candles.length], ["1H", h1.candles.length], ["1m", m1.candles.length]];
  // Decide only once every timeframe has answered, so the selected tab does not jump from 15m to 1m mid-load.
  const deciding = !chosen && [m15, m5, m1, h1].some(q => q.loading);
  const auto: Bar = ranked.find(([, n]) => n >= 30)?.[0] ?? ranked.reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0];
  const bar: Bar = chosen ?? auto;
  const shownQuery = useCandles(token, bar, 46);
  const loading = deciding || shownQuery.loading;
  const candles = loading ? [] : shownQuery.candles;
  const last = candles[candles.length - 1]?.c;
  const delta = change(candles);
  return (
    <div className="lp-detail">
      <div className="lp-detail-head">
        <Avatar token={token} size={30} />
        <b>{token.symbol}</b><small>/ {CHAIN_META[token.chainIndex]?.name ?? ""}</small>
        <span className="lp-icons" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
          <svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" /></svg>
        </span>
      </div>
      <div className="lp-price">{loading ? <i className="lp-skel lp-skel-price" /> : <b>{price(last) ?? "Price unavailable"}</b>}{delta != null && <span className={delta >= 0 ? "is-up" : "is-down"}>{pct(delta)}</span>}</div>
      <div className="lp-bars" role="group" aria-label="Timeframe">
        {BARS.map(b => <button key={b} type="button" aria-pressed={!loading && bar === b} onClick={() => setBar(b)}>{b.replace("H", "h")}</button>)}
      </div>
      <div className="lp-chart">{candles.length > 1 ? <CandleChart candles={candles} bar={bar} /> : (loading ? <span className="lp-skel lp-skel-chart" aria-label="Loading chart" /> : <span className="lp-chart-empty">Chart history unavailable</span>)}</div>
      <GatedLink to={`/trade/${token.chainIndex}/${addressOf(token)}`} className="lp-trade">Trade {token.symbol}</GatedLink>
    </div>
  );
}

/** The live mini terminal shown in the hero. */
export function LiveProduct() {
  const { lists, loading } = useFeed();
  // Tokens whose logo fails are skipped, so the card never shows a letter placeholder.
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const last = useCandles(MOPAO, "1m", 40).candles.at(-1)?.c;
  const mopao: FeedToken = last ? { ...MOPAO, market: { marketCapUsd: String(last * MOPAO_SUPPLY) } } : MOPAO;
  const tokens = [mopao, ...column(lists, "MIGRATED", 12).filter(t => !broken.has(addressOf(t)) && t.symbol?.toUpperCase() !== "MOPAO").slice(0, 3)];
  const [pick, setPick] = useState(0);
  const [hover, setHover] = useState(false);
  const count = tokens.length;
  useEffect(() => {
    if (hover || count < 2) return;
    const id = window.setInterval(() => setPick(p => (p + 1) % count), 7000);
    return () => window.clearInterval(id);
  }, [hover, count]);
  const active = tokens[Math.min(pick, Math.max(0, count - 1))];
  // Fetch every shown token's candles up front, so a rotation shows its chart at once instead of a loading state.
  const client = useQueryClient();
  const tokenKeys = tokens.map(t => `${t.chainIndex}:${addressOf(t)}`).join("|");
  useEffect(() => {
    // Wait a moment so the visible chart and sparklines load first; the server paces its upstream calls.
    const id = window.setTimeout(() => {
      for (const t of tokens) for (const b of ["15m", "5m", "1m", "1H"] as Bar[]) void client.prefetchQuery(candlesQuery(t.chainIndex, addressOf(t), b));
    }, 4000);
    return () => window.clearTimeout(id);
  }, [tokenKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="lp-device" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <span className="lp-cam" aria-hidden="true" />
      <span className="lp-btns" aria-hidden="true"><i /><i /></span>
      <div className="lp-screen">
        <span className="lp-glare" aria-hidden="true" />
        <div className="lp-topbar" aria-hidden="true">
          <span className="lp-dots"><i /><i /><i /></span>
          <span className="lp-url">app.mopao.xyz/trenches</span>
        </div>
        <div className="lp-app">
          <aside className="lp-side" aria-hidden="true">
            <img src={`${THEME}/logo-full.webp`} alt="" className="lp-side-logo" />
            <small>Markets</small>
            <span>Home</span><span className="is-on">Trenches</span>
            <small>Trade</small>
            <span>Spot</span><span>Bridge</span>
            <small>Personal</small>
            <span>Portfolio</span><span>Mopao AI</span>
          </aside>
          <div className="lp-main">
            <div className="lp-filters" aria-hidden="true">
              <span className="is-on">All</span>
              {CHAINS.map(c => <span key={c}><img src={CHAIN_META[c].logo} alt="" />{CHAIN_META[c].name.replace(" Chain", "")}</span>)}
              <span className="lp-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>Search token or CA<kbd>⌘K</kbd></span>
            </div>
            <div className="lp-body">
              <div className="lp-list">
            <div className="lp-list-head"><b>Graduated</b><small>{count ? "Top 1h Volume · Live" : loading ? "Connecting to live feed…" : "Live feed unavailable"}</small></div>
                {count ? tokens.map((t, i) => <Row key={`${t.chainIndex}-${addressOf(t)}`} token={t} active={t === active} onPick={() => setPick(i)} onBroken={() => setBroken(prev => new Set(prev).add(addressOf(t)))} />)
                  : <p className="lp-empty">{loading ? "Loading the live feed…" : "Live feed unavailable right now"}</p>}
              </div>
              {active && <Detail key={`${active.chainIndex}-${addressOf(active)}`} token={active} />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
