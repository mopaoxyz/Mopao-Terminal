import { test } from "node:test";
import assert from "node:assert/strict";
import { holderTier, holderApi, authorizeHolder } from "../src/services/holder-access.js";
test("holder tiers enforce precise token thresholds", () => {
  const u = 10n ** 18n;
  assert.equal(holderTier(100000n * u - 1n).allowance, 0);
  assert.deepEqual(holderTier(100000n * u), { tier: "Seeker", allowance: 1 });
  assert.equal(holderTier(5000000n * u - 1n).tier, "Seeker");
  assert.deepEqual(holderTier(5000000n * u), { tier: "Oracle", allowance: 5 });
  assert.deepEqual(holderTier(10000000n * u), { tier: "Prophet", allowance: 15 });
});
test("unsigned requests and unknown signature challenges fail closed", async () => {
  assert.equal((await authorizeHolder(undefined)).ok, false);
  assert.equal((await authorizeHolder("Bearer fake")).ok, false);
  const invalid = await holderApi.request("/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nonce: "unknown", signature: "0x1234" }) });
  assert.equal(invalid.status, 401);
});
