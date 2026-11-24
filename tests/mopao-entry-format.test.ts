import { test } from "node:test";
import assert from "node:assert/strict";
import { SYSTEM_PROMPT } from "../src/agent/prompt";

test("Mopao Spot entry answers require price plus optional grounded MC levels", () => {
  assert.match(SYSTEM_PROMPT, /ENTRY: \$price \(MC: \$value\)/);
  assert.match(SYSTEM_PROMPT, /STOPLOSS: \$price \(MC: \$value\)/);
  assert.match(SYSTEM_PROMPT, /TP 1: \$price \(MC: \$value\)/);
  assert.match(SYSTEM_PROMPT, /TP 2: \$price \(MC: \$value\)/);
  assert.match(SYSTEM_PROMPT, /MC: unavailable/);
  assert.match(SYSTEM_PROMPT, /Not established/);
});
