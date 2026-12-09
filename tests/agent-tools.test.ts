import test from "node:test";
import assert from "node:assert/strict";
import { compareTargets, evmSecurity, scanTarget } from "../src/agent/token-scan.js";
import { isFinderQuestion, matches, readFilters } from "../src/agent/token-finder.js";
import { isPortfolioQuestion, readWallets } from "../src/agent/portfolio-check.js";

const CA = "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096";

test("agent intents pick the right tool and leave normal questions alone", () => {
  assert.equal(scanTarget(CA), CA);
  assert.equal(scanTarget(`cek ${CA} aman ga`), CA);
  assert.equal(scanTarget(`pool: ${"0x" + "ab".repeat(32)}`), null);
  assert.deepEqual(compareTargets(`bandingin mopao sama 0x${"1".repeat(40)}`), [CA, `0x${"1".repeat(40)}`]);
  assert.equal(compareTargets("compare BNB and SOL"), null);
  assert.equal(isFinderQuestion("cariin token baru di solana yang dev di bawah 5%"), true);
  assert.equal(isFinderQuestion("gimana cara beli token"), false);
  assert.equal(isPortfolioQuestion("cek portfolio gue"), true);
  assert.equal(isPortfolioQuestion("how does the portfolio page work?"), false);
});

test("filters never pass a token on a value that is unknown", () => {
  const filters = readFilters({ chain: "nope", maxDevPercent: 5, minHolders: -1 });
  assert.deepEqual(filters, { chain: "sol", stage: "any", maxDevPercent: 5 });
  assert.equal(matches({ tags: { devHoldingsPercent: "2" } }, filters), true);
  assert.equal(matches({ tags: {} }, filters), false);
});

test("holder concentration ignores pools, lockers and burns", () => {
  const security = evmSecurity({ holders: [{ address: "0xa", is_contract: 1, percent: "0.5" }, { address: "0xb", percent: "0.04" }], is_honeypot: "0" }, false);
  assert.equal(security.top10, 4);
  assert.deepEqual(security.passed, ["No honeypot"]);
  assert.deepEqual(readWallets({ evm: "../x", sol: 5 }), {});
});
