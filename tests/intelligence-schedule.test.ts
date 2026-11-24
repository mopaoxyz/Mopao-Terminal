import { test } from "node:test";
import assert from "node:assert/strict";
import { intelligenceSchedule } from "../src/services/intelligence-schedule.js";
const anchor = "2026-10-31T15:00:00Z";
const at = (s: string) => Date.parse(`2026-10-31T${s}:00Z`);
test("waits for announcement, then uses fixed six-hour UTC slots", () => {
  assert.equal(intelligenceSchedule(0, at("14:59"), 360, anchor).due, false);
  assert.equal(intelligenceSchedule(at("14:50"), at("15:00"), 360, anchor).due, true);
  assert.equal(intelligenceSchedule(at("15:01"), at("16:00"), 360, anchor).nextAt, "2026-10-31T21:00:00.000Z");
  assert.equal(intelligenceSchedule(at("20:50"), at("21:00"), 360, anchor).due, true);
});
