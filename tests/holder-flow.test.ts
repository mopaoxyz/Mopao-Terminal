import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
process.env.HOLDER_QUOTA_FILE = join(mkdtempSync(join(tmpdir(), "mopao-holder-flow-")), "quota.json");
process.env.ROBINHOOD_RPC_URL = "http://holder-test.invalid";
let balance = 100000n * 10n ** 18n;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_input, init) => {
  const request = JSON.parse(String(init?.body));
  let result: string;
  if (request.method === "eth_chainId") result = "0x1237";
  else if (request.method === "eth_call") {
    const data = request.params[0].data as string;
    result = `0x${(data.startsWith("0x313ce567") ? 18n : balance).toString(16).padStart(64, "0")}`;
  } else throw new Error(`Unexpected RPC method ${request.method}`);
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), { headers: { "content-type": "application/json" } });
};
const { holderApi, authorizeHolder } = await import("../src/services/holder-access.js");
const account = privateKeyToAccount(generatePrivateKey());
const post = (path: string, body: unknown) => holderApi.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
test("signed holder flow enforces quota, rejects replay and rechecks sold holdings", async () => {
  try {
    const challenge = await (await post("/challenge", { address: account.address })).json();
    const signature = await account.signMessage({ message: challenge.message });
    const response = await post("/verify", { nonce: challenge.nonce, signature });
    assert.equal(response.status, 200);
    const access = await response.json();
    assert.equal(access.tier, "Seeker");
    assert.equal((await post("/verify", { nonce: challenge.nonce, signature })).status, 401);
    assert.equal((await authorizeHolder(`Bearer ${access.token}`)).ok, true);
    const exhausted = await authorizeHolder(`Bearer ${access.token}`);
    assert.equal(exhausted.ok, false);
    if (!exhausted.ok) assert.equal(exhausted.status, 429);
    balance = 0n;
    const sold = await authorizeHolder(`Bearer ${access.token}`);
    assert.equal(sold.ok, false);
    if (!sold.ok) assert.equal(sold.status, 403);
  } finally { globalThis.fetch = originalFetch; }
});
