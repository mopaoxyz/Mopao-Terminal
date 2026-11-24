import { test } from "node:test";
import assert from "node:assert/strict";
import { poolPriceEvidence, formatPoolAssessment, requestLanguage, observedTradeSetup } from "../src/agent/pool-analysis.js";

test("pool evidence sorts candles and computes return and close drawdown independently", () => {
  const evidence = poolPriceEvidence([
    { time: "2026-10-02", open: 20, high: 21, low: 10, close: 10, volume: 30 },
    { time: "2026-10-01", open: 10, high: 22, low: 9, close: 20, volume: 40 },
  ]);
  assert.equal(evidence.available, true);
  if (!evidence.available) return;
  assert.equal(evidence.returnPct, 0);
  assert.equal(evidence.maxCloseDrawdownPct, -50);
  assert.deepEqual(evidence.observedLow, { price: 9, at: "2026-10-01" });
  assert.equal(evidence.observedHigh.price, 22);
});

test("missing or invalid candles do not produce invented reference levels", () => {
  assert.equal(poolPriceEvidence([]).available, false);
  assert.equal(poolPriceEvidence([{ time: "invalid", open: 1, high: 1, low: 0, close: NaN, volume: 1 }]).available, false);
});

test("language follows the current request, with explicit language taking priority", () => {
  assert.equal(requestLanguage("Analisis MOPAO: risk buy entry sell"), "Indonesian");
  assert.equal(requestLanguage("Analyze MOPAO risk and exit conditions"), "English");
  assert.equal(requestLanguage("Analisis MOPAO, answer in English"), "English");
  assert.equal(requestLanguage("Analyze MOPAO, jawab dalam bahasa Indonesia"), "Indonesian");
});

test("saved listing without candles cannot be presented as current trade evidence", () => {
  const result = formatPoolAssessment({ name: "MOPAO", priceUsd: .000007, liquidityUsd: 7000, volume24hUsd: 4000, dataStatus: "saved_listing_snapshot" }, poolPriceEvidence([]), true);
  assert.match(result, /snapshot tersimpan/);
  assert.match(result, /waktu pembaruan harga belum terverifikasi/);
  assert.match(result, /Riwayat candle belum memadai/);
  assert.doesNotMatch(result, /5%|20%|order.book|limit order|\|---|listed yesterday/i);
});

test("fresh pool with old candles does not give a current numerical entry", () => {
  const evidence = poolPriceEvidence([
    { time: "2026-01-01", open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { time: "2026-01-02", open: 11, high: 13, low: 10, close: 12, volume: 100 },
  ]);
  const result = formatPoolAssessment({ name: "PONS", priceUsd: 12, liquidityUsd: 100000, volume24hUsd: 500000, dataUpdatedAt: new Date().toISOString() }, evidence, false);
  assert.match(result, /\+20.00%/);
  assert.match(result, /not necessarily a 24h return/);
  assert.match(result, /latest candle is old/);
  assert.doesNotMatch(result, /\*\*Yang|\*\*Kapan|slippage of/i);
});

test("risk-only question does not receive canned entry and exit sections", () => {
  const result = formatPoolAssessment({ name: "MOPAO", priceUsd: 1, liquidityUsd: 7000, volume24hUsd: 4000 }, poolPriceEvidence([]), false, "Analyze the liquidity risk");
  assert.match(result, /Liquidity and activity/);
  assert.doesNotMatch(result, /\*\*Entry|\*\*Exit/);
});

test("observed pullback is computed from candles and labelled as sample evidence", () => {
  const evidence = poolPriceEvidence([
    { time: "2026-01-01", open: 10, high: 20, low: 9, close: 18, volume: 100 },
    { time: "2026-01-02", open: 18, high: 19, low: 14, close: 15, volume: 100 },
  ]);
  const result = formatPoolAssessment({ name: "PONS", priceUsd: 15, liquidityUsd: 7000, volume24hUsd: 4000 }, evidence, false, "Assess entry");
  assert.match(result, /25.00% below the sample high/);
  assert.match(result, /\*\*ENTRY AREA:/);
  assert.match(result, /\*\*STOP LOSS:/);
});

test("entry invalidation question includes the relevant invalidation section", () => {
  const result = formatPoolAssessment({ name: "PONS", priceUsd: 1, liquidityUsd: 1000000, volume24hUsd: 4000000 }, poolPriceEvidence([]), false, "What would support or invalidate an entry?");
  assert.match(result, /\*\*ENTRY AREA:/);
  assert.match(result, /\*\*INVALIDATION:/);
  assert.doesNotMatch(result, /A numeric exit is verified/);
});

test("numeric plan uses a reclaimed pivot body and actual low, never a percentage buffer", () => {
  const t = Date.now();
  const candles = [[12,13,11,12],[10,11,8,9],[10,13,9,12],[12,14,11,13],[13,15,12,14]].map(([open,high,low,close],i) => ({time:new Date(t-(4-i)*900000).toISOString(),open,high,low,close,volume:100}));
  const evidence = poolPriceEvidence(candles);
  assert.deepEqual(observedTradeSetup(evidence), {entryLow:9,entryHigh:10,stopThreshold:8,targetReference:15,pivotAt:candles[1].time});
  const result = formatPoolAssessment({name:"TEST",priceUsd:14,liquidityUsd:100000,volume24hUsd:500000,dataUpdatedAt:new Date(t).toISOString()}, evidence, false, "entry stop loss");
  assert.match(result, /\*\*ENTRY AREA:\*\* \$9–\$10/);
  assert.match(result, /break below \$8;/);
  assert.match(result, /\n\n\*\*STOP LOSS:/);
  assert.match(result, /not guaranteed/);
  const old = formatPoolAssessment({name:"TEST",priceUsd:14,liquidityUsd:100000,volume24hUsd:500000,dataStatus:"saved_listing_snapshot"},evidence,false,"entry");
  assert.match(old,/TRADING PLAN · WAIT/);
  assert.doesNotMatch(old,/ENTRY AREA:\*\* \$9/);
});
