import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import clsx from "clsx";
import { AGENT_RULES, MAX_ACTIVE_RULES, dayKey, readState, writeState, type AutoRule, type AutoSettings, type AutoState } from "../lib/auto-rules";
import { chainMeta } from "../lib/chains";

/** Where Auto buy rules are switched on, limited and stopped. Rules run only while Mopao is open in this browser. */

export function useAutoState(): [AutoState, (next: AutoState) => void] {
  const [state, setState] = useState<AutoState>(readState);
  useEffect(() => {
    const refresh = () => setState(readState());
    window.addEventListener("mopao-auto-rules", refresh);
    window.addEventListener("storage", refresh);
    return () => { window.removeEventListener("mopao-auto-rules", refresh); window.removeEventListener("storage", refresh); };
  }, []);
  return [state, (next) => { writeState(next); setState(next); }];
}

const money = (value: number) => "$" + value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const priceText = (value: number) => "$" + new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 }).format(value);
const STATUS: Record<AutoRule["status"], string> = { active: "Watching", executing: "Sending", done: "Done", failed: "Stopped", stopped: "Stopped by you", expired: "Expired" };

function Field({ label, value, onChange, hint }: { label: string; value: number; onChange: (value: number) => void; hint: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <label className="block text-[12.5px] text-ink-2">
      <span className="font-medium text-ink">{label}</span>
      <div className="mt-1 flex items-center gap-1.5">
        <span className="text-ink-3">$</span>
        <input value={draft} inputMode="decimal" onChange={(event) => { if (/^\d*\.?\d{0,2}$/.test(event.target.value)) setDraft(event.target.value); }}
          onBlur={() => { const n = Number(draft); if (n > 0 && n <= 100000) onChange(n); else setDraft(String(value)); }}
          className="w-28 rounded-xl border border-line bg-bg-2 px-3 py-1.5 font-mono text-[13px] text-ink outline-none focus:border-line-2" />
      </div>
      <span className="mt-1 block text-[11.5px] text-ink-3">{hint}</span>
    </label>
  );
}

export default function AutoRules() {
  if (!AGENT_RULES) return <Navigate to="/" replace />;
  return <AutoRulesPage />;
}

function AutoRulesPage() {
  const [state, save] = useAutoState();
  const [understood, setUnderstood] = useState(false);
  const { settings, rules } = state;
  const spent = state.spent.day === dayKey() ? state.spent.usd : 0;
  const set = (patch: Partial<AutoSettings>) => save({ ...state, settings: { ...settings, ...patch } });
  const stop = (id: string) => save({ ...state, rules: state.rules.map((rule) => rule.id === id && rule.status === "active" ? { ...rule, status: "stopped", finishedAt: Date.now() } : rule) });
  const remove = (id: string) => save({ ...state, rules: state.rules.filter((rule) => rule.id !== id) });
  const active = rules.filter((rule) => rule.status === "active" || rule.status === "executing").length;

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-5 py-2">
      <div>
        <h1 className="text-[22px] font-semibold text-ink">Auto rules</h1>
        <p className="mt-1 text-[13px] text-ink-2">Set a price and Mopao buys or sells for you when it is reached, inside the limits you choose. Ask Mopao AI to create a rule, for example "buy $10 of mopao when price below 0.00001" or "sell 50% of mopao when price above 0.01".</p>
      </div>

      <div className="glass-2 rounded-2xl border border-down/40 p-4 text-[12.5px] text-ink-2">
        <div className="mb-2 flex items-center gap-2 font-semibold text-ink"><AlertTriangle size={15} className="text-down" /> Read this before you turn it on</div>
        <ul className="list-disc space-y-1 pl-5">
          <li>Rules run <b>only while Mopao is open</b> in this browser. If you close the tab or the app, they pause.</li>
          <li>An order that goes out <b>cannot be undone</b>. Prices can move or a token can turn out bad before it fills.</li>
          <li>A sale uses the live price when it runs. It can fill lower than your trigger and cannot be undone.</li>
          <li>You can lose everything you spend. Only use money you can afford to lose.</li>
          <li>Mopao AI helps you set a rule up. It does not guarantee any result and this is not financial advice.</li>
        </ul>
      </div>

      <div className="glass-2 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold text-ink">Auto rules are {settings.enabled ? "on" : "off"}</div>
            <div className="text-[12px] text-ink-3">{active} active rule{active === 1 ? "" : "s"} · spent today {money(spent)} of {money(settings.maxPerDayUsd)}</div>
          </div>
          {settings.enabled
            ? <button type="button" onClick={() => set({ enabled: false })} className="pill bg-surface-2 px-4 py-2 text-[13px] font-semibold text-ink hover:bg-gold hover:text-bg">Turn off</button>
            : <button type="button" disabled={!understood} onClick={() => set({ enabled: true })} className="pill bg-gold px-4 py-2 text-[13px] font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-40">Turn on</button>}
        </div>
        {!settings.enabled && (
          <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl p-3 text-[13px] text-ink-2" style={{ border: "1.5px solid #e8590c", background: understood ? "rgba(232,89,12,.1)" : "transparent" }}>
            <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} className="native-check" />
            <span><strong className="block text-ink">{understood ? "Done. Now tap Turn on." : "Tick this box to enable Turn on"}</strong>I understand that orders are sent automatically, cannot be undone, and only run while Mopao is open.</span>
          </label>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Max per order" value={settings.maxPerOrderUsd} onChange={(value) => set({ maxPerOrderUsd: value })} hint="A rule above this never runs." />
          <Field label="Max per day" value={settings.maxPerDayUsd} onChange={(value) => set({ maxPerDayUsd: value })} hint="Resets at 00:00 UTC." />
          <Field label="Min liquidity" value={settings.minLiquidityUsd} onChange={(value) => set({ minLiquidityUsd: value })} hint="Skips tokens with less liquidity." />
        </div>
      </div>

      <div>
        <h2 className="mb-2 text-[14px] font-semibold text-ink">Your rules <span className="font-normal text-ink-3">(up to {MAX_ACTIVE_RULES} active)</span></h2>
        {rules.length === 0 && <div className="glass-2 rounded-2xl p-4 text-[12.5px] text-ink-3">No rules yet. Ask <Link to="/analyst" className="underline">Mopao AI</Link> to create one.</div>}
        <div className="space-y-2">
          {rules.slice().sort((a, b) => b.createdAt - a.createdAt).map((rule) => (
            <div key={rule.id} className="glass-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5 text-[12.5px]">
              <div className="min-w-0">
                <div className="font-semibold text-ink">{rule.side === "sell" ? `Sell ${rule.percent}% of your ${rule.symbol}` : `Buy ${money(rule.usd)} of ${rule.symbol}`} when price {rule.trigger.kind === "below" ? "≤" : "≥"} {priceText(rule.trigger.price)}</div>
                <div className="text-ink-3">{chainMeta(rule.chain).name} · <span className="font-mono">{rule.token.slice(0, 6)}…{rule.token.slice(-4)}</span> · expires {new Date(rule.expiresAt).toLocaleDateString()}</div>
                {rule.note && <div className="mt-0.5 text-down">{rule.note}</div>}
              </div>
              <div className="flex items-center gap-2">
                <span className={clsx("pill px-2.5 py-1 text-[11.5px]", rule.status === "active" ? "bg-gold/20 text-ink" : rule.status === "done" ? "bg-up/20 text-up" : "bg-surface-2 text-ink-3")}>{STATUS[rule.status]}</span>
                {rule.status === "active" && <button type="button" onClick={() => stop(rule.id)} className="pill bg-surface-2 px-3 py-1 text-[12px] text-ink hover:bg-gold hover:text-bg">Stop</button>}
                {rule.status !== "active" && rule.status !== "executing" && <button type="button" onClick={() => remove(rule.id)} className="text-[12px] text-ink-3 underline">Remove</button>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
