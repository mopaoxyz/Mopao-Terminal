import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMopaoPairOnNetworks, resolveMopaoSymbolOnNetworks } from "../src/agent/agent";
import { createTools } from "../src/agent/tools";

test("pair resolves to its address on the matching network before candle lookup", async () => {
  const result = resolveMopaoPairOnNetworks([
    { chain: "bsc", markets: [{ pair: "SAME/USDT", token: { address: "0x1111111111111111111111111111111111111111" } }] },
    { chain: "sol", markets: [{ pair: "SAME/USDT", token: { address: "So11111111111111111111111111111111111111112" } }] },
  ], "SAME", "USDT");
  assert.equal(result, undefined, "same pair on multiple networks must remain ambiguous");

  const bsc = resolveMopaoPairOnNetworks([
    { chain: "bsc", markets: [{ pair: "SAME/USDT", token: { address: "0x1111111111111111111111111111111111111111" } }] },
  ], "same", "usdt");
  assert.deepEqual(bsc, { chain: "bsc", address: "0x1111111111111111111111111111111111111111" });
  const originalFetch = globalThis.fetch;
  let candleUrl = "";
  globalThis.fetch = async (url) => {
    candleUrl = String(url);
    return Response.json({ candles: [] });
  };
  try {
    const candleTool = createTools(() => {}).find((tool) => tool.name === "get_mopao_token_candles")!;
    await candleTool.run({ chain: bsc!.chain, address: bsc!.address, interval: "5m" });
    assert.match(candleUrl, /chain=56/);
    assert.match(candleUrl, /address=0x1111111111111111111111111111111111111111/);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const sol = resolveMopaoPairOnNetworks([
    { chain: "sol", markets: [{ pair: "SAME/USDT", token: { address: "So11111111111111111111111111111111111111112" } }] },
  ], "SAME", "USDT");
  assert.deepEqual(sol, { chain: "sol", address: "So11111111111111111111111111111111111111112" });
});

test("ticker entry resolves a unique Spot token and rejects cross-network duplicates", () => {
  const onlyLibra = resolveMopaoSymbolOnNetworks([
    { chain: "bsc", markets: [{ pair: "LIBRA/WBNB", token: { address: "0xd28e716fa02543962b3129f9e4d919c65f434444" } }] },
    { chain: "sol", markets: [] },
  ], "LIBRA");
  assert.deepEqual(onlyLibra, { chain: "bsc", address: "0xd28e716fa02543962b3129f9e4d919c65f434444" });
  const duplicate = resolveMopaoSymbolOnNetworks([
    { chain: "bsc", markets: [{ pair: "LIBRA/WBNB", token: { address: "0xd28e716fa02543962b3129f9e4d919c65f434444" } }] },
    { chain: "sol", markets: [{ pair: "LIBRA/SOL", token: { address: "So11111111111111111111111111111111111111112" } }] },
  ], "LIBRA");
  assert.equal(duplicate, undefined);
});
