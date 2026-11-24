import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePublicCandles, resilientPoolHistory } from "../web/src/lib/pool-history.js";
import { api } from "../web/src/lib/api.js";
test("public candle parsing orders real OHLCV and rejects malformed candles", () => {
  const result = parsePublicCandles({ data: { attributes: { ohlcv_list: [[2000, 2, 3, 1, 2.5, 10], [1000, 1, 2, 0.5, 1.5, 3], [3000, 3, 1, 2, 3, 1]] } } }, "15m");
  assert.equal(result.candles.length, 2);
  assert.equal(result.candles[0].close, 1.5);
});
test("browser candle fallback succeeds when backend is rate limited without sending credentials", async () => {
  const original = api.robinhoodPoolHistory, fetcher = globalThis.fetch;
  api.robinhoodPoolHistory = async () => { throw new Error("Server HTTP 429"); };
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /api\.geckoterminal\.com\/api\/v2\/networks\/robinhood\/pools\//);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.headers, undefined);
    return Response.json({ data: { attributes: { ohlcv_list: [[1000, 1, 2, 0.5, 1.5, 3]] } } });
  };
  try {
    const result = await resilientPoolHistory("0x0000000000000000000000000000000000000001", "15m");
    assert.equal(result.candles[0].close, 1.5);
  } finally { api.robinhoodPoolHistory = original; globalThis.fetch = fetcher; }
});
