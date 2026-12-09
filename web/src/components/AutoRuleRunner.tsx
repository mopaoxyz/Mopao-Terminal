import { useEffect, useRef } from "react";
import { useQuickBuy } from "./QuickBuy";
import { AGENT_RULES, allow, dayKey, readState, writeState, type AutoRule } from "../lib/auto-rules";
import { NATIVE_RESERVE, quickBuy } from "../lib/quick-buy";
import { quickSell } from "../lib/quick-sell";

/**
 * Runs the auto buy rules while Mopao is open. Signing happens in this browser, so closing the tab pauses every rule.
 * An order is marked "executing" before it is sent and the whole check runs under a cross-tab lock, so a rule can never fire twice.
 */

const TICK_MS = 20_000;

async function readMarket(rule: AutoRule): Promise<{ price: number; liquidityUsd: number | null } | null> {
  try {
    const response = await fetch(`/api/markets?chain=${rule.chain}&kind=all&page=1&search=${encodeURIComponent(rule.token)}`);
    if (!response.ok) return null;
    const data = await response.json() as { pools?: Array<Record<string, any>> };
    const evm = rule.token.startsWith("0x");
    const pool = data.pools?.find((p) => evm ? String(p.base?.address).toLowerCase() === rule.token.toLowerCase() : p.base?.address === rule.token);
    const price = Number(pool?.price);
    if (!pool || !Number.isFinite(price) || price <= 0) return null;
    const liquidity = Number(pool.liquidity);
    return { price, liquidityUsd: Number.isFinite(liquidity) && liquidity > 0 ? liquidity : null };
  } catch { return null; }
}

function patchRule(id: string, patch: Partial<AutoRule>) {
  const state = readState();
  writeState({ ...state, rules: state.rules.map((rule) => rule.id === id ? { ...rule, ...patch } : rule) });
}

export function AutoRuleRunner() {
  return AGENT_RULES ? <AutoRuleEngine /> : null;
}

function AutoRuleEngine() {
  const quick = useQuickBuy();
  const latest = useRef(quick);
  latest.current = quick;

  useEffect(() => {
    let alive = true;
    async function tick() {
      const first = readState();
      if (!first.settings.enabled || !first.rules.some((rule) => rule.status === "active")) return;
      const ctx = latest.current;
      if (!ctx.wallet.evmAddress && !ctx.wallet.solAddress) return;
      for (const candidate of first.rules.filter((rule) => rule.status === "active")) {
        if (!alive) return;
        if (Date.now() >= candidate.expiresAt) { patchRule(candidate.id, { status: "expired", finishedAt: Date.now(), note: "The rule expired." }); continue; }
        const market = await readMarket(candidate);
        if (!market) continue;
        // Re-read right before deciding: the user may have stopped the rule or changed a limit meanwhile.
        const state = readState();
        const rule = state.rules.find((item) => item.id === candidate.id);
        if (!rule || rule.status !== "active") continue;
        const verdict = allow(rule, state, market);
        if (!verdict.ok) {
          if (verdict.permanent) patchRule(rule.id, { status: "failed", finishedAt: Date.now(), note: verdict.reason });
          else if (verdict.reason !== "Price not reached." && verdict.reason !== "Auto rules are off.") patchRule(rule.id, { note: verdict.reason });
          continue;
        }
        const selling = rule.side === "sell";
        const nativePrice = ctx.price(rule.chain), balance = ctx.balance(rule.chain);
        if (balance === null || (!selling && !nativePrice)) continue;
        const needed = (NATIVE_RESERVE[rule.chain] ?? 0) + (selling ? 0 : rule.usd / nativePrice!);
        if (balance < needed) { patchRule(rule.id, { note: selling ? "Not enough of the network coin to pay the fee for this sale." : "Not enough balance for this order plus fees." }); continue; }

        patchRule(rule.id, { status: "executing", note: undefined });
        let sent = false;
        try {
          sent = selling
            ? await quickSell({ chain: rule.chain, token: rule.token, symbol: rule.symbol, percent: rule.percent!, wallet: ctx.wallet, client: ctx.client })
            : await quickBuy({ chain: rule.chain, token: rule.token, symbol: rule.symbol, usd: rule.usd, nativePrice: nativePrice!, wallet: ctx.wallet, client: ctx.client });
        } catch { sent = false; }
        const after = readState();
        const today = dayKey();
        writeState({
          ...after,
          spent: sent && !selling ? { day: today, usd: (after.spent.day === today ? after.spent.usd : 0) + rule.usd } : after.spent,
          rules: after.rules.map((item) => item.id === rule.id ? { ...item, status: sent ? "done" : "failed", finishedAt: Date.now(), note: sent ? undefined : "The order did not go through. See the notification." } : item),
        });
        return; // at most one order per round
      }
    }
    const run = () => {
      const locks = (navigator as Navigator & { locks?: LockManager }).locks;
      if (locks) void locks.request("mopao-auto-rules", { ifAvailable: true }, async (lock) => { if (lock) await tick(); });
      else void tick();
    };
    const timer = setInterval(run, TICK_MS);
    run();
    return () => { alive = false; clearInterval(timer); };
  }, []);

  return null;
}
