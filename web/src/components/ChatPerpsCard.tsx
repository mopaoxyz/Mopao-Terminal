import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { readMarkets } from "../lib/lighter";
import { Ticket, useTrading } from "../pages/PerpsTrade";
import "../pages/perps.css";
import { SetupChart, useSetupCandles } from "./SetupChart";
import { drawSetupCard } from "../lib/export-setup-card";
import { ensureNotificationPermission, useAlerts } from "../lib/alerts";

export interface PerpsAction { symbol: string; side: "long" | "short"; entry: [number, number]; stop: number; tp1: number; tp2: number; maxLeverage: number; interval?: string }

const price = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 7 });

/** The analysis as an order ticket. Mopao AI fills it in; nothing is sent until the user presses the order button twice inside the ticket. */
export function ChatPerpsCard({ action }: { action: PerpsAction }) {
  // Saved conversations come from local storage, so the card re-checks what it is about to show.
  const long = action.side === "long";
  const ok = /^[A-Z0-9]{1,20}$/.test(action.symbol) && [...action.entry, action.stop, action.tp1, action.tp2].every((n) => Number.isFinite(n) && n > 0)
    && (long ? action.stop < action.entry[0] && action.tp1 > action.entry[1] : action.stop > action.entry[1] && action.tp1 < action.entry[0]);
  if (!ok) return null;
  return <Card action={action} />;
}

function Card({ action }: { action: PerpsAction }) {
  const { symbol, entry, stop, tp1, tp2 } = action;
  const [side, setSide] = useState<"long" | "short">(action.side);
  const trading = useTrading();
  const markets = useQuery({ queryKey: ["perps-markets"], queryFn: readMarkets, refetchInterval: 8_000 });
  const market = markets.data?.find((m) => m.symbol === symbol);
  const lev = Math.max(1, Math.min(10, Math.floor(action.maxLeverage) || 1));
  const long = action.side === "long";
  const [target, setTarget] = useState<"tp1" | "tp2">("tp1");
  const { bar, candles } = useSetupCandles(market, action.interval);
  const [sharing, setSharing] = useState("");
  const { alerts, add } = useAlerts();
  // A long waits for the price to come down into the zone, a short for it to come up.
  const alertAt = long ? entry[1] : entry[0];
  const reached = !!market && (long ? market.price <= alertAt : market.price >= alertAt);
  const watching = alerts.some((a) => a.assetKey === `perps:${symbol}` && a.value === alertAt && !a.triggeredAt);
  const notify = async () => {
    add({ kind: "price", scope: "perps", assetKey: `perps:${symbol}`, symbol, op: long ? "below" : "above", value: alertAt, href: `/perps?market=${encodeURIComponent(symbol)}&side=${action.side}` });
    await ensureNotificationPermission();
  };
  const share = async () => {
    setSharing("Making picture…");
    try {
      const canvas = await drawSetupCard({ symbol, long, interval: bar, entry: `${price(entry[0])} to ${price(entry[1])}`, stop: price(stop), tp1: price(tp1), tp2: price(tp2), levels: { entry, stop, tp1, tp2 }, candles });
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(Error("Could not make the picture."))), "image/png"));
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `mopao-${symbol.toLowerCase()}-${action.side}-setup.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setSharing("Saved. Attach it to your post.");
    } catch (error) {
      setSharing(error instanceof Error ? error.message : "Could not make the picture.");
    }
  };
  const rows: [string, string][] = [
    ["Entry zone", `${price(entry[0])} to ${price(entry[1])}`],
    ["Stop loss", price(stop)],
    ["Take profit 1", price(tp1)],
    ["Take profit 2", price(tp2)],
    ["Suggested max leverage", `${lev}x`],
  ];

  return (
    <div className="glass-2 mt-4 rounded-2xl p-4 text-[13px]" data-testid="chat-perps-card">
      <div className="text-[14px] font-semibold text-ink">{symbol} {action.side} setup from this analysis</div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[12.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents"><dt className="text-ink-3">{k}</dt><dd className="font-mono text-ink">{v}</dd></div>
        ))}
      </dl>
      <SetupChart candles={candles} levels={{ entry, stop, tp1, tp2 }} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="pill bg-surface-2 px-3 py-1 text-[12px] text-ink" onClick={() => void share()} disabled={candles.length < 2 || sharing === "Making picture…"}>Share setup</button>
        <button type="button" className="pill bg-surface-2 px-3 py-1 text-[12px] text-ink" onClick={() => void notify()} disabled={!market || reached || watching}>{reached ? "Price is at the entry zone" : watching ? "Alert set" : "Alert me at the entry zone"}</button>
        {sharing && <span className="text-[12px] text-ink-3" role="status">{sharing}</span>}
      </div>
      {watching && <div className="mt-1 text-[12px] text-ink-3">The alert works while Mopao is open in your browser.</div>}
      <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-2">
        <span>Take profit to place:</span>
        {(["tp1", "tp2"] as const).map((key) => <button type="button" key={key} aria-pressed={target === key} className={`pill px-3 py-1 text-[12px] ${target === key ? "bg-gold text-bg" : "bg-surface-2 text-ink"}`} onClick={() => setTarget(key)}>{key === "tp1" ? "TP 1" : "TP 2"}</button>)}
      </div>
      <div className="mt-2 text-[12px] text-ink-2">Nothing is sent until you confirm below. The order goes at the market price, then the stop loss and the chosen take profit are set on the whole position. Untick the box to set them yourself.</div>
      <div className="pp mt-3 !m-0 !p-0">
        {market ? <Ticket market={market} trading={trading} side={side} onSide={setSide} startLeverage={Math.min(lev, 3)} protect={side === action.side ? { stop, tp: target === "tp1" ? tp1 : tp2 } : undefined} /> : <div className="text-[12px] text-ink-3">{markets.isError ? "Perps markets are unavailable right now." : "Loading the order ticket…"}</div>}
      </div>
      <Link to={`/perps?market=${encodeURIComponent(symbol)}&side=${action.side}`} className="mt-2 inline-block text-[12px] text-ink-3 underline">Open the full Perps page</Link>
    </div>
  );
}
