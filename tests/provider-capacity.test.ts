import { test } from "node:test";
import assert from "node:assert/strict";
import { fallbackEligible, describeError } from "../src/agent/agent.js";
test("shared account daily exhaustion must not retry every free model", () => {
  const error = new Error("Rate limit exceeded: free-models-per-day. Add 10 credits");
  assert.equal(fallbackEligible(error), false);
  assert.match(describeError(error), /daily service capacity/);
  assert.equal(fallbackEligible(new Error("Provider rate limit 429")), true);
});
