import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { api } from "../../lib/api";
import { useChartTheme, useEChart } from "../../lib/chart";
import { usd } from "../../lib/format";
import { Card, CardTitle } from "../ui/Card";
import { Skeleton } from "../ui/Skeleton";
import { ExplainButton } from "../ui/Explain";

const RANGES = [30, 90, 365] as const;

export function HeroChart() {
  const chart = useChartTheme();
  const [days, setDays] = useState<(typeof RANGES)[number]>(90);
  const { data, isLoading, dataUpdatedAt } = useQuery({ queryKey: ["history", days], queryFn: () => api.history(days) });

  const option = useMemo(() => {
    if (!data) return null;
    const pts = data.global;
    return {
      animationDuration: 600,
      grid: { left: 8, right: 8, top: 24, bottom: 28, containLabel: true },
      tooltip: {
        ...chart.tooltipStyle,
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: chart.palette.line } },
        formatter: (params: Array<{ axisValue: string; seriesName: string; data: number; color: string }>) =>
          `<div style="color:${chart.palette.ink2};margin-bottom:4px">${params[0].axisValue}</div>` +
          params.map((p) => `<div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${p.color};margin-right:6px"></span>${p.seriesName}: <b>${p.seriesName.includes("dominance") ? p.data.toFixed(2) + "%" : usd(p.data)}</b></div>`).join(""),
      },
      legend: { top: 0, right: 0, textStyle: { color: chart.palette.ink2, fontSize: 11 }, itemWidth: 10, itemHeight: 10, icon: "roundRect" },
      xAxis: { type: "category", boundaryGap: false, data: pts.map((p) => p.timestamp.slice(0, 10)), ...chart.axisStyle, splitLine: { show: false }, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: string) => v.slice(5) } },
      yAxis: [
        { type: "value", scale: true, ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: number) => usd(v, { compact: true }) } },
        { type: "value", scale: true, ...chart.axisStyle, splitLine: { show: false }, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (v: number) => `${v.toFixed(1)}%` } },
      ],
      series: [
        {
          name: "Total market cap",
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          data: pts.map((p) => p.total_market_cap),
          lineStyle: { color: chart.palette.gold, width: 2 },
          itemStyle: { color: chart.palette.gold },
          areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: "rgba(111,211,156,0.18)" }, { offset: 1, color: "rgba(111,211,156,0)" }] } },
        },
        {
          name: "BTC dominance",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.25,
          showSymbol: false,
          data: pts.map((p) => p.btc_dominance),
          lineStyle: { color: "#8fb7ff", width: 1.5, type: "dashed" },
          itemStyle: { color: "#8fb7ff" },
        },
      ],
    };
  }, [data, chart]);

  const ref = useEChart(option);
  // Live reading for the explainer, from the same series the chart draws.
  const pts = data?.global ?? [];
  const chartLive = pts.length > 1
    ? { asOf: dataUpdatedAt ? new Date(dataUpdatedAt).toISOString() : null, extra: { days, capChangePct: (pts[pts.length - 1].total_market_cap / pts[0].total_market_cap - 1) * 100, domChangePts: pts[pts.length - 1].btc_dominance - pts[0].btc_dominance } }
    : undefined;

  return (
    <Card className="hud h-full">
      <CardTitle
        right={
          <div className="flex items-center gap-2">
          <ExplainButton topic="chart" live={chartLive} />
          <div className="glass-2 pill flex p-0.5">
            {RANGES.map((r) => (
              <button key={r} aria-pressed={days === r} onClick={() => setDays(r)} className={clsx("pill px-3 py-1 font-mono text-[11px]", days === r ? "bg-gold-dim text-gold" : "text-ink-2 hover:text-ink")}>
                {r === 365 ? "1Y" : `${r}D`}
              </button>
            ))}
          </div>
          </div>
        }
      >
        Total market cap and BTC dominance
      </CardTitle>
      {isLoading ? <Skeleton className="h-[300px]" /> : !data ? <div className="chart-empty"><span className="chart-empty-icon" aria-hidden="true">↗</span><span>Chart unavailable</span><p>Market history will appear when the connection returns.</p></div> : <div ref={ref} className="h-[300px] w-full" />}
    </Card>
  );
}
