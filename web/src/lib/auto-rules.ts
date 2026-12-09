/**
 * Auto buy rules. They live in this browser and run only while Mopao is open: the wallet signs here, and the server never holds a key.
 * Everything that decides whether an order may go out is a plain function below so it can be tested.
 */

/** Off unless the build sets VITE_AGENT_RULES=1. Keeps rules, the /auto page and the runner hidden until the agent is announced. */
export const AGENT_RULES = import.meta.env.VITE_AGENT_RULES === "1";

export interface AutoRule {
  id: string;
  chain: string;
  token: string;
  symbol: string;
  /** "buy" spends `usd`; "sell" sells `percent` of the position and spends nothing. */
  side: "buy" | "sell";
  usd: number;
  percent?: number;
  trigger: { kind: "below" | "above"; price: number };
  createdAt: number;
  expiresAt: number;
  status: "active" | "executing" | "done" | "failed" | "stopped" | "expired";
  note?: string;
  finishedAt?: number;
}

export interface AutoSettings {
  enabled: boolean;
  maxPerOrderUsd: number;
  maxPerDayUsd: number;
  minLiquidityUsd: number;
}

export interface AutoState { settings: AutoSettings; rules: AutoRule[]; spent: { day: string; usd: number } }

export const RULE_LIFETIME_MS = 7 * 24 * 3600_000;
export const MAX_ACTIVE_RULES = 10;
export const DEFAULT_SETTINGS: AutoSettings = { enabled: false, maxPerOrderUsd: 25, maxPerDayUsd: 50, minLiquidityUsd: 5000 };
const KEY = "mopao.auto-rules.v1";
const TOKEN = /^0x[a-fA-F0-9]{40}$|^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

export function emptyState(): AutoState { return { settings: { ...DEFAULT_SETTINGS }, rules: [], spent: { day: dayKey(), usd: 0 } }; }

export function readState(): AutoState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null") as Partial<AutoState> | null;
    if (!raw) return emptyState();
    const state: AutoState = {
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) },
      rules: Array.isArray(raw.rules) ? raw.rules.map((rule) => ({ ...rule, side: rule?.side === "sell" ? "sell" as const : "buy" as const })).filter(validRule) : [],
      spent: raw.spent && typeof raw.spent.usd === "number" && typeof raw.spent.day === "string" ? raw.spent : { day: dayKey(), usd: 0 },
    };
    // A rule that was mid-send when the tab closed may or may not have gone out: never send it a second time.
    state.rules = state.rules.map((rule) => rule.status === "executing" ? { ...rule, status: "failed" as const, note: "Interrupted while sending. Check Portfolio before creating it again.", finishedAt: Date.now() } : rule);
    return state;
  } catch { return emptyState(); }
}

export function writeState(state: AutoState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); window.dispatchEvent(new Event("mopao-auto-rules")); } catch { /* storage unavailable */ }
}

export function validRule(rule: unknown): rule is AutoRule {
  const r = rule as AutoRule;
  if (!r || (r.side !== "buy" && r.side !== "sell")) return false;
  const amountOk = r.side === "sell" ? r.percent !== undefined && r.percent > 0 && r.percent <= 100 : r.usd > 0 && r.usd <= 100000;
  return typeof r.id === "string" && typeof r.chain === "string" && typeof r.token === "string" && TOKEN.test(r.token)
    && amountOk &&(r.trigger?.kind === "below" || r.trigger?.kind === "above") && r.trigger.price > 0 && Number.isFinite(r.trigger.price);
}

export function newRule(input: { chain: string; token: string; symbol: string; side?: "buy" | "sell"; usd?: number; percent?: number; kind: "below" | "above"; price: number }, now = Date.now()): AutoRule {
  const side = input.side ?? "buy";
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    chain: input.chain, token: input.token, symbol: input.symbol, side,
    usd: side === "buy" ? input.usd ?? 0 : 0, ...(side === "sell" ? { percent: input.percent } : {}),
    trigger: { kind: input.kind, price: input.price },
    createdAt: now, expiresAt: now + RULE_LIFETIME_MS, status: "active",
  };
}

export const triggered = (rule: AutoRule, price: number) => rule.trigger.kind === "below" ? price <= rule.trigger.price : price >= rule.trigger.price;

export type Verdict = { ok: true } | { ok: false; reason: string; permanent: boolean };

/** Whether an order for this rule may be sent right now. A permanent refusal ends the rule; a temporary one just waits. */
export function allow(rule: AutoRule, state: AutoState, market: { price: number; liquidityUsd: number | null }, now = Date.now()): Verdict {
  const { settings } = state;
  if (!settings.enabled) return { ok: false, reason: "Auto rules are off.", permanent: false };
  if (now >= rule.expiresAt) return { ok: false, reason: "The rule expired.", permanent: true };
  if (!triggered(rule, market.price)) return { ok: false, reason: "Price not reached.", permanent: false };
  const buying = rule.side === "buy";
  if (buying && rule.usd > settings.maxPerOrderUsd) return { ok: false, reason: `$${rule.usd} is above your per-order limit of $${settings.maxPerOrderUsd}.`, permanent: true };
  const spent = state.spent.day === dayKey(now) ? state.spent.usd : 0;
  if (buying && spent + rule.usd > settings.maxPerDayUsd) return { ok: false, reason: `This would pass your daily limit of $${settings.maxPerDayUsd}.`, permanent: false };
  if (market.liquidityUsd === null || market.liquidityUsd < settings.minLiquidityUsd) return { ok: false, reason: `Liquidity is below your minimum of $${settings.minLiquidityUsd}, or unknown.`, permanent: false };
  return { ok: true };
}
