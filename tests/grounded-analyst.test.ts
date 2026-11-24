import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent, type AgentEvent } from "../src/agent/agent.js";

test("exact pool assessment completes without another provider turn when candles fail", async () => {
  const originalFetch = globalThis.fetch;
  const address = "0x1111111111111111111111111111111111111111";
  let completions = 0;
  const events: AgentEvent[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("openrouter.ai/api/v1/chat/completions")) {
      completions++;
      assert.equal(completions, 1, "must not wait for another model response after checked evidence");
      return Response.json({ choices: [{ message: { role: "assistant", tool_calls: [
        { id: "pool", type: "function", function: { name: "get_robinhood_pool", arguments: JSON.stringify({ pool_address: address }) } },
        { id: "history", type: "function", function: { name: "get_robinhood_price_history", arguments: JSON.stringify({ pool_address: address, range: "15m" }) } },
      ] } }], usage: {} });
    }
    if (url.includes("/ohlcv/")) return new Response("unavailable", { status: 429 });
    if (url.includes("api.geckoterminal.com")) return Response.json({ data: {
      id: `robinhood_${address}`, attributes: { address, name: "TEST / WETH", base_token_price_usd: "1", reserve_in_usd: "7000", volume_usd: { h24: "4000" } },
    } });
    throw new Error("Unexpected network request");
  };
  try {
    const result = await runAgent({ apiKey: "test-only", messages: [{ role: "user", content: `Analisis risiko Robinhood Chain pool ${address}` }], onEvent: e => events.push(e) });
    assert.equal(completions, 1);
    assert.match(result.text, /Riwayat candle belum memadai/);
    assert.doesNotMatch(result.text, /5%|20%|order.book|Bottom line/i);
    assert.equal(events.filter(e => e.type === "done").length, 1);
    assert.equal(events.filter(e => e.type === "error").length, 0);
  } finally { globalThis.fetch = originalFetch; }
});
