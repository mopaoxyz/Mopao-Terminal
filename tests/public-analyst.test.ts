import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("public Mopao AI is capped per visitor and in total", async () => {
  process.env.HOLDER_QUOTA_FILE = join(tmpdir(), `public-analyst-${process.pid}-${Date.now()}.json`);
  const { publicAnalystEnabled, reservePublicRequest } = await import("../src/services/public-analyst.js");
  assert.equal(publicAnalystEnabled({}), false);
  assert.equal(publicAnalystEnabled({ MOPAO_ANALYST_PUBLIC: "1" }), true);
  const env = { MOPAO_ANALYST_DAILY_PER_VISITOR: "2", MOPAO_ANALYST_DAILY_TOTAL: "3" };
  assert.equal((await reservePublicRequest("1.1.1.1", "a", env)).ok, true);
  assert.equal((await reservePublicRequest("1.1.1.1", "b", env)).ok, true);
  assert.equal((await reservePublicRequest("1.1.1.1", "c", env)).ok, false);
  assert.equal((await reservePublicRequest("2.2.2.2", "d", env)).ok, true);
  assert.equal((await reservePublicRequest("3.3.3.3", "e", env)).ok, false);
});
