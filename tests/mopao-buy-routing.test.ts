import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../src/agent/agent";

test("how-to-buy request routes any unique listed token to internal Mopao Spot without model or transaction", async () => {
  const oldFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes(":3104/")) {
      const chain = new URL(String(url)).searchParams.get("chain");
      return Response.json({ asOf: Date.now(), pools: chain === "56" ? [{ base: { address: "0x3B4de3c7855C03bB9F50ea252cD2c9FA1125Ab07", symbol: "IDOL" }, quote: { symbol: "WBNB" }, address: "pool", price: 1, marketCap: 1000, liquidity: 1000, volume: 1000, change24h: 0, riskStatus: "unknown" }] : [] });
    }
    throw new Error("Unexpected network request");
  };
  const events: Array<{ type: string; text?: string }> = [];
  try {
    const result = await runAgent({
      apiKey: "test-only",
      messages: [{ role: "user", content: "how to buy $IDOL" }],
      onEvent: (event) => { if (event.type === "text" || event.type === "done") events.push({ type: event.type, text: event.type === "text" ? event.delta : event.text }); },
    });
    assert.match(result.text, /\[IDOL\/WBNB in Mopao Spot\]\(\/trade\/spot\/56\/0x3B4de3c7855C03bB9F50ea252cD2c9FA1125Ab07\)/);
    assert.match(result.text, /No transaction has been created/);
    assert.equal(urls.some((url) => url.includes("openrouter.ai")), false);
    assert.equal(events.at(-1)?.type, "done");
  } finally {
    globalThis.fetch = oldFetch;
  }
});
