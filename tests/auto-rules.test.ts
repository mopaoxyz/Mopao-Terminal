import test from "node:test";
import assert from "node:assert/strict";
import { allow, emptyState, newRule, triggered, validRule, dayKey, type AutoState } from "../web/src/lib/auto-rules.js";

const CA = "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096";
const rule = (kind: "below" | "above" = "below", usd = 10) => newRule({ chain: "4663", token: CA, symbol: "MOPAO", usd, kind, price: 0.00001 }, 1_000);
const on = (patch: Partial<AutoState["settings"]> = {}): AutoState => ({ ...emptyState(), settings: { ...emptyState().settings, enabled: true, ...patch } });
const market = { price: 0.000009, liquidityUsd: 8000 };

test("a rule fires only when its price is reached", () => {
  assert.equal(triggered(rule("below"), 0.000009), true);
  assert.equal(triggered(rule("below"), 0.000011), false);
  assert.equal(triggered(rule("above"), 0.000011), true);
});

test("nothing is sent while auto rules are off", () => {
  const verdict = allow(rule(), emptyState(), market, 2_000);
  assert.equal(verdict.ok, false);
});

test("a normal rule is allowed", () => {
  assert.deepEqual(allow(rule(), on(), market, 2_000), { ok: true });
});

test("per-order limit ends the rule, daily limit only waits", () => {
  const big = allow(rule("below", 100), on(), market, 2_000);
  assert.equal(big.ok === false && big.permanent, true);
  const state = on({ maxPerDayUsd: 15 });
  state.spent = { day: dayKey(2_000), usd: 10 };
  const day = allow(rule(), state, market, 2_000);
  assert.equal(day.ok === false && day.permanent, false);
});

test("yesterday's spending does not count today", () => {
  const state = on({ maxPerDayUsd: 15 });
  state.spent = { day: "2000-01-01", usd: 14 };
  assert.deepEqual(allow(rule(), state, market, 2_000), { ok: true });
});

test("thin or unknown liquidity blocks the order", () => {
  assert.equal(allow(rule(), on(), { price: 0.000009, liquidityUsd: 100 }, 2_000).ok, false);
  assert.equal(allow(rule(), on(), { price: 0.000009, liquidityUsd: null }, 2_000).ok, false);
});

test("an expired rule is a permanent refusal", () => {
  const verdict = allow(rule(), on(), market, 1_000 + 8 * 24 * 3600_000);
  assert.equal(verdict.ok === false && verdict.permanent, true);
});

test("rules with a bad token, amount or price are rejected", () => {
  assert.equal(validRule(rule()), true);
  assert.equal(validRule({ ...rule(), token: "not-an-address" }), false);
  assert.equal(validRule({ ...rule(), usd: 0 }), false);
  assert.equal(validRule({ ...rule(), trigger: { kind: "below", price: -1 } }), false);
});

test("a sell rule needs a percent, ignores spend limits and is still gated by the switch", () => {
  const sell = newRule({ chain: "4663", token: CA, symbol: "MOPAO", side: "sell", percent: 50, kind: "above", price: 0.01 }, 1_000);
  assert.equal(validRule(sell), true);
  assert.equal(validRule({ ...sell, percent: 0 }), false);
  assert.equal(validRule({ ...sell, percent: 101 }), false);
  assert.equal(allow(sell, emptyState(), { price: 0.02, liquidityUsd: 8000 }, 2_000).ok, false);
  const tight = on({ maxPerOrderUsd: 1, maxPerDayUsd: 1 });
  assert.deepEqual(allow(sell, tight, { price: 0.02, liquidityUsd: 8000 }, 2_000), { ok: true });
});
