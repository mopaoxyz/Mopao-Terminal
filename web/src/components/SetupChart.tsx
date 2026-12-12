import { useQuery } from "@tanstack/react-query";
import { BARS, readCandles, type Bar, type Market } from "../lib/lighter";

export type SetupLevels = { entry: [number, number]; stop: number; tp1: number; tp2: number };
export const SETUP_BARS = 60;

/** The recent candles of a Perps market, shared by the chart and the share picture. */
export function useSetupCandles(market: Market | undefined, interval: string | undefined) {
  const bar: Bar = BARS.includes(interval as Bar) ? (interval as Bar) : "1h";
  const query = useQuery({ queryKey: ["setup-candles", market?.id, bar], queryFn: () => readCandles(market!.id, bar), enabled: !!market, refetchInterval: 30_000 });
  return { bar, candles: (query.data ?? []).slice(-SETUP_BARS) };
}

const W = 600, H = 180, PAD = 58;

/** Candles with the entry zone, stop and targets drawn across them. */
export function SetupChart({ candles, levels }: { candles: { h: number; l: number; o: number; c: number }[]; levels: SetupLevels }) {
  if (candles.length < 2) return null;
  const all = [...candles.flatMap((c) => [c.h, c.l]), ...levels.entry, levels.stop, levels.tp1, levels.tp2];
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const y = (value: number) => 8 + (1 - (value - min) / span) * (H - 16);
  const step = (W - PAD) / candles.length;
  const lines: [string, number, string][] = [["Stop", levels.stop, "var(--color-down)"], ["TP 1", levels.tp1, "var(--color-up)"], ["TP 2", levels.tp2, "var(--color-up)"]];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 w-full" role="img" aria-label="Recent price with the entry zone, stop loss and take profit levels">
      <rect x="0" width={W - PAD} y={y(levels.entry[1])} height={Math.max(2, y(levels.entry[0]) - y(levels.entry[1]))} fill="var(--color-gold)" opacity=".18" />
      {candles.map((c, i) => {
        const x = i * step + step / 2, color = c.c >= c.o ? "var(--color-up)" : "var(--color-down)";
        return <g key={i} stroke={color} fill={color}><line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} strokeWidth="1" /><rect x={x - step * 0.3} width={step * 0.6} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} stroke="none" /></g>;
      })}
      {lines.map(([label, value, color]) => (
        <g key={label}><line x1="0" x2={W - PAD} y1={y(value)} y2={y(value)} stroke={color} strokeDasharray="5 4" strokeWidth="1.2" /><text x={W - PAD + 6} y={y(value) + 4} fontSize="11" fill={color}>{label}</text></g>
      ))}
      <text x={W - PAD + 6} y={y((levels.entry[0] + levels.entry[1]) / 2) + 4} fontSize="11" fill="var(--color-gold)">Entry</text>
    </svg>
  );
}
