import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../src/api/routes.ts";

test("Robinhood API validates paging and history ranges before upstream calls", async () => {
  const page = await api.request("http://localhost/robinhood/pools?page=11");
  assert.equal(page.status, 400);
  assert.equal((await page.json() as { error: string }).error, "invalid page");

  const range = await api.request("http://localhost/robinhood/pools/0xabc/history?range=2d");
  assert.equal(range.status, 400);
  assert.equal((await range.json() as { error: string }).error, "invalid range");
});

test("saved-coin quotes and coin histories reject malformed identifiers", async () => {
  const ids = await api.request("http://localhost/coins/quotes?ids=1,nope");
  assert.equal(ids.status, 400);
  assert.equal((await ids.json() as { error: string }).error, "invalid ids");

  const history = await api.request("http://localhost/coins/not-a-number/history");
  assert.equal(history.status, 400);
  assert.equal((await history.json() as { error: string }).error, "invalid id");
});

test("wallet balance route validates address shape before RPC access", async () => {
  const response = await api.request("http://localhost/wallet/robinhood/balance?address=nope");
  assert.equal(response.status, 400);
  assert.match((await response.json() as { error: string }).error, /valid EVM wallet address/i);
});

test("Robinhood swap endpoints expose only configuration state and validate quote inputs", async () => {
  const status = await api.request("http://localhost/robinhood/swap/status");
  assert.equal(status.status, 200);
  assert.equal((await status.json() as { chainId: number }).chainId, 4663);

  const invalidQuote = await api.request("http://localhost/robinhood/swap/quote?chainId=1&sellToken=nope");
  assert.equal(invalidQuote.status, 400);
  assert.equal((await invalidQuote.json() as { error: string }).error, "invalid_address");

  const original = process.env.ZEROX_API_KEY;
  delete process.env.ZEROX_API_KEY;
  try {
    const unconfigured = await api.request(`http://localhost/robinhood/swap/quote?sellToken=0x1111111111111111111111111111111111111111&buyToken=0x2222222222222222222222222222222222222222&sellAmount=1&taker=0x3333333333333333333333333333333333333333&slippageBps=100`);
    assert.equal(unconfigured.status, 503);
    assert.equal((await unconfigured.json() as { error: string }).error, "provider_not_configured");
  } finally {
    if (original === undefined) delete process.env.ZEROX_API_KEY;
    else process.env.ZEROX_API_KEY = original;
  }
});
