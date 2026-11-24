/**
 * Thin ECharts wrapper: one hook that owns the instance, resizes with its
 * container, and re-applies options when they change. Tree-shaken imports keep
 * the bundle to the chart types MOPAO uses.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { LineChart, BarChart, CandlestickChart, TreemapChart, HeatmapChart, PieChart } from "echarts/charts";
import { GridComponent, TooltipComponent, DataZoomComponent, VisualMapComponent, MarkLineComponent, LegendComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import { useTheme } from "./theme";

echarts.use([LineChart, BarChart, CandlestickChart, TreemapChart, HeatmapChart, PieChart, GridComponent, TooltipComponent, DataZoomComponent, VisualMapComponent, MarkLineComponent, LegendComponent, CanvasRenderer]);

export function useChartTheme() {
  useTheme();
  return useMemo(() => {
    const palette = {
      gold: "#e9943c", gold2: "#d87d2c", up: "#23834d", down: "#cc4c4c",
      ink: "#35251b", ink2: "#735743", ink3: "#a1886e", line: "rgba(112,77,43,.16)",
      surface2: "#fff7e5", bg: "#fff9e8",
      series: ["#e9943c", "#d87d2c", "#23834d", "#cc4c4c", "#9b6e91", "#c38748", "#b67335", "#a1886e"],
    };
    return {
      palette,
      tooltipStyle: {
        backgroundColor: "rgba(255,253,247,0.98)",
        borderColor: "rgba(112,77,43,0.18)",
        borderWidth: 1,
        padding: [8, 12],
        textStyle: { color: palette.ink, fontFamily: "JetBrains Mono, monospace", fontSize: 12 },
        extraCssText: "border-radius: 12px; backdrop-filter: blur(10px); box-shadow: 0 12px 32px rgba(112,77,43,.12);",
      },
      axisStyle: {
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.ink3, fontFamily: "JetBrains Mono, monospace", fontSize: 11 },
        splitLine: { lineStyle: { color: palette.line } },
      },
    };
  }, []);
}

export function useEChart(option: EChartsCoreOption | null) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  // Callback ref: the chart container often mounts after a loading skeleton, so we
  // must initialize whenever the element appears, not only on first render.
  useEffect(() => {
    if (!el) return;
    const instance = echarts.init(el, undefined, { renderer: "canvas" });
    chart.current = instance;
    if (option) instance.setOption(option, { notMerge: true });
    const ro = new ResizeObserver(() => instance.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      instance.dispose();
      chart.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el]);

  useEffect(() => {
    if (option && chart.current) chart.current.setOption(option, { notMerge: true });
  }, [option]);

  return setEl;
}
