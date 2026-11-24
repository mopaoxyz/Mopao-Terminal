import { test } from "node:test";
import assert from "node:assert/strict";
import { pool, pools } from "../src/services/gecko.ts";

test("Robinhood pool adapter maps Gecko fields without substituting FDV for market cap and caches pages", async (t) => {
  let requests = 0;
  let rateLimit = false;
  t.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
    requests += 1;
    if (rateLimit) return new Response("rate limited", { status: 429 });
    assert.match(String(args[0]), /\/networks\/robinhood\/trending_pools\?page=3/);
    return new Response(JSON.stringify({
      data: [{
        id: "robinhood_0xpool-a",
        attributes: {
          address: "0xpool-a", name: "Token / WETH", base_token_price_usd: "0.42",
          price_change_percentage: { m5: "0.5", h1: "2.5", h6: "8", h24: "12.5" },
          volume_usd: { h24: "120000" }, reserve_in_usd: "250000", fdv_usd: "900000",
          market_cap_usd: null, pool_created_at: "2026-10-01T00:00:00Z",
        },
        relationships: {
          base_token: { data: { id: "robinhood_0xbase" } },
          quote_token: { data: { id: "robinhood_0xquote" } },
        },
      }],
      included: [
        { id: "robinhood_0xbase", attributes: { address: "0xbase", name: "Token", symbol: "TKN", image_url: null } },
        { id: "robinhood_0xquote", attributes: { address: "0xquote", name: "Wrapped Ether", symbol: "WETH", image_url: null } },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  });

  const first = await pools(3);
  const second = await pools(3);
  assert.equal(requests, 1);
  assert.equal(first.network, "robinhood");
  assert.deepEqual(second, first);
  assert.equal(first.pools[0].address, "0xpool-a");
  assert.equal(first.pools[0].baseToken.address, "0xbase");
  assert.equal(first.pools[0].quoteToken.symbol, "WETH");
  assert.equal(first.pools[0].priceUsd, 0.42);
  assert.equal(first.pools[0].volume24hUsd, 120_000);
  assert.equal(first.pools[0].liquidityUsd, 250_000);
  assert.equal(first.pools[0].fdvUsd, 900_000);
  assert.equal(first.pools[0].marketCapUsd, null);
  assert.equal(first.pools[0].priceChange24hPct, 12.5);

  rateLimit = true;
  const detail = await pool("0xpool-a");
  assert.equal(detail?.dataStatus, "cached");
  assert.equal(detail?.marketCapUsd, null);
  assert.equal(detail?.dataUpdatedAt, first.updatedAt);
});
