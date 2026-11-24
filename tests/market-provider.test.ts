import { test } from "node:test";
import assert from "node:assert/strict";
import { marketProviderRequest } from "../src/services/market-provider.js";
test("authenticated provider uses compatible onchain paths and keeps keys out of URLs", () => {
  const result = marketProviderRequest("/networks/robinhood/pools/0xtest?include=base_token", "test-not-a-real-key");
  assert.equal(new URL(result.url).hostname,"api.coingecko.com");
  assert.ok(result.url.includes("/api/v3/onchain/networks/robinhood/"));
  assert.equal(result.headers["x-cg-demo-api-key"],"test-not-a-real-key");
  assert.ok(!result.url.includes("test-not-a-real-key"));
  assert.equal(new URL(marketProviderRequest("/networks/robinhood/new_pools", "").url).hostname,"api.geckoterminal.com");
  assert.throws(()=>marketProviderRequest("https://untrusted.example/", "test"));
});
