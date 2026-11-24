import { test } from "node:test";
import assert from "node:assert/strict";
import { robinhoodNativeBalance } from "../src/services/wallet.ts";

test("Robinhood native balance reads wei from JSON-RPC and caches briefly", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (_input: string | URL | Request, init?: RequestInit) => {
    requests += 1;
    const body = JSON.parse(String(init?.body)) as { method: string; params: string[] };
    assert.equal(body.method, "eth_getBalance");
    assert.equal(body.params[1], "latest");
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xde0b6b3a7640000" }), { status: 200 });
  });

  const address = "0x1111111111111111111111111111111111111111";
  const first = await robinhoodNativeBalance(address);
  const second = await robinhoodNativeBalance(address);
  assert.equal(first.balanceWei, "1000000000000000000");
  assert.equal(first.token, "ETH");
  assert.equal(first.chainId, 4663);
  assert.deepEqual(second, first);
  assert.equal(requests, 1);
});

test("invalid wallet addresses are rejected before an RPC request", async () => {
  await assert.rejects(() => robinhoodNativeBalance("not-an-address"), (error: Error & { status?: number }) => error.status === 400);
});
