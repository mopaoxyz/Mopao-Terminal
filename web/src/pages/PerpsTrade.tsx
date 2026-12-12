import { useState, type CSSProperties, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useMopaoWallet } from "../lib/mopao-wallet";
import { cancelOrder, deposit, enableTrading, limitOrder, marketOrder, MIN_TRANSFER, readAccount, readHistory, readLimitOrders, readTriggers, restoreKey, setLeverage, setTrigger, SLIPPAGE, walletUsdg, withdraw, type Account, type LimitOrder, type Position, type Trigger, type TriggerKind } from "../lib/lighter-account";
import type { Market } from "../lib/lighter";
import { cardLogoSources } from "../lib/lighter-logos";
import type { PerpsCard } from "../lib/export-perps-card";
import { PnlPreview } from "./PerpsPnl";
import { ChevronDown, Share2 } from "lucide-react";

const usd = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amountOnly = (value: string) => value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").replace(/(\.\d{6})\d+/, "$1");

/** The signed-in wallet's trading account, shared by the order ticket and the positions list. */
export function useTrading() {
  const wallet = useMopaoWallet();
  const owner = wallet.authenticated ? wallet.evmAddress : undefined;
  const client = useQueryClient();
  const account = useQuery({ queryKey: ["perps-account", owner], queryFn: () => readAccount(owner!), enabled: !!owner, refetchInterval: 5_000 });
  const index = account.data?.index;
  const key = useQuery({ queryKey: ["perps-key", owner, index], queryFn: () => restoreKey(owner!, index!), enabled: !!owner && index != null, staleTime: Infinity });
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  /** Runs one action at a time and reports how it went. */
  const run = async (label: string, action: () => Promise<string>) => {
    if (busy) return;
    setBusy(label);
    setMessage(null);
    try {
      setMessage({ text: await action() });
    } catch (error) {
      const text = error instanceof Error ? error.message : "Something went wrong";
      setMessage({ text: /user rejected|denied|cancell?ed/i.test(text) ? "Cancelled in your wallet. Nothing was sent." : text.split(/ Request Arguments:| Details:/)[0], bad: true });
    } finally {
      setBusy("");
      void client.invalidateQueries({ queryKey: ["perps-account", owner] });
      void client.invalidateQueries({ queryKey: ["perps-wallet", owner] });
      void client.invalidateQueries({ queryKey: ["perps-key", owner] });
      void client.invalidateQueries({ queryKey: ["perps-triggers"] });
      void client.invalidateQueries({ queryKey: ["perps-orders"] });
      void client.invalidateQueries({ queryKey: ["perps-history"] });
    }
  };

  return { wallet, owner, account, enabled: key.data === true, checkingKey: key.isLoading, busy, setBusy, message, run };
}
type Trading = ReturnType<typeof useTrading>;

const FUNDS = [["deposit", "Deposit"], ["withdraw", "Withdraw"]] as const;

function Funds({ trading, account, onDeposited }: { trading: Trading; account: Account | null; onDeposited: () => void }) {
  const { owner, wallet, busy, run, setBusy, enabled } = trading;
  const [mode, setMode] = useState<(typeof FUNDS)[number][0]>("deposit");
  const [amount, setAmount] = useState("");
  const balance = useQuery({ queryKey: ["perps-wallet", owner], queryFn: () => walletUsdg(owner!), enabled: !!owner, refetchInterval: 15_000 });
  const limit = mode === "deposit" ? balance.data ?? 0 : account?.available ?? 0;
  const value = Number(amount);
  const problem = !value ? "" : value < MIN_TRANSFER ? `Minimum is ${MIN_TRANSFER} USDG` : value > limit ? "Not enough USDG" : "";

  const submit = () =>
    run(mode, async () => {
      if (mode === "deposit") {
        await deposit(owner!, amount, (tx) => wallet.sendEvm(tx), setBusy);
        setAmount("");
        onDeposited();
        return "Deposit sent. Your balance updates in about a minute.";
      }
      await withdraw(account!.index, amount);
      setAmount("");
      return "Withdrawal requested. It returns to your wallet and can take a while.";
    });

  return (
    <div className="pp-funds">
      {account && (
        <div className="pp-switch" role="group" aria-label="Funds">
          {FUNDS.map(([id, label]) => (
            <button type="button" key={id} aria-pressed={mode === id} onClick={() => { setMode(id); setAmount(""); }} disabled={id === "withdraw" && !enabled}>{label}</button>
          ))}
        </div>
      )}
      <label className="pp-field">
        <span>{mode === "deposit" ? "In your wallet" : "Available"}
          <button type="button" className="pp-max" onClick={() => setAmount(String(Math.floor(limit * 1e6) / 1e6))}>{usd(limit)} Max</button>
        </span>
        <span className="pp-input"><input className="embedded-control" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(amountOnly(e.target.value))} /><em>USDG</em></span>
      </label>
      <button type="button" className="pp-submit is-gold" disabled={!!busy || !value || !!problem} onClick={submit}>
        {busy || problem || (mode === "deposit" ? "Deposit USDG" : "Withdraw USDG")}
      </button>
      {mode === "deposit" && <Link className="pp-getusdg" to="/swap?to=usdg">Need USDG? Get it here</Link>}
    </div>
  );
}

const marginValueOf = (text: string) => Math.max(0, Number(text) || 0);

/** Reference levels to place with a market order, from a Mopao AI setup. Each closes the whole position. */
export type Protect = { stop: number; tp: number };

export function Ticket({ market, trading, side, onSide, startLeverage = 3, protect }: { market: Market; trading: Trading; side: "long" | "short"; onSide: (side: "long" | "short") => void; startLeverage?: number; protect?: Protect }) {
  const [guard, setGuard] = useState(true);
  const { wallet, account: query, enabled, checkingKey, busy, message, run, owner } = trading;
  const [margin, setMargin] = useState("");
  const [leverage, setLeverageValue] = useState(startLeverage);
  const [confirming, setConfirming] = useState("");
  const [funding, setFunding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [kind, setKind] = useState<"market" | "limit">("market");
  // A price typed for one market means nothing on another.
  const [typed, setTyped] = useState({ market: market.id, price: "" });
  const limitText = typed.market === market.id ? typed.price : "";
  const limit = kind === "limit";
  const price = limit ? Number(limitText) || 0 : market.price;
  const account = query.data;
  const free = account?.available ?? 0;
  const share = free > 0 ? Math.min(100, Math.round((marginValueOf(margin) / free) * 100)) : 0;
  const fillShare = (percent: number) => setMargin(String(Math.floor(free * percent) / 100));
  const signedIn = !!owner && !query.isLoading && !query.isError;
  const held = account?.positions.find((p) => p.marketId === market.id);
  // An open position keeps its own leverage, so that is the one to show and calculate with.
  const used = held ? held.leverage : Math.min(leverage, market.maxLeverage);
  const marginValue = marginValueOf(margin);
  const size = marginValue * used;
  const quantity = price > 0 ? size / price : 0;
  const problem = limit && !price ? "Enter a price" : !marginValue ? "Enter an amount" : size < market.minQuote || quantity < market.minBase ? `Minimum position is $${Math.ceil(Math.max(market.minQuote, market.minBase * price))}` : account && marginValue > account.available ? "Not enough balance" : "";
  // Where an isolated position opened at this price would be closed by force. An estimate: fees and funding move it.
  const liquidation = side === "long" ? (price * (1 - 1 / used)) / (1 - market.maintenance) : (price * (1 + 1 / used)) / (1 + market.maintenance);
  // A limit price on the wrong side of the market does not wait.
  const fillsNow = limit && price > 0 && (side === "long" ? price >= market.price : price <= market.price);
  const label = side === "long" ? "Long" : "Short";
  const presets = [...new Set([2, 5, 10, 20, market.maxLeverage].filter((x) => x <= market.maxLeverage))];
  // Any change to the order cancels a pending confirmation.
  // The stop sits on the losing side of the current price and before liquidation, the target on the winning side.
  const guardProblem = !protect ? ""
    : limit ? "Stop loss and take profit can only be set with a market order."
    : held ? "You already hold a position here, so set stop loss and take profit under Positions."
    : (side === "long" ? protect.stop >= market.price || protect.tp <= market.price : protect.stop <= market.price || protect.tp >= market.price) ? "The price has moved past these levels, so they cannot be set."
    : (side === "long" ? protect.stop <= liquidation : protect.stop >= liquidation) ? "At this leverage you would be liquidated before the stop. Lower the leverage."
    : "";
  const guarded = !!protect && guard && !guardProblem;
  const order = `${market.id}:${side}:${margin}:${used}:${kind}:${limitText}:${guarded ? `${protect!.stop}:${protect!.tp}` : ""}`;

  const place = () => {
    if (confirming !== order) return setConfirming(order);
    setConfirming("");
    void run("Placing order…", async () => {
      // Leverage can only be changed while there is no position in this market.
      if (!held) await setLeverage(account!.index, market.id, used);
      if (limit) {
        await limitOrder(account!.index, market, { buy: side === "long", size: quantity, price });
        return fillsNow ? "Order sent. Check your positions below." : "Limit order placed. It waits under Open Orders.";
      }
      await marketOrder(account!.index, market, { buy: side === "long", size: quantity, reduceOnly: false });
      if (!guarded) return "Order sent. Check your positions below.";
      // A trigger needs an open position, so wait for the fill to show up first.
      const long = side === "long";
      let filled = false;
      for (let attempt = 0; attempt < 10 && !filled; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const fresh = await readAccount(owner!).catch(() => null);
        filled = !!fresh?.positions.some((p) => p.marketId === market.id && p.long === long);
      }
      if (!filled) throw Error("Order sent, but the position is not showing yet, so the stop loss and take profit were NOT set. Check your positions and set them there.");
      let stopSet = false;
      try {
        await setTrigger(account!.index, market, { long, kind: "sl", price: protect!.stop });
        stopSet = true;
        await setTrigger(account!.index, market, { long, kind: "tp", price: protect!.tp });
      } catch (error) {
        const why = error instanceof Error ? error.message : "Unknown error";
        throw Error(`Position opened, but the ${stopSet ? "take profit was" : "stop loss and take profit were"} NOT set (${why}). Set them now under Positions.`);
      }
      return "Order sent with stop loss and take profit. Check your positions below.";
    });
  };

  const status = message && <p className={`pp-note ${message.bad ? "is-down" : "is-up"}`} role="status">{message.text}</p>;

  return (
    <section className="pp-card pp-ticket">
      {signedIn && (
        <div className="pp-balance">
          <span>Trading Balance<b>{usd(free)}</b></span>
          <button type="button" aria-expanded={funding} onClick={() => setFunding(!funding)}>{funding ? "Back to Trade" : account ? "Deposit / Withdraw" : "Deposit"}</button>
        </div>
      )}
      {funding && signedIn ? (
        <>
          <Funds trading={trading} account={account ?? null} onDeposited={() => setFunding(false)} />
          {status}
        </>
      ) : (
        <>
          <div className="pp-switch" role="group" aria-label="Order type">
            <button type="button" aria-pressed={!limit} onClick={() => setKind("market")}>Market</button>
            <button type="button" aria-pressed={limit} onClick={() => setKind("limit")}>Limit</button>
          </div>
          <div className="pp-mode">
            <span>Leverage</span>
            <button type="button" aria-label={`Leverage ${used}x`} aria-expanded={picking && !held} disabled={!!held} onClick={() => setPicking(!picking)}>{used}x <ChevronDown size={13} aria-hidden="true" /></button>
          </div>
          {picking && !held && (
            <div className="pp-lev-panel">
              <label className="pp-field">
                <span>Leverage <strong>{used}x</strong></span>
                <input className="pp-range" style={{ "--fill": `${((used - 1) / Math.max(1, market.maxLeverage - 1)) * 100}%` } as CSSProperties} type="range" min={1} max={market.maxLeverage} value={used} onChange={(e) => setLeverageValue(Number(e.target.value))} />
              </label>
              <div className="pp-chips" role="group" aria-label="Leverage presets">
                {presets.map((x) => <button type="button" key={x} aria-pressed={used === x} onClick={() => { setLeverageValue(x); setPicking(false); }}>{x}x</button>)}
              </div>
            </div>
          )}
          <div className="pp-sides" role="group" aria-label="Direction">
            <button type="button" className="is-long" aria-pressed={side === "long"} onClick={() => onSide("long")}>Long</button>
            <button type="button" className="is-short" aria-pressed={side === "short"} onClick={() => onSide("short")}>Short</button>
          </div>
          {limit && (
            <label className="pp-field">
              <span>Limit Price <button type="button" className="pp-max" onClick={() => setTyped({ market: market.id, price: market.price.toFixed(market.priceDecimals) })}>Use current</button></span>
              <span className="pp-input"><input className="embedded-control" inputMode="decimal" placeholder={market.price.toFixed(market.priceDecimals)} value={limitText} onChange={(e) => setTyped({ market: market.id, price: amountOnly(e.target.value) })} /><em>USD</em></span>
              {fillsNow && <span className="pp-gold">This price fills right away. To wait, set it {side === "long" ? "below" : "above"} the current price.</span>}
            </label>
          )}
          <label className="pp-field">
            <span>Amount {free > 0 && <button type="button" className="pp-max" onClick={() => fillShare(100)}>Max {usd(free)}</button>}</span>
            <span className="pp-input"><input className="embedded-control" inputMode="decimal" placeholder="0" value={margin} onChange={(e) => setMargin(amountOnly(e.target.value))} /><em>USDG</em></span>
            <input className="pp-range" style={{ "--fill": `${share}%` } as CSSProperties} type="range" aria-label="Share of your balance" min={0} max={100} value={share} disabled={!free} onChange={(e) => fillShare(Number(e.target.value))} />
            <span className="pp-range-ends"><em>0%</em>{free > 0 && <em><b>{share}%</b></em>}<em>100%</em></span>
          </label>
          {marginValue > 0 && used > 1 && <p className="pp-note">Your {usd(marginValue)} trades like <b>{usd(size)}</b>. Profit and loss are {used}x bigger.</p>}
          <dl>
            <div><dt>Position Size</dt><dd>{usd(size)}</dd></div>
            <div><dt>Quantity</dt><dd>{quantity.toLocaleString("en-US", { maximumSignificantDigits: 5 })} {market.symbol}</dd></div>
            <div><dt>Est. Liquidation</dt><dd className="pp-gold">{used > 1 && price > 0 && liquidation > 0 ? liquidation.toLocaleString("en-US", { minimumFractionDigits: market.priceDecimals, maximumFractionDigits: market.priceDecimals }) : "None"}</dd></div>
            {!limit && <div><dt>Max Slippage</dt><dd>{SLIPPAGE * 100}%</dd></div>}
          </dl>

          {!owner ? (
            <button type="button" className="pp-submit is-gold" disabled={!wallet.ready} onClick={() => void wallet.login()}>Sign In to Trade</button>
          ) : query.isLoading || (account && checkingKey) ? (
            <button type="button" className="pp-submit is-gold" disabled>Loading your account…</button>
          ) : query.isError ? (
            <button type="button" className="pp-submit is-gold" onClick={() => void query.refetch()}>Account unavailable. Retry</button>
          ) : !account ? (
            <button type="button" className="pp-submit is-gold" onClick={() => setFunding(true)}>Deposit to Start</button>
          ) : !enabled ? (
            <>
              <button type="button" className="pp-submit is-gold" disabled={!!busy} onClick={() => void run("Check your wallet…", async () => { await enableTrading(owner, account.index, wallet.signText); return "Trading is enabled on this device."; })}>{busy || "Enable Trading"}</button>
              <p className="pp-note">One signature creates a trading key for this device. It moves no funds.</p>
            </>
          ) : (
            <>
              {protect && (
                <label className="pp-note pp-guard">
                  <input type="checkbox" checked={guarded} disabled={!!guardProblem} onChange={(e) => setGuard(e.target.checked)} />
                  <span>{guardProblem || `Also set stop loss ${usd(protect.stop)} and take profit ${usd(protect.tp)} on this position`}</span>
                </label>
              )}
              <button type="button" className={`pp-submit is-${side}`} disabled={!!busy || !!problem} onClick={place}>
                {busy || problem || (confirming === order ? `Confirm ${label} ${usd(size)}${guarded ? " with stop and target" : ""}` : limit ? `Place Limit ${label}` : `Open ${label} ${market.symbol}`)}
              </button>
            </>
          )}
          {held && enabled && <p className="pp-note">You already have a {market.symbol} position at {held.leverage}x. A new order adds to it or reduces it.</p>}
          {status}
        </>
      )}
      <p className="pp-risk">Leverage multiplies losses as well as gains. You can lose all of your margin.</p>
    </section>
  );
}

const KINDS = [["tp", "Take Profit"], ["sl", "Stop Loss"]] as const;

/** Take profit and stop loss for one position. */
function Exits({ position, market, account, orders, trading, children }: { position: Position; market: Market; account: number; orders: Trigger[]; trading: Trading; children: ReactNode }) {
  const { enabled, busy, run } = trading;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<TriggerKind, string>>({ tp: "", sl: "" });
  const direction = position.long ? 1 : -1;
  const show = (price: number) => price.toLocaleString("en-US", { maximumFractionDigits: market.priceDecimals });

  /** Why this price cannot be used, or an empty string. */
  const check = (kind: TriggerKind) => {
    const price = Number(draft[kind]);
    if (!draft[kind]) return "";
    const above = (kind === "tp") === position.long;
    if (!price || (above ? price <= market.price : price >= market.price)) return `${kind === "tp" ? "Take profit" : "Stop loss"} must be ${above ? "above" : "below"} ${show(market.price)}`;
    if (kind === "sl" && position.liquidation > 0 && (price - position.liquidation) * direction <= 0) return `Stop loss must be ${position.long ? "above" : "below"} liquidation at ${show(position.liquidation)}`;
    return "";
  };
  const problem = check("tp") || check("sl");

  const save = () =>
    void run("Saving…", async () => {
      for (const [kind] of KINDS) {
        if (!draft[kind]) continue;
        // The new order goes in before the old one is removed, so the position is never left unprotected.
        await setTrigger(account, market, { long: position.long, kind, price: Number(draft[kind]) });
        for (const old of orders.filter((o) => o.kind === kind)) await cancelOrder(account, old);
        setDraft((current) => ({ ...current, [kind]: "" }));
      }
      setOpen(false);
      return `Saved for ${position.symbol}.`;
    });

  const remove = (order: Trigger) =>
    void run("Removing…", async () => {
      await cancelOrder(account, order);
      return `${order.kind === "tp" ? "Take profit" : "Stop loss"} removed.`;
    });

  const current = (kind: TriggerKind) => orders.find((o) => o.kind === kind);

  return (
    <>
      <span data-label="TP / SL">
        <button type="button" className="pp-exits-open" aria-expanded={open} disabled={!enabled} onClick={() => setOpen(!open)} aria-label={`Take profit and stop loss for ${position.symbol}`}>
          {orders.length ? KINDS.map(([kind]) => {
            const order = current(kind);
            return <small key={kind} className={order ? (kind === "tp" ? "is-up" : "is-down") : undefined}>{kind.toUpperCase()} {order ? show(order.price) : "none"}</small>;
          }) : <b>+ Add</b>}
        </button>
      </span>
      {children}
      {open && (
        <div className="pp-exits-form">
          {KINDS.map(([kind, label]) => {
            const price = Number(draft[kind]);
            const result = (price - position.entry) * position.size * direction;
            const order = current(kind);
            return (
              <div className="pp-field" key={kind}>
                <span>{label}
                  {price > 0 && !check(kind) ? <strong className={result >= 0 ? "is-up" : "is-down"}>{result >= 0 ? "+" : "-"}{usd(Math.abs(result))}</strong>
                    : order && <button type="button" className="pp-max" disabled={!!busy} onClick={() => remove(order)}>Remove</button>}
                </span>
                <span className="pp-input"><input className="embedded-control" inputMode="decimal" aria-label={`${label} price`} placeholder={order ? show(order.price) : "Price"} value={draft[kind]} onChange={(e) => setDraft({ ...draft, [kind]: amountOnly(e.target.value) })} /></span>
              </div>
            );
          })}
          <button type="button" className="pp-exits-save" disabled={!!busy || !!problem || (!draft.tp && !draft.sl)} onClick={save}>{busy || "Save"}</button>
          <p className="pp-note">{problem || "Closes the whole position at market. Lasts 28 days. In a fast market the price can differ."}</p>
        </div>
      )}
    </>
  );
}

function History({ markets, account, enabled, icon }: { markets: Market[]; account: number; enabled: boolean; icon: (market: Market) => ReactNode }) {
  const history = useQuery({ queryKey: ["perps-history", account], queryFn: () => readHistory(account), enabled, refetchInterval: 15_000 });
  const [card, setCard] = useState<PerpsCard | null>(null);
  if (!enabled) return <p className="pp-muted">Enable trading to see your history</p>;
  if (history.isError) return <p className="pp-muted">Could not load your history</p>;
  if (!history.data) return <p className="pp-muted">Loading…</p>;
  if (!history.data.length) return <p className="pp-muted">No trades yet</p>;
  const money = (value: number) => `${value > 0 ? "+" : value < 0 ? "-" : ""}${value !== 0 && Math.abs(value) < 0.01 ? `$${Math.abs(value).toFixed(4)}` : usd(Math.abs(value))}`;
  const total = history.data.reduce((sum, t) => sum + t.pnl, 0);
  const closed = history.data.filter((t) => t.pnl !== 0);
  const wins = closed.filter((t) => t.pnl > 0).length;

  return (
    <div className="pp-history">
      <div className="pp-history-total">
        <span>Realized PnL<b className={total > 0 ? "is-up" : total < 0 ? "is-down" : undefined}>{money(total)}</b></span>
        <span>Wins / Losses<b>{wins} / {closed.length - wins}</b></span>
        <small>Last {history.data.length} trades</small>
      </div>
      {history.data.map((t) => {
        const market = markets.find((m) => m.id === t.marketId);
        const show = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: market?.priceDecimals ?? 4 });
        // Selling closes a long and buying closes a short, so the entry price follows from the profit.
        const long = !t.buy;
        const entry = t.price - (long ? 1 : -1) * (t.pnl / t.size);
        const share = () => setCard({
          symbol: t.symbol, long, leverage: t.leverage!, pnl: t.pnl, percent: (t.pnl / ((entry * t.size) / t.leverage!)) * 100,
          entry: show(entry), now: show(t.price), logos: market ? cardLogoSources(market) : [], closed: true,
        });
        return (
          <div className="pp-order" key={t.id}>
            <span className="pp-pos-market">
              {market && icon(market)}
              <span><b>{t.symbol}</b><small className={t.buy ? "is-up" : "is-down"}>{t.buy ? "Buy" : "Sell"}</small></span>
            </span>
            <span><b>{show(t.price)}</b><small>Price</small></span>
            <span><b>{usd(t.value)}</b><small>{t.size} {t.symbol}</small></span>
            <span className="pp-history-end">
              {t.pnl !== 0 && (t.leverage ? (
                <button type="button" className="pp-history-share" aria-label={`Show ${t.symbol} PnL card`} onClick={share}>
                  <b className={t.pnl > 0 ? "is-up" : "is-down"}>{money(t.pnl)}</b><Share2 size={12} aria-hidden="true" />
                </button>
              ) : <b className={t.pnl > 0 ? "is-up" : "is-down"}>{money(t.pnl)}</b>)}
              <small>{new Date(t.time).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</small>
            </span>
          </div>
        );
      })}
      {card && <PnlPreview card={card} onClose={() => setCard(null)} />}
    </div>
  );
}

export function Positions({ markets, trading, icon }: { markets: Market[]; trading: Trading; icon: (market: Market) => ReactNode }) {
  const { account: query, enabled, busy, run } = trading;
  const [confirming, setConfirming] = useState<number | null>(null);
  const [card, setCard] = useState<PerpsCard | null>(null);
  const [view, setView] = useState<"positions" | "history">("positions");
  const account = query.data;
  const held = account?.positions.map((p) => p.marketId) ?? [];
  const triggers = useQuery({ queryKey: ["perps-triggers", account?.index, held.join()], queryFn: () => readTriggers(account!.index, held), enabled: enabled && held.length > 0, refetchInterval: 10_000 });
  const waiting = account?.orderMarkets ?? [];
  const orders = useQuery({ queryKey: ["perps-orders", account?.index, waiting.join()], queryFn: () => readLimitOrders(account!.index, waiting), enabled: enabled && waiting.length > 0, refetchInterval: 10_000 });
  if (!account) return null;
  const pending = waiting.length ? orders.data ?? [] : [];

  const cancel = (order: LimitOrder) =>
    void run("Cancelling…", async () => {
      await cancelOrder(account.index, order);
      return "Order cancelled.";
    });

  const close = (position: Position) => {
    const market = markets.find((m) => m.id === position.marketId);
    if (!market) return;
    if (confirming !== position.marketId) return setConfirming(position.marketId);
    setConfirming(null);
    void run("Closing…", async () => {
      await marketOrder(account.index, market, { buy: !position.long, size: position.size, reduceOnly: true });
      return `Close order sent for ${position.symbol}.`;
    });
  };

  return (
    <section className="pp-card pp-positions">
      <header>
        <div className="pp-views" role="group" aria-label="Positions or history">
          <button type="button" aria-pressed={view === "positions"} onClick={() => setView("positions")}>Positions{held.length > 0 && <i>{held.length}</i>}</button>
          <button type="button" aria-pressed={view === "history"} onClick={() => setView("history")}>History</button>
        </div>
        <span>Balance <b>{usd(account.collateral)}</b></span>
      </header>
      {view === "history" ? <History markets={markets} account={account.index} enabled={enabled} icon={icon} /> : !account.positions.length ? <p className="pp-muted">No open positions</p> : (
        <>
          <div className="pp-pos-row is-head" aria-hidden="true">
            <span>Market</span><span>Size</span><span>Entry / Now</span><span>Liq. Price</span><span>PnL</span><span>TP / SL</span><span />
          </div>
          {account.positions.map((p) => {
            const market = markets.find((m) => m.id === p.marketId);
            const show = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: market?.priceDecimals ?? 4 });
            const margin = (p.size * p.entry) / p.leverage;
            const sign = p.pnl >= 0 ? "+" : "-";
            const closeButton = <button type="button" className="pp-pos-close" disabled={!enabled || !!busy} onClick={() => close(p)}>{confirming === p.marketId ? "Confirm" : "Close"}</button>;
            return (
              <div className="pp-pos-row" key={p.marketId}>
                <span className="pp-pos-market">
                  {market && icon(market)}
                  <span><b>{p.symbol}</b><small className={p.long ? "is-up" : "is-down"}>{p.long ? "Long" : "Short"} {p.leverage}x</small></span>
                </span>
                <span data-label="Size"><b>{usd(p.value)}</b><small>{p.size} {p.symbol}</small></span>
                <span data-label="Entry / Now"><b>{show(p.entry)}</b><small>{market ? show(market.price) : "..."}</small></span>
                <span data-label="Liq. Price"><b className="pp-gold">{p.liquidation > 0 ? show(p.liquidation) : "None"}</b></span>
                <span data-label="PnL" className={p.pnl >= 0 ? "is-up" : "is-down"}>
                  <button type="button" className="pp-pnl" aria-label={`Show ${p.symbol} PnL card`} onClick={() => setCard({
                    symbol: p.symbol, long: p.long, leverage: p.leverage, pnl: p.pnl, percent: margin > 0 ? (p.pnl / margin) * 100 : null,
                    entry: show(p.entry), now: market ? show(market.price) : "...", logos: market ? cardLogoSources(market) : [],
                  })}>
                    <span>
                      <b>{sign}{p.pnl !== 0 && Math.abs(p.pnl) < 0.01 ? `$${Math.abs(p.pnl).toFixed(4)}` : usd(Math.abs(p.pnl))}</b>
                      {margin > 0 && <small>{sign}{Math.abs((p.pnl / margin) * 100).toFixed(2)}%</small>}
                    </span>
                    <Share2 size={13} aria-hidden="true" />
                  </button>
                </span>
                {market ? (
                  <Exits position={p} market={market} account={account.index} orders={triggers.data?.filter((o) => o.marketId === p.marketId) ?? []} trading={trading}>{closeButton}</Exits>
                ) : <><span />{closeButton}</>}
              </div>
            );
          })}
          {triggers.isError && <p className="pp-note is-down">Could not load your TP / SL orders.</p>}
        </>
      )}
      {view === "positions" && pending.length > 0 && (
        <div className="pp-orders">
          <h3>Open Orders<i>{pending.length}</i></h3>
          {pending.map((o) => {
            const market = markets.find((m) => m.id === o.marketId);
            return (
              <div className="pp-order" key={o.id}>
                <span className="pp-pos-market">
                  {market && icon(market)}
                  <span><b>{market?.symbol ?? "Market"}</b><small className={o.buy ? "is-up" : "is-down"}>Limit {o.buy ? "Long" : "Short"}</small></span>
                </span>
                <span><b>{o.price.toLocaleString("en-US", { maximumFractionDigits: market?.priceDecimals ?? 4 })}</b><small>Price</small></span>
                <span><b>{usd(o.size * o.price)}</b><small>{o.size} {market?.symbol}</small></span>
                <button type="button" className="pp-pos-close" disabled={!enabled || !!busy} onClick={() => cancel(o)}>Cancel</button>
              </div>
            );
          })}
        </div>
      )}
      {orders.isError && <p className="pp-note is-down">Could not load your open orders.</p>}
      {card && <PnlPreview card={card} onClose={() => setCard(null)} />}
    </section>
  );
}
