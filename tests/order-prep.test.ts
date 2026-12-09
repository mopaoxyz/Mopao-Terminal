import test from "node:test";
import assert from "node:assert/strict";
import { parseOrder } from "../src/agent/order-prep.js";

const CA = "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096";

test("a buy with a dollar amount and a contract", () => {
  assert.deepEqual(parseOrder(`buy $10 of ${CA}`), { amount: 10, address: CA });
  assert.deepEqual(parseOrder(`beli ${CA} 25 dollar`), { amount: 25, address: CA });
});

test("a buy with a ticker", () => {
  assert.deepEqual(parseOrder("buy $10 of PEPE"), { amount: 10, ticker: "PEPE" });
  assert.deepEqual(parseOrder("beli $5.50 $mopao dong"), { amount: 5.5, ticker: "mopao" });
  assert.deepEqual(parseOrder("I want to buy 20 usdc of wif"), { amount: 20, ticker: "wif" });
});

test("tickers can start with a digit", () => {
  assert.deepEqual(parseOrder("buy $10 of 401k"), { amount: 10, ticker: "401k" });
});

test("a buy without a ticker or contract still asks which token", () => {
  assert.deepEqual(parseOrder("buy $10"), { amount: 10, ticker: undefined });
});

test("questions that are not orders are left alone", () => {
  assert.equal(parseOrder("how do I buy $MOPAO?"), null);
  assert.equal(parseOrder("where can I buy tokens"), null);
  assert.equal(parseOrder(`scan ${CA}`), null);
  assert.equal(parseOrder("what are the fees?"), null);
});

test("a price condition makes it a rule", () => {
  assert.deepEqual(parseOrder("buy $10 of mopao when price below 0.00001"), { amount: 10, ticker: "mopao", trigger: { kind: "below", price: 0.00001 } });
  assert.deepEqual(parseOrder(`buy $25 of ${CA} if price above $0.5`), { amount: 25, address: CA, trigger: { kind: "above", price: 0.5 } });
  assert.deepEqual(parseOrder("beli $10 mopao kalau harga di bawah 0.00001"), { amount: 10, ticker: "mopao", trigger: { kind: "below", price: 0.00001 } });
  assert.equal(parseOrder("buy $10 of mopao when price below 0"), null);
});

test("a sell is only ever a rule with a percent and a price", () => {
  assert.deepEqual(parseOrder("sell 50% of mopao when price above 0.01"), { amount: 50, ticker: "mopao", trigger: { kind: "above", price: 0.01 }, sell: true });
  assert.deepEqual(parseOrder("jual 25% mopao kalau harga di atas 1"), { amount: 25, ticker: "mopao", trigger: { kind: "above", price: 1 }, sell: true });
  assert.equal(parseOrder("sell 50% of mopao"), null);
  assert.equal(parseOrder("sell 150% of mopao when price above 1"), null);
});

test("amounts outside a sane range are not orders", () => {
  assert.equal(parseOrder("buy $0 of PEPE"), null);
  assert.equal(parseOrder("buy $999999999 of PEPE"), null);
});

test("price rules stay off unless the agent switch is on", async () => {
  const { prepareOrder, agentRulesEnabled } = await import("../src/agent/order-prep.js");
  assert.equal(agentRulesEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(agentRulesEnabled({ MOPAO_AGENT_RULES: "1" } as NodeJS.ProcessEnv), true);
  const order = parseOrder("buy $5 of 0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096 when price below 0.00001")!;
  assert.ok(order.trigger);
  const reply = await prepareOrder(order, false);
  assert.match(reply.text, /coming soon/);
  assert.equal(reply.buy, undefined);
});
