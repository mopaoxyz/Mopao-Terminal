import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AUTOMATION_AI_BUDGET_FILE = join(mkdtempSync(join(tmpdir(), "mopao-auto-budget-")), "budget.json");
process.env.AUTOMATION_AI_CALLS_PER_DAY = "4";
const { takeAutomationCall } = await import("../src/services/automation-budget.js");
test("automation has a hard shared daily provider-call budget, resetting at UTC midnight", () => {
  const now = Date.parse("2026-10-31T12:00:00Z");
  for (let i = 0; i < 4; i++) assert.equal(takeAutomationCall(now), true);
  assert.equal(takeAutomationCall(now), false);
  assert.equal(takeAutomationCall(now + 86400000), true);
});
