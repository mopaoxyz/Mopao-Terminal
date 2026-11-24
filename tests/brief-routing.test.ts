import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../src/agent/agent.js";

test("mixed market brief keeps global tools while holder chain questions stay scoped", async () => {
  const original = globalThis.fetch;
  const toolSets: string[][] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    toolSets.push(body.tools.map((tool: { function: { name: string } }) => tool.function.name));
    return Response.json({ choices: [{ message: { role: "assistant", content: "Verified market summary." } }], usage: {} });
  };
  try {
    const options = { apiKey: "test-only", onEvent: () => undefined, messages: [{ role: "user" as const, content: "Write a global market brief with a Robinhood Chain observation." }] };
    await runAgent({ ...options, usageKind: "brief" });
    await runAgent({ ...options, usageKind: "analyst" });
    assert.ok(toolSets[0].includes("get_robinhood_markets"));
    assert.ok(toolSets[0].some(name => !/robinhood|mopao_listed/.test(name)));
    assert.ok(toolSets[1].every(name => /robinhood|mopao_listed/.test(name)));
  } finally { globalThis.fetch = original; }
});
