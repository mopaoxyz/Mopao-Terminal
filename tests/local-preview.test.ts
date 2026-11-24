import { test } from "node:test";
import assert from "node:assert/strict";
import { localAnalystPreviewEnabled } from "../src/services/local-preview";

test("local Analyst preview cannot activate in production even if env flag is copied", () => {
  assert.equal(localAnalystPreviewEnabled({ NODE_ENV: "production", MOPAO_ANALYST_PREVIEW: "true" }), false);
  assert.equal(localAnalystPreviewEnabled({ NODE_ENV: "development", MOPAO_ANALYST_PREVIEW: "true" }), true);
  assert.equal(localAnalystPreviewEnabled({ NODE_ENV: "test", MOPAO_ANALYST_PREVIEW: "true" }), true);
  assert.equal(localAnalystPreviewEnabled({ NODE_ENV: "production", MOPAO_ANALYST_PREVIEW: "false" }), false);
});
