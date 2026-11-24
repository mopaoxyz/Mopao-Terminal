/**
 * The proof of the pitch, right under the pulse tiles: what MOPAO caught on its own,
 * and a quantified explanation of any move. Both lead into the Analyst.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Radar, SplitSquareHorizontal, Sparkles, ArrowRight, Search } from "lucide-react";
import clsx from "clsx";
import { api, type Explanation, type RobinhoodPool } from "../../lib/api";
import { usd, pct } from "../../lib/format";
import { Skeleton } from "../ui/Skeleton";
import { Change } from "../ui/Change";
import { StoryCoverflow } from "./StoryCoverflow";
import { Term } from "../ui/Term";
import { CoinAvatar } from "../ui/CoinAvatar";

function NoticedFeed() {
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-3">
        <span>
          <span className="hidden sm:inline">Robinhood Chain Market Intelligence Signals by MOPAO Analyst</span>
          <span className="sm:hidden">Robinhood Signals by MOPAO Analyst</span>
        </span>
      </div>
      <StoryCoverflow />
    </div>
  );
}

function AttributionBar({ e }: { e: Explanation }) {
  const parts = [
    { label: "Market beta", term: "beta" as const, value: e.market_component_pct ?? 0, color: "#8fb7ff" },
    { label: e.sector ? `${e.sector.name} sector` : "Sector", term: "sector" as const, value: e.sector?.excess_pct ?? 0, color: "#c99cff" },
    { label: "Coin-specific", term: "coin-specific" as const, value: e.coin_specific_pct ?? 0, color: "#e7c46a" },
  ];
  const scale = Math.max(1, ...parts.map((p) => Math.abs(p.value)), Math.abs(e.coin_change_pct));
  return (
    <div className="space-y-2.5">
      {parts.map((p) => (
        <div key={p.label}>
          <div className="mb-1 flex items-center justify-between text-[11.5px]">
            <Term k={p.term} className="text-ink-2">{p.label}</Term>
            <span className="font-mono" style={{ color: p.color }}>{pct(p.value, 2)}</span>
          </div>
          <div className="relative h-2 w-full rounded-full bg-surface-2">
            <div className="absolute inset-y-0 left-1/2 w-px bg-line-2" />
            <motion.div
              className="absolute inset-y-0 rounded-full"
              style={{ background: p.color, left: p.value >= 0 ? "50%" : undefined, right: p.value < 0 ? "50%" : undefined }}
              initial={{ width: 0 }}
              animate={{ width: `${(Math.abs(p.value) / scale) * 50}%` }}
              transition={{ duration: 0.8, ease: "easeOut" }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function MoveExplainer() {
  const movers = useQuery({ queryKey: ["movers"], queryFn: api.movers });
  const robinhood = useQuery({ queryKey: ["robinhood-pools", 1], queryFn: () => api.robinhoodPools(1), staleTime: 60_000, refetchInterval: 60_000 });
  const [scope, setScope] = useState<"global" | "robinhood">("global");
  const [symbol, setSymbol] = useState<string | null>(null);
  const [poolAddress, setPoolAddress] = useState<string | null>(null);
  const [window, setWindow] = useState<"1h" | "24h" | "7d">("24h");
  const [typed, setTyped] = useState("");
  const chips = useMemo(() => {
    if (!movers.data) return [];
    return [...movers.data.gainers.slice(0, 3), ...movers.data.losers.slice(0, 3)];
  }, [movers.data]);
  const active = symbol ?? chips[0]?.symbol ?? "BTC";
  const { data, isLoading, error } = useQuery({ queryKey: ["explain", active, window], queryFn: () => api.explain(active, window), staleTime: 2 * 60_000 });
  const robinhoodPools = useMemo(() => (robinhood.data?.pools ?? [])
    .filter((pool) => (pool.liquidityUsd ?? 0) >= 50_000 && (pool.volume24hUsd ?? 0) >= 10_000)
    .sort((a, b) => Math.abs(b.priceChange24hPct ?? 0) - Math.abs(a.priceChange24hPct ?? 0))
    .slice(0, 8), [robinhood.data]);
  const activePool = robinhoodPools.find((pool) => pool.address === poolAddress) ?? robinhoodPools[0];

  const robinhoodCard = (pool: RobinhoodPool | undefined) => {
    if (!pool) return <div className="text-[12.5px] text-ink-3">No liquid Robinhood Chain pools are available right now.</div>;
    const token = pool.baseToken;
    const move = pool.priceChange24hPct ?? 0;
    return <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 font-mono text-[13px] text-ink-2">
            {(token.symbol ?? token.name ?? "?").slice(0, 1).toUpperCase()}
            {token.imageUrl && <img src={token.imageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
          </span>
          <div className="min-w-0">
            <div className="font-display text-[22px] font-medium leading-none">{token.symbol ?? token.name ?? "Pool"} <span className={move >= 0 ? "text-up" : "text-down"}>{pct(move, 2)}</span></div>
            <div className="mt-1 font-mono text-[11px] text-ink-3">{usd(pool.priceUsd)} · liq {usd(pool.liquidityUsd, { compact: true })} · vol {usd(pool.volume24hUsd, { compact: true })}</div>
          </div>
        </div>
        <span className="pill bg-gold-dim px-2.5 py-1 text-[11px] text-gold">Robinhood Chain</span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-[11px]">
        <div className="rounded-xl bg-surface-2 p-2"><div className="text-ink-3">1H</div><div>{pct(pool.priceChange1hPct, 2)}</div></div>
        <div className="rounded-xl bg-surface-2 p-2"><div className="text-ink-3">6H</div><div>{pct(pool.priceChange6hPct, 2)}</div></div>
        <div className="rounded-xl bg-surface-2 p-2"><div className="text-ink-3">MCAP / FDV</div><div>{usd(pool.marketCapUsd ?? pool.fdvUsd, { compact: true })}</div></div>
      </div>
      <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">MOPAO reads this pool from Robinhood Chain market data. Pool liquidity and volume are shown directly; it is not a CoinMarketCap beta or sector attribution.</p>
      <Link to={`/robinhood/pool/${pool.address}`} className="pill mt-4 inline-flex items-center gap-1.5 bg-gold px-3.5 py-1.5 text-[12.5px] font-medium text-bg hover:bg-gold-2"><ArrowRight size={13} /> Open pool</Link>
    </>;
  };

  return (
    <div>
      <div className="mb-4 flex w-fit glass-2 pill p-0.5">
        <button onClick={() => setScope("global")} className={clsx("pill px-3 py-1.5 text-[12px]", scope === "global" ? "bg-gold-dim text-gold" : "text-ink-3")}>Global</button>
        <button onClick={() => setScope("robinhood")} className={clsx("pill px-3 py-1.5 text-[12px]", scope === "robinhood" ? "bg-gold-dim text-gold" : "text-ink-3")}>Robinhood Chain</button>
      </div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <div className="mb-2 text-[11.5px] text-ink-3">{scope === "global" ? "Pick a global mover, or type any symbol." : "Pick a liquid Robinhood Chain pool."}</div>
        <div className="flex flex-wrap gap-1.5">
          {scope === "global" && chips.map((c) => (
            <button key={c.id} aria-pressed={active === c.symbol} onClick={() => setSymbol(c.symbol)} className={clsx("pill flex items-center gap-1.5 px-2.5 py-1 text-[12px]", active === c.symbol ? "bg-gold-dim text-gold" : "glass-2 text-ink-2 hover:text-ink")}>
              <CoinAvatar id={c.id} symbol={c.symbol} name={c.name} size={16} className="h-4 w-4" />
              {c.symbol} <Change value={c.quote.percent_change_24h} className="text-[11px]" />
            </button>
          ))}
          {scope === "robinhood" && robinhoodPools.map((pool) => <button key={pool.address} aria-pressed={(activePool?.address ?? "") === pool.address} onClick={() => setPoolAddress(pool.address)} className={clsx("pill inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px]", (activePool?.address ?? "") === pool.address ? "bg-gold-dim text-gold" : "glass-2 text-ink-2 hover:text-ink")}>
            <span className="relative flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 font-mono text-[8px]">{(pool.baseToken.symbol ?? pool.baseToken.name ?? "?").slice(0, 1).toUpperCase()}{pool.baseToken.imageUrl && <img src={pool.baseToken.imageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}</span>
            {pool.baseToken.symbol ?? pool.baseToken.name ?? "Pool"} <Change value={pool.priceChange24hPct} className="text-[11px]" />
          </button>)}
        </div>
        {scope === "global" && <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { setSymbol(typed.trim().toUpperCase()); setTyped(""); } }} className="mt-3 flex gap-2">
          <div className="control-shell glass-2 pill flex flex-1 items-center gap-2 px-3 py-1.5">
            <Search size={13} className="text-ink-3" />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. HYPE" className="embedded-control w-full bg-transparent text-[13px] placeholder:text-ink-3 focus:outline-none" />
          </div>
          <div className="glass-2 pill flex p-0.5">
            {(["1h", "24h", "7d"] as const).map((w) => (
              <button type="button" key={w} aria-pressed={window === w} onClick={() => setWindow(w)} className={clsx("pill px-2.5 py-1 font-mono text-[11px]", window === w ? "bg-gold-dim text-gold" : "text-ink-2")}>{w}</button>
            ))}
          </div>
        </form>}
        {scope === "global" ? <p className="mt-4 text-[12px] leading-relaxed text-ink-3">
          Beta comes from 30 daily closes against BTC. Sector is CoinMarketCap's category average. Whatever the two don't explain is coin-specific. A decomposition, not a cause; the analyst adds the narrative.
        </p> : <p className="mt-4 text-[12px] leading-relaxed text-ink-3">Robinhood Chain is pool-based: price, liquidity, volume, and recent moves come from MOPAO Market data. Use the pool view for the full on-chain context.</p>}
      </div>
      <div className="glass-2 rounded-2xl p-4">
        {scope === "robinhood" ? robinhood.isLoading ? <Skeleton className="h-[220px]" /> : robinhoodCard(activePool) : <>
        {isLoading && <Skeleton className="h-[220px]" />}
        {error && <div className="text-[12.5px] text-down">Could not explain {active}: {error instanceof Error ? error.message : "unknown error"}</div>}
        {data && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <CoinAvatar id={data.id} symbol={data.symbol} size={28} className="h-7 w-7" />
                  <div className="font-display text-[22px] font-medium leading-none">{data.symbol} <span className={data.coin_change_pct >= 0 ? "text-up" : "text-down"}>{pct(data.coin_change_pct, 2)}</span></div>
                </div>
                <div className="mt-1 font-mono text-[11px] text-ink-3">{usd(data.price)} · cap {usd(data.market_cap, { compact: true })} · vol {usd(data.volume_24h, { compact: true })} · {data.window}</div>
              </div>
              <span className="pill bg-gold-dim px-2.5 py-1 text-[11px] text-gold">{data.read}</span>
            </div>
            <div className="mt-4"><AttributionBar e={data} /></div>
            <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[11px]">
              <div className="rounded-xl bg-surface-2 p-2"><div className="text-ink-3">BTC {data.window}</div><div>{pct(data.btc_change_pct, 2)}</div></div>
              <div className="rounded-xl bg-surface-2 p-2"><div className="text-ink-3">beta · corr</div><div>{data.beta_to_btc ?? "—"} · {data.correlation_to_btc ?? "—"}</div></div>
              <div className="rounded-xl bg-surface-2 p-2"><div className="text-ink-3">liq 24h</div><div>{data.leverage?.coin_liquidations_usd ? `${usd(data.leverage.coin_liquidations_usd, { compact: true })} · ${data.leverage.long_share_pct}% L` : "—"}</div></div>
            </div>
            <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">{data.read_text}</p>
            <Link to={`/analyst?q=${encodeURIComponent(`Why is ${data.symbol} moving today? Use explain_move and add the narrative.`)}`} className="pill mt-4 inline-flex items-center gap-1.5 bg-gold px-3.5 py-1.5 text-[12.5px] font-medium text-bg hover:bg-gold-2">
              <Sparkles size={13} /> Ask MOPAO why <ArrowRight size={13} />
            </Link>
          </>
        )}</>}
      </div>
    </div>
    </div>
  );
}

export function Spotlight() {
  const [tab, setTab] = useState<"noticed" | "explain">("noticed");
  const tabs = [
    { key: "noticed" as const, label: "MOPAO signals", icon: Radar },
    { key: "explain" as const, label: "Move explainer", icon: SplitSquareHorizontal },
  ];
  return (
    <section className="intelligence-panel glass p-5 sm:p-6 lg:p-7">
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-[0.2em] text-gold">MOPAO / INTELLIGENCE</div>
          <h2 className="font-display mt-1 text-[21px] font-medium tracking-tight text-ink sm:text-[23px]">Market intelligence</h2>
        </div>
        <div className="glass-2 pill flex w-fit max-w-full self-start p-1 sm:self-auto">
          {tabs.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} className={clsx("pill relative flex items-center gap-2 px-3.5 py-2 text-[13px] font-medium transition-colors sm:px-4", tab === t.key ? "text-bg" : "text-ink-2 hover:text-ink")}>
              {tab === t.key && <motion.span layoutId="spot-tab" className="absolute inset-0 rounded-full bg-gold" transition={{ type: "spring", stiffness: 400, damping: 32 }} />}
              <t.icon size={14} className="relative" /> <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
          {tab === "noticed" ? <NoticedFeed /> : <MoveExplainer />}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
