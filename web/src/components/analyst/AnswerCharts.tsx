/**
 * Renders charts for structured tool results attached to an analyst answer.
 * Each chartable tool has a small renderer; unknown shapes are ignored.
 */
import { useMemo } from "react";
import type { ReactNode } from "react";
import type { Step } from "../../lib/chat";
import { useChartTheme, useEChart } from "../../lib/chart";
import { usd, pct } from "../../lib/format";

interface SeriesStat { symbol: string; total_return_pct: number; annualized_volatility_pct: number; max_drawdown_pct: number; correlation_with_first: number | null; days: number }
interface GlobalPoint { timestamp: string; btc_dominance: number; total_market_cap: number }
interface FearGreed { latest: { value: number; value_classification: string }; history?: Array<{ value: number; timestamp?: string }> }
interface Liq { total: { long_liquidations_1h: number; short_liquidations_1h: number; long_liquidations_4h: number; short_liquidations_4h: number; long_liquidations_24h: number; short_liquidations_24h: number } }
interface Ohlcv { symbol: string; candles: Array<{ time_close: string; close: number; volume: number }>; source?: string }
interface PortfolioResult {
  total_value_usd: number;
  positions: Array<{ id: number; symbol: string; weight_pct: number; contribution_24h_pp: number | null }>;
  change_24h_pct: number | null;
  vs_btc_pct: number | null;
  attribution: { total_pct: number; btc_change_pct: number; beta_to_btc: number | null; market_component_pct: number | null; sector_excess_pct: number | null; coin_specific_pct: number | null; read: string } | null;
  concentration: { top1_pct: number; effective_positions: number };
}
interface Explain { symbol: string; window: string; coin_change_pct: number; btc_change_pct: number; beta_to_btc: number | null; market_component_pct: number | null; sector: { name: string; excess_pct: number } | null; coin_specific_pct: number | null; read: string }

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="glass-2 rounded-2xl p-3">
      <div className="mb-1 text-[11px] uppercase tracking-wider text-ink-3">{title}</div>
      {children}
    </div>
  );
}

function RiskBars({ stats }: { stats: SeriesStat[] }) {
  const chart = useChartTheme();
  const option = useMemo(() => ({
    grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
    tooltip: { ...chart.tooltipStyle, trigger: "axis", valueFormatter: (v: number) => `${v.toFixed(1)}%` },
    legend: { top: 0, left: 0, textStyle: { color: chart.palette.ink2, fontSize: 11 }, icon: "roundRect", itemWidth: 10, itemHeight: 10 },
    xAxis: { type: "category", data: stats.map((s) => s.symbol), ...chart.axisStyle, splitLine: { show: false } },
    yAxis: { type: "value", ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: number) => `${v}%` } },
    series: [
      { name: `Return ${stats[0]?.days ?? ""}d`, type: "bar", data: stats.map((s) => s.total_return_pct), itemStyle: { color: chart.palette.gold, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 26 },
      { name: "Ann. volatility", type: "bar", data: stats.map((s) => s.annualized_volatility_pct), itemStyle: { color: "#8fb7ff", borderRadius: [4, 4, 0, 0] }, barMaxWidth: 26 },
      { name: "Max drawdown", type: "bar", data: stats.map((s) => s.max_drawdown_pct), itemStyle: { color: chart.palette.down, borderRadius: [0, 0, 4, 4] }, barMaxWidth: 26 },
    ],
  }), [stats, chart]);
  const ref = useEChart(option);
  return (
    <Frame title="Return, volatility and drawdown">
      <div ref={ref} className="h-[220px] w-full" />
      <div className="mt-1 flex flex-wrap gap-1.5">
        {stats.map((s) => (
          <span key={s.symbol} className="pill bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-2">
            {s.symbol} · corr {s.correlation_with_first === null ? "—" : s.correlation_with_first.toFixed(2)}
          </span>
        ))}
      </div>
    </Frame>
  );
}

function GlobalLine({ points }: { points: GlobalPoint[] }) {
  const chart = useChartTheme();
  const option = useMemo(() => ({
    grid: { left: 8, right: 8, top: 24, bottom: 8, containLabel: true },
    tooltip: { ...chart.tooltipStyle, trigger: "axis" },
    legend: { top: 0, left: 0, textStyle: { color: chart.palette.ink2, fontSize: 11 }, icon: "roundRect", itemWidth: 10, itemHeight: 10 },
    xAxis: { type: "category", data: points.map((p) => p.timestamp.slice(5, 10)), boundaryGap: false, ...chart.axisStyle, splitLine: { show: false } },
    yAxis: [
      { type: "value", scale: true, ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: number) => usd(v, { compact: true }) } },
      { type: "value", scale: true, ...chart.axisStyle, splitLine: { show: false }, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: number) => `${v.toFixed(1)}%` } },
    ],
    series: [
      { name: "Total cap", type: "line", smooth: 0.2, showSymbol: false, data: points.map((p) => p.total_market_cap), lineStyle: { color: chart.palette.gold, width: 2 }, itemStyle: { color: chart.palette.gold }, areaStyle: { color: "rgba(111,211,156,0.10)" } },
      { name: "BTC dominance", type: "line", yAxisIndex: 1, smooth: 0.2, showSymbol: false, data: points.map((p) => p.btc_dominance), lineStyle: { color: "#8fb7ff", width: 1.5, type: "dashed" }, itemStyle: { color: "#8fb7ff" } },
    ],
  }), [points, chart]);
  const ref = useEChart(option);
  return <Frame title="Total market cap and BTC dominance"><div ref={ref} className="h-[220px] w-full" /></Frame>;
}

function FearLine({ fg }: { fg: FearGreed }) {
  const chart = useChartTheme();
  const hist = useMemo(() => [...(fg.history ?? [])].reverse(), [fg.history]);
  const option = useMemo(() => ({
    grid: { left: 8, right: 8, top: 12, bottom: 8, containLabel: true },
    tooltip: { ...chart.tooltipStyle, trigger: "axis" },
    xAxis: { type: "category", data: hist.map((h) => (h.timestamp ?? "").slice(5, 10)), boundaryGap: false, ...chart.axisStyle, splitLine: { show: false } },
    yAxis: { type: "value", min: 0, max: 100, ...chart.axisStyle },
    series: [{ name: "Fear & Greed", type: "line", smooth: 0.3, showSymbol: false, data: hist.map((h) => h.value), lineStyle: { color: chart.palette.gold, width: 2 }, areaStyle: { color: "rgba(111,211,156,0.10)" }, markLine: { silent: true, symbol: "none", lineStyle: { color: chart.palette.line, type: "dashed" }, data: [{ yAxis: 25 }, { yAxis: 75 }] } }],
  }), [hist, chart]);
  const ref = useEChart(hist.length < 2 ? null : option);
  if (hist.length < 2) return null;
  return <Frame title={`Fear & Greed · now ${fg.latest.value} (${fg.latest.value_classification})`}><div ref={ref} className="h-[180px] w-full" /></Frame>;
}

function LiqBars({ liq }: { liq: Liq }) {
  const chart = useChartTheme();
  const t = liq.total;
  const option = useMemo(() => {
    const rows = [["1h", t.long_liquidations_1h, t.short_liquidations_1h], ["4h", t.long_liquidations_4h, t.short_liquidations_4h], ["24h", t.long_liquidations_24h, t.short_liquidations_24h]] as const;
    return {
      grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
      tooltip: { ...chart.tooltipStyle, trigger: "axis", valueFormatter: (v: number) => usd(v, { compact: true }) },
      legend: { top: 0, left: 0, textStyle: { color: chart.palette.ink2, fontSize: 11 }, icon: "roundRect", itemWidth: 10, itemHeight: 10 },
      xAxis: { type: "value", splitNumber: 3, ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, hideOverlap: true, formatter: (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${Math.round(v / 1e6)}M` : v === 0 ? "0" : `$${Math.round(v / 1e3)}K`) } },
      yAxis: { type: "category", data: rows.map((r) => r[0]), ...chart.axisStyle, splitLine: { show: false } },
      series: [
        { name: "Longs liquidated", type: "bar", stack: "a", data: rows.map((r) => r[1]), itemStyle: { color: chart.palette.down }, barMaxWidth: 18 },
        { name: "Shorts liquidated", type: "bar", stack: "a", data: rows.map((r) => r[2]), itemStyle: { color: chart.palette.up, borderRadius: [0, 4, 4, 0] }, barMaxWidth: 18 },
      ],
    };
  }, [t, chart]);
  const ref = useEChart(option);
  return <Frame title="Liquidations by window"><div ref={ref} className="h-[170px] w-full" /></Frame>;
}

function PriceLine({ s }: { s: Ohlcv }) {
  const chart = useChartTheme();
  const option = useMemo(() => {
    const up = (s.candles[s.candles.length - 1]?.close ?? 0) >= (s.candles[0]?.close ?? 0);
    return {
      grid: { left: 8, right: 8, top: 12, bottom: 8, containLabel: true },
      tooltip: { ...chart.tooltipStyle, trigger: "axis", valueFormatter: (v: number) => usd(v) },
      xAxis: { type: "category", data: s.candles.map((c) => c.time_close.slice(5, 10)), boundaryGap: false, ...chart.axisStyle, splitLine: { show: false } },
      yAxis: { type: "value", scale: true, ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: number) => usd(v, { compact: v >= 1e5 }) } },
      series: [{ name: s.symbol, type: "line", smooth: 0.2, showSymbol: false, data: s.candles.map((c) => c.close), lineStyle: { color: up ? chart.palette.up : chart.palette.down, width: 2 }, areaStyle: { color: up ? "rgba(111,211,156,0.15)" : "rgba(239,111,111,0.15)" } }],
    };
  }, [s, chart]);
  const ref = useEChart(option);
  const first = s.candles[0]?.close;
  const last = s.candles[s.candles.length - 1]?.close;
  return <Frame title={`${s.symbol} · ${s.candles.length} periods · ${first && last ? pct((last / first - 1) * 100) : ""}`}><div ref={ref} className="h-[180px] w-full" /></Frame>;
}

function Attribution({ e }: { e: Explain }) {
  const parts = [
    { label: "Market beta", value: e.market_component_pct ?? 0, color: "#8fb7ff" },
    { label: e.sector ? `${e.sector.name} sector` : "Sector", value: e.sector?.excess_pct ?? 0, color: "#ffa55c" },
    { label: "Coin-specific", value: e.coin_specific_pct ?? 0, color: "var(--color-gold)" },
  ];
  const scale = Math.max(1, ...parts.map((p) => Math.abs(p.value)), Math.abs(e.coin_change_pct));
  return (
    <Frame title={`${e.symbol} ${pct(e.coin_change_pct, 2)} over ${e.window} · ${e.read}`}>
      <div className="space-y-2.5 py-1">
        {parts.map((p) => (
          <div key={p.label}>
            <div className="mb-1 flex items-center justify-between text-[11.5px]"><span className="text-ink-2">{p.label}</span><span className="font-mono" style={{ color: p.color }}>{pct(p.value, 2)}</span></div>
            <div className="relative h-2 w-full rounded-full bg-surface-2">
              <div className="absolute inset-y-0 left-1/2 w-px bg-line-2" />
              <div className="absolute inset-y-0 rounded-full" style={{ background: p.color, width: `${(Math.abs(p.value) / scale) * 50}%`, left: p.value >= 0 ? "50%" : undefined, right: p.value < 0 ? "50%" : undefined }} />
            </div>
          </div>
        ))}
        <div className="font-mono text-[10.5px] text-ink-3">BTC {pct(e.btc_change_pct, 2)} · beta {e.beta_to_btc ?? "—"}</div>
      </div>
    </Frame>
  );
}

/** The asker's own portfolio: attribution bars plus the positions that drove today's move. */
function PortfolioCard({ p }: { p: PortfolioResult }) {
  const a = p.attribution;
  const parts = [
    { label: "Market beta", value: a?.market_component_pct ?? 0, color: "#8fb7ff" },
    { label: "Sector", value: a?.sector_excess_pct ?? 0, color: "#ffa55c" },
    { label: "What you hold", value: a?.coin_specific_pct ?? 0, color: "var(--color-gold)" },
  ];
  const scale = Math.max(0.5, ...parts.map((x) => Math.abs(x.value)), Math.abs(a?.total_pct ?? 0));
  const movers = [...p.positions]
    .filter((x) => x.contribution_24h_pp !== null)
    .sort((x, y) => Math.abs(y.contribution_24h_pp ?? 0) - Math.abs(x.contribution_24h_pp ?? 0))
    .slice(0, 3);
  return (
    <Frame title={`Your portfolio ${usd(p.total_value_usd, { compact: true })} · ${pct(p.change_24h_pct, 2)} 24h${a ? ` · ${a.read}` : ""}`}>
      <div className="space-y-2.5 py-1">
        {a &&
          parts.map((x) => (
            <div key={x.label}>
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <span className="text-ink-2">{x.label}</span>
                <span className="font-mono" style={{ color: x.color }}>{pct(x.value, 2)}</span>
              </div>
              <div className="relative h-2 w-full rounded-full bg-surface-2">
                <div className="absolute inset-y-0 left-1/2 w-px bg-line-2" />
                <div className="absolute inset-y-0 rounded-full" style={{ background: x.color, width: `${(Math.abs(x.value) / scale) * 50}%`, left: x.value >= 0 ? "50%" : undefined, right: x.value < 0 ? "50%" : undefined }} />
              </div>
            </div>
          ))}
        {movers.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {movers.map((m) => (
              <span key={m.id} className="glass-2 pill px-2 py-0.5 font-mono text-[10.5px] text-ink-2">
                {m.symbol} {pct(m.contribution_24h_pp, 2)}
              </span>
            ))}
          </div>
        )}
        <div className="font-mono text-[10.5px] text-ink-3">
          vs BTC {pct(p.vs_btc_pct, 2)} · largest {p.concentration.top1_pct}% · effective {p.concentration.effective_positions}
        </div>
      </div>
    </Frame>
  );
}

export function AnswerCharts({ steps }: { steps: Step[] }) {
  const items: ReactNode[] = [];
  steps.forEach((s, i) => {
    if (!s.ok || !s.data) return;
    const d = s.data as unknown;
    if (s.name === "analyze_series" && Array.isArray(d) && d.length > 0 && "annualized_volatility_pct" in (d[0] as object)) items.push(<RiskBars key={i} stats={d as SeriesStat[]} />);
    else if (s.name === "get_global_metrics_history" && Array.isArray(d) && d.length > 2) items.push(<GlobalLine key={i} points={d as GlobalPoint[]} />);
    else if (s.name === "get_fear_greed" && d && typeof d === "object" && "latest" in d) items.push(<FearLine key={i} fg={d as FearGreed} />);
    else if (s.name === "get_liquidations" && d && typeof d === "object" && "total" in d) items.push(<LiqBars key={i} liq={d as Liq} />);
    else if (s.name === "get_ohlcv" && d && typeof d === "object" && "candles" in d && (d as Ohlcv).candles.length > 2) items.push(<PriceLine key={i} s={d as Ohlcv} />);
    else if (s.name === "explain_move" && d && typeof d === "object" && "coin_change_pct" in d) items.push(<Attribution key={i} e={d as Explain} />);
    else if (s.name === "analyze_portfolio" && d && typeof d === "object" && "concentration" in d && "positions" in d) items.push(<PortfolioCard key={i} p={d as PortfolioResult} />);
  });
  if (items.length === 0) return null;
  return <div className="mt-4 grid gap-3 md:grid-cols-2">{items}</div>;
}
