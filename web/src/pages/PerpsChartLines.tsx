/**
 * The open position on the chart: entry, liquidation, take profit and stop loss.
 * Dragging the entry line adds a take profit or stop loss, dragging an existing one moves it.
 * Nothing is sent until the new price is confirmed.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MoveVertical } from "lucide-react";
import { LineStyle, type IChartApi, type IPriceLine, type ISeriesApi } from "lightweight-charts";
import { cancelOrder, readTriggers, setTrigger, type TriggerKind } from "../lib/lighter-account";
import type { Market } from "../lib/lighter";
import type { useTrading } from "./PerpsTrade";

export type ChartApi = { chart: IChartApi; candles: ISeriesApi<"Candlestick">; box: HTMLDivElement };

const NAMES: Record<TriggerKind, string> = { tp: "Take Profit", sl: "Stop Loss" };
const COLORS = { entry: "#d9861f", liq: "#e0484e", tp: "#1f9d68", sl: "#e0484e" };
/** How close, in pixels, a press has to be to grab a line. A fingertip needs more than a mouse. */
const REACH = { mouse: 7, touch: 18 };

export function ChartLines({ api, market, trading }: { api: ChartApi; market: Market; trading: ReturnType<typeof useTrading> }) {
  const { account: query, enabled, busy, run } = trading;
  const account = query.data;
  const position = account?.positions.find((p) => p.marketId === market.id);
  const held = account?.positions.map((p) => p.marketId) ?? [];
  const triggers = useQuery({ queryKey: ["perps-triggers", account?.index, held.join()], queryFn: () => readTriggers(account!.index, held), enabled: enabled && held.length > 0, refetchInterval: 10_000 });
  const orders = triggers.data?.filter((o) => o.marketId === market.id) ?? [];
  const takeProfit = orders.find((o) => o.kind === "tp")?.price;
  const stopLoss = orders.find((o) => o.kind === "sl")?.price;
  const [pending, setPending] = useState<{ market: number; kind: TriggerKind; price: number } | null>(null);
  const draft = pending?.market === market.id && position ? pending : null;
  const show = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: market.priceDecimals, maximumFractionDigits: market.priceDecimals });
  const profit = (price: number) => {
    if (!position) return "";
    const value = (price - position.entry) * position.size * (position.long ? 1 : -1);
    return `${value >= 0 ? "+" : "-"}$${Math.abs(value).toFixed(2)}`;
  };

  const entry = position?.entry;
  const liquidation = position?.liquidation;
  useEffect(() => {
    const line = (price: number | undefined, color: string, title: string, lineStyle: LineStyle) =>
      price && price > 0 ? [api.candles.createPriceLine({ price, color, title, lineStyle, lineWidth: 1, axisLabelVisible: true })] : [];
    const lines: IPriceLine[] = [
      ...line(entry, COLORS.entry, "Avg Entry", LineStyle.Solid),
      ...line(liquidation, COLORS.liq, "Liq", LineStyle.Dotted),
      ...line(takeProfit, COLORS.tp, "TP", LineStyle.Dashed),
      ...line(stopLoss, COLORS.sl, "SL", LineStyle.Dashed),
      ...(draft ? line(draft.price, COLORS[draft.kind], `New ${draft.kind.toUpperCase()}`, LineStyle.LargeDashed) : []),
    ];
    return () => {
      // The chart may already be removed, and its lines with it.
      try { lines.forEach((l) => api.candles.removePriceLine(l)); } catch { /* chart is gone */ }
    };
  }, [api, entry, liquidation, takeProfit, stopLoss, draft?.kind, draft?.price]);

  // The listeners are attached once, so they read the latest values through a ref.
  const latest = useRef({ position, price: market.price, takeProfit, stopLoss, draft, enabled, market: market.id, decimals: market.priceDecimals });
  latest.current = { position, price: market.price, takeProfit, stopLoss, draft, enabled, market: market.id, decimals: market.priceDecimals };

  useEffect(() => {
    const { box, chart, candles } = api;
    let drag: { from: "entry" | TriggerKind; line: IPriceLine; price: number; moved: boolean; startY: number } | null = null;
    const height = (event: PointerEvent) => event.clientY - box.getBoundingClientRect().top;

    const grabbed = (event: PointerEvent) => {
      const { position: open, takeProfit: tp, stopLoss: sl, draft: waiting, enabled: allowed } = latest.current;
      if (!open || !allowed) return null;
      const reach = event.pointerType === "mouse" ? REACH.mouse : REACH.touch;
      const y = height(event);
      const options: { from: "entry" | TriggerKind; price: number | undefined }[] = [
        ...(waiting ? [{ from: waiting.kind, price: waiting.price }] : []),
        { from: "tp", price: tp },
        { from: "sl", price: sl },
        { from: "entry", price: open.entry },
      ];
      return options.find((o) => {
        const at = o.price ? candles.priceToCoordinate(o.price) : null;
        return at !== null && Math.abs(at - y) <= reach;
      }) as { from: "entry" | TriggerKind; price: number } | undefined ?? null;
    };

    // Above the market is profit for a long and loss for a short.
    const kindAt = (price: number): TriggerKind => ((price > latest.current.price) === latest.current.position!.long ? "tp" : "sl");

    const down = (event: PointerEvent) => {
      const hit = event.button === 0 ? grabbed(event) : null;
      if (!hit) return;
      event.preventDefault();
      chart.applyOptions({ handleScroll: false, handleScale: false });
      box.setPointerCapture(event.pointerId);
      const line = candles.createPriceLine({ price: hit.price, color: COLORS.entry, title: "", lineStyle: LineStyle.LargeDashed, lineWidth: 2, axisLabelVisible: true });
      drag = { from: hit.from, line, price: hit.price, moved: false, startY: height(event) };
    };
    const move = (event: PointerEvent) => {
      if (!drag) {
        box.style.cursor = grabbed(event) ? "ns-resize" : "";
        return;
      }
      const price = candles.coordinateToPrice(height(event));
      if (price === null || price <= 0 || !latest.current.position) return;
      drag.price = price;
      drag.moved ||= Math.abs(height(event) - drag.startY) > 4;
      const kind = drag.from === "entry" ? kindAt(price) : drag.from;
      drag.line.applyOptions({ price, color: COLORS[kind], title: kind.toUpperCase() });
    };
    const finish = (keep: boolean) => {
      if (!drag) return;
      const { from, line, price, moved } = drag;
      drag = null;
      candles.removePriceLine(line);
      chart.applyOptions({ handleScroll: true, handleScale: true });
      if (!keep || !moved || !latest.current.position) return;
      const factor = 10 ** latest.current.decimals;
      setPending({ market: latest.current.market, kind: from === "entry" ? kindAt(price) : from, price: Math.round(price * factor) / factor });
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    // Stops the page from scrolling while a finger drags a line.
    const hold = (event: TouchEvent) => { if (drag) event.preventDefault(); };

    box.addEventListener("pointerdown", down, true);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", cancel);
    box.addEventListener("touchmove", hold, { passive: false });
    return () => {
      box.removeEventListener("pointerdown", down, true);
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", up);
      box.removeEventListener("pointercancel", cancel);
      box.removeEventListener("touchmove", hold);
      box.style.cursor = "";
    };
  }, [api]);

  if (!position || !account) return null;
  if (!draft) return enabled && !takeProfit && !stopLoss ? (
    <span className="pp-drag-hint">
      <i><MoveVertical size={13} aria-hidden="true" /></i>
      Drag your entry line
      <b className="is-up">{position.long ? "Up" : "Down"} for TP</b>
      <b className="is-down">{position.long ? "Down" : "Up"} for SL</b>
    </span>
  ) : null;

  const above = (draft.kind === "tp") === position.long;
  const problem = (above ? draft.price <= market.price : draft.price >= market.price)
    ? `${NAMES[draft.kind]} must be ${above ? "above" : "below"} ${show(market.price)}`
    : draft.kind === "sl" && position.liquidation > 0 && (draft.price - position.liquidation) * (position.long ? 1 : -1) <= 0
      ? `Stop loss must be ${position.long ? "above" : "below"} liquidation at ${show(position.liquidation)}`
      : "";

  const save = () =>
    void run("Saving…", async () => {
      // The new order goes in before the old one is removed, so the position is never left unprotected.
      const old = orders.filter((o) => o.kind === draft.kind);
      await setTrigger(account.index, market, { long: position.long, kind: draft.kind, price: draft.price });
      for (const order of old) await cancelOrder(account.index, order);
      setPending(null);
      return `${NAMES[draft.kind]} saved for ${position.symbol}.`;
    });

  return (
    <div className="pp-drag-confirm" role="dialog" aria-label={`Confirm ${NAMES[draft.kind]}`}>
      <span>{problem || <>{NAMES[draft.kind]} <b>{show(draft.price)}</b> <em className={draft.kind === "tp" ? "is-up" : "is-down"}>{profit(draft.price)}</em></>}</span>
      {!problem && <button type="button" className="is-yes" disabled={!!busy} onClick={save}>{busy || "Confirm"}</button>}
      <button type="button" disabled={!!busy} onClick={() => setPending(null)}>Cancel</button>
    </div>
  );
}
