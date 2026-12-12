import test from "node:test";
import assert from "node:assert/strict";
import { perpsAction } from "../src/agent/perps-analysis.js";

const short = { market: "BTC", signal: "SHORT", trade: { entryZone: [46687.5, 46951.2], stopLoss: 47557.8, takeProfit1: 45711.7, takeProfit2: 44604, suggestedMaxLeverage: 10 } };

test("a SHORT result becomes an order card", () => {
  assert.deepEqual(perpsAction(short), { symbol: "BTC", side: "short", entry: [46687.5, 46951.2], stop: 47557.8, tp1: 45711.7, tp2: 44604, maxLeverage: 10, interval: "1h" });
});

test("WAIT, a missing trade or a stop on the wrong side gives no card", () => {
  assert.equal(perpsAction({ market: "NVDA", signal: "WAIT", trade: null }), null);
  assert.equal(perpsAction({ ...short, trade: { ...short.trade, stopLoss: 46000 } }), null);
  assert.equal(perpsAction({ ...short, market: "btc/usd" }), null);
  assert.equal(perpsAction(null), null);
});

test("leverage is capped at 10", () => {
  assert.equal(perpsAction({ ...short, trade: { ...short.trade, suggestedMaxLeverage: 40 } })?.maxLeverage, 10);
});

import { isPerpsQuestion, normalizeBar } from "../src/agent/perps-analysis.js";

test("bar sizes are rounded to one the feed has", () => {
  assert.equal(normalizeBar("15m"), "15m");
  assert.equal(normalizeBar("15"), "15m");
  assert.equal(normalizeBar("30m"), "15m");
  assert.equal(normalizeBar("2h"), "1h");
  assert.equal(normalizeBar("3 hours"), "4h");
  assert.equal(normalizeBar("1w"), "1d");
  assert.equal(normalizeBar("nonsense"), "1h");
});

test("a chart read of a stock counts as a Perps question, a token scan does not", () => {
  assert.equal(isPerpsQuestion("analyze NVDA 1h chart"), true);
  assert.equal(isPerpsQuestion("analisa TSLA 15m"), true);
  assert.equal(isPerpsQuestion("BTC entry stop loss target 4h"), true);
  assert.equal(isPerpsQuestion("analyze 0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096 1h chart"), false);
  assert.equal(isPerpsQuestion("is $MOPAO safe"), false);
});
