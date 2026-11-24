import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import type { SwapQuote } from "./swap.js";

interface SwapEvent { hash: string; day: string; at: string; pair: string; trader: string }
interface DayStats { visitors: string[]; swaps: number; traders: string[]; pairs: Record<string, number> }
interface State { days: Record<string, DayStats>; transactions: SwapEvent[] }
const FILE = process.env.ADMIN_METRICS_FILE?.trim() || ".cache/admin-metrics.json";
const KEEP_DAYS = 30;
const SWAP_INTENT_TTL_MS = 5 * 60_000;
const MAX_SWAP_INTENTS = 500;
interface SwapIntent { taker: string; to: string; data: string; value: string; expiresAt: number }
const swapIntents = new Map<string, SwapIntent>();
function emptyDay(): DayStats { return { visitors: [], swaps: 0, traders: [], pairs: {} }; }
function load(): State {
  try {
    const state = JSON.parse(readFileSync(FILE, "utf8")) as State;
    if (state && state.days && Array.isArray(state.transactions)) return state;
  } catch { /* first run */ }
  return { days: {}, transactions: [] };
}
let state = load();
function save() {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    const temporary = `${FILE}.tmp`;
    writeFileSync(temporary, JSON.stringify(state));
    renameSync(temporary, FILE);
  } catch (error) { console.warn("[admin-metrics] could not save:", error instanceof Error ? error.message : error); }
}
const dayKey = (at = Date.now()) => new Date(at).toISOString().slice(0, 10);
const digest = (value: string) => createHash("sha256").update(value.toLowerCase()).digest("hex");
function txIntentKey(taker: string, to: string, data: string, value: string): string {
  return [taker.toLowerCase(), to.toLowerCase(), data.toLowerCase(), value].join(":");
}

/** Keep a short-lived server record so public reporting accepts only MOPAO-quoted swaps. */
export function rememberSwapQuote(quote: SwapQuote, taker: string): void {
  const now = Date.now();
  for (const [key, intent] of swapIntents) if (intent.expiresAt <= now) swapIntents.delete(key);
  if (swapIntents.size >= MAX_SWAP_INTENTS) {
    const oldestKey = swapIntents.keys().next().value;
    if (oldestKey) swapIntents.delete(oldestKey);
  }
  const value = BigInt(quote.transaction.value).toString();
  const intent: SwapIntent = { taker: taker.toLowerCase(), to: quote.transaction.to, data: quote.transaction.data, value, expiresAt: now + SWAP_INTENT_TTL_MS };
  swapIntents.set(txIntentKey(intent.taker, intent.to, intent.data, intent.value), intent);
}
function prune() {
  const cutoff = dayKey(Date.now() - KEEP_DAYS * 86_400_000);
  for (const day of Object.keys(state.days)) if (day < cutoff) delete state.days[day];
  state.transactions = state.transactions.filter((event) => event.day >= cutoff);
}

/** Store only a one-way hash of the browser-generated anonymous visitor ID. */
export function recordVisitor(visitorId: string | undefined) {
  if (!visitorId || !/^[a-f0-9-]{36}$/i.test(visitorId)) return;
  const day = state.days[dayKey()] ??= emptyDay();
  const visitor = digest(visitorId);
  if (!day.visitors.includes(visitor)) day.visitors.push(visitor);
  prune();
  save();
}

/** Validate the confirmed transaction on Robinhood Chain before counting a swap. */
export async function recordConfirmedSwap(input: { hash: string; sellSymbol: string; buySymbol: string }) {
  const hash = input.hash.toLowerCase();
  if (!/^0x[a-f0-9]{64}$/.test(hash)) throw Object.assign(new Error("Enter a valid transaction hash."), { status: 400 });
  if (state.transactions.some((event) => event.hash === hash)) return { recorded: false, duplicate: true };
  const response = await fetch(`https://robinhoodchain.blockscout.com/api/v2/transactions/${hash}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Object.assign(new Error("Could not verify this transaction on Robinhood Chain."), { status: response.status === 404 ? 404 : 502 });
  const tx = await response.json() as { status?: unknown; from?: { hash?: unknown }; to?: { hash?: unknown } | null; raw_input?: unknown; input?: unknown; value?: unknown };
  if (tx.status !== "ok" || typeof tx.from?.hash !== "string" || !/^0x[a-f0-9]{40}$/i.test(tx.from.hash)) throw Object.assign(new Error("Only confirmed successful swaps can be added to the report."), { status: 422 });
  const recipient = typeof tx.to?.hash === "string" ? tx.to.hash : "";
  const calldata = typeof tx.raw_input === "string" ? tx.raw_input : typeof tx.input === "string" ? tx.input : "";
  let value: string;
  try { value = BigInt(typeof tx.value === "string" || typeof tx.value === "number" ? tx.value : "").toString(); }
  catch { throw Object.assign(new Error("Could not verify the swap transaction details."), { status: 422 }); }
  const intentKey = txIntentKey(tx.from.hash, recipient, calldata, value);
  const intent = swapIntents.get(intentKey);
  if (!intent || intent.expiresAt <= Date.now()) throw Object.assign(new Error("This transaction does not match a recent MOPAO swap quote."), { status: 422 });
  if (state.transactions.some((event) => event.hash === hash)) return { recorded: false, duplicate: true };
  const sell = input.sellSymbol.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, "").slice(0, 16);
  const buy = input.buySymbol.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, "").slice(0, 16);
  if (!sell || !buy) throw Object.assign(new Error("Swap token symbols are required."), { status: 400 });
  const day = dayKey();
  const pair = `${sell}/${buy}`;
  const stats = state.days[day] ??= emptyDay();
  const trader = digest(tx.from.hash);
  stats.swaps += 1;
  if (!stats.traders.includes(trader)) stats.traders.push(trader);
  stats.pairs[pair] = (stats.pairs[pair] ?? 0) + 1;
  state.transactions.unshift({ hash, day, at: new Date().toISOString(), pair, trader });
  swapIntents.delete(intentKey);
  prune();
  save();
  return { recorded: true, duplicate: false };
}

export function adminMetrics(now = Date.now()) {
  const day = dayKey(now);
  const daily = (offset: number) => {
    const key = dayKey(now - offset * 86_400_000);
    const stats = state.days[key] ?? emptyDay();
    return { date: key, uniqueVisitors: stats.visitors.length, swaps: stats.swaps, traders: stats.traders.length };
  };
  const today = state.days[day] ?? emptyDay();
  return {
    today: { uniqueVisitors: today.visitors.length, swaps: today.swaps, traders: today.traders.length, pairs: today.pairs },
    last7: Array.from({ length: 7 }, (_, offset) => daily(offset)),
    transactions: state.transactions.slice(0, 100).map(({ hash, day: date, at, pair }) => ({ hash, date, at, pair })),
    privacy: "Visitor and trader identifiers are stored only as one-way hashes; raw wallet addresses are not saved.",
  };
}
