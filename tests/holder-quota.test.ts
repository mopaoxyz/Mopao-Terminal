import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const file = join(mkdtempSync(join(tmpdir(), "mopao-holder-quota-")), "quota.json");
process.env.HOLDER_QUOTA_FILE = file;
const { reserveHolderQuery, reserveHolderRequest, settleHolderRequest } = await import("../src/services/holder-access.js");
test("parallel requests share a durable per-wallet daily allowance", async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => reserveHolderQuery("wallet-a", 1)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await reserveHolderQuery("wallet-a", 1), false);
  assert.equal(await reserveHolderQuery("wallet-b", 1), true);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).days[new Date().toISOString().slice(0, 10)]["wallet-a"], 1);
});
test("failed answers refund once, duplicate requests are rejected and completed answers consume quota", async () => {
  const first = await reserveHolderRequest("wallet-refund", 1, "question-1");
  assert.ok(first.id);
  assert.equal((await reserveHolderRequest("wallet-refund", 1, "question-1")).error, "duplicate");
  await settleHolderRequest(first.id!, false);
  await settleHolderRequest(first.id!, false);
  const retry = await reserveHolderRequest("wallet-refund", 1, "question-2");
  assert.ok(retry.id);
  await settleHolderRequest(retry.id!, true);
  assert.equal((await reserveHolderRequest("wallet-refund", 1, "question-3")).error, "quota");
});
test("corrupted quota storage cannot reset the allowance", async () => {
  writeFileSync(file, "invalid-json");
  await assert.rejects(() => reserveHolderQuery("wallet-a", 15));
});
