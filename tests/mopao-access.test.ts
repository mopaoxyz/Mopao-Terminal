import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HOLDER_QUOTA_FILE = join(mkdtempSync(join(tmpdir(), "mopao-access-")), "quota.json");
const access = await import("../src/services/mopao-access.js");
const { TIERS, tierForBalance, limitsFor, reserveUnit, refusal, usageFor, proofMessage, resolveCaller } = access;

const caller = (tier: "free" | "holder" | "whale", key: string) => ({ key, tier, limits: limitsFor(tier, {} as NodeJS.ProcessEnv) });
const env = {} as NodeJS.ProcessEnv;

test("tiers follow the holding thresholds", () => {
  assert.equal(tierForBalance(0), "free");
  assert.equal(tierForBalance(999_999), "free");
  assert.equal(tierForBalance(1_000_000), "holder");
  assert.equal(tierForBalance(4_999_999), "holder");
  assert.equal(tierForBalance(5_000_000), "whale");
  assert.deepEqual([TIERS.free.scan, TIERS.holder.scan, TIERS.free.ask, TIERS.holder.ask, TIERS.whale.ask], [10, 50, 1, 5, 15]);
});

test("a free visitor gets 10 scans and 1 question a day", async () => {
  const who = caller("free", "public:free-a");
  for (let i = 0; i < 10; i++) assert.equal((await reserveUnit(who, "scan", `s${i}`, env)).ok, true, `scan ${i}`);
  assert.equal((await reserveUnit(who, "scan", "s10", env)).ok, false);
  assert.equal((await reserveUnit(who, "ask", "q1", env)).ok, true);
  const second = await reserveUnit(who, "ask", "q2", env);
  assert.equal(second.ok, false);
  assert.equal(second.ok === false && second.reason, "quota");
});

test("scans and questions are counted separately", async () => {
  const who = caller("free", "public:free-b");
  assert.equal((await reserveUnit(who, "ask", "q1", env)).ok, true);
  assert.equal((await reserveUnit(who, "scan", "s1", env)).ok, true);
  const usage = await usageFor(who);
  assert.deepEqual([usage.scans.used, usage.scans.limit, usage.asks.used, usage.asks.limit], [1, 10, 1, 1]);
});

test("a holder gets 5 questions and 50 scans, a whale gets 15 questions", async () => {
  const holder = caller("holder", "holder:0xaaa");
  for (let i = 0; i < 5; i++) assert.equal((await reserveUnit(holder, "ask", `q${i}`, env)).ok, true);
  assert.equal((await reserveUnit(holder, "ask", "q5", env)).ok, false);
  const whale = caller("whale", "holder:0xbbb");
  for (let i = 0; i < 15; i++) assert.equal((await reserveUnit(whale, "ask", `w${i}`, env)).ok, true);
  assert.equal((await reserveUnit(whale, "ask", "w15", env)).ok, false);
  const usage = await usageFor(whale);
  assert.equal(usage.scans.unlimited, true);
});

test("the same request is never counted twice", async () => {
  const who = caller("holder", "holder:0xccc");
  assert.equal((await reserveUnit(who, "scan", "same", env)).ok, true);
  const again = await reserveUnit(who, "scan", "same", env);
  assert.equal(again.ok === false && again.reason, "duplicate");
});

test("the shared daily budget protects the model", async () => {
  const { holderUsage } = await import("../src/services/holder-access.js");
  const tiny = { MOPAO_ANALYST_DAILY_TOTAL: String((await holderUsage("public-total")) + 2) } as NodeJS.ProcessEnv;
  const results = [];
  for (const key of ["holder:0x1", "holder:0x2", "holder:0x3"]) results.push(await reserveUnit(caller("holder", key), "ask", "r", tiny));
  assert.deepEqual(results.map((r) => r.ok), [true, true, false]);
  const blocked = results[2];
  assert.equal(blocked.ok === false && blocked.reason, "capacity");
});

test("limit messages say what happened and how to get more", () => {
  const free = caller("free", "public:x");
  assert.match(refusal("ask", free), /1 AI question/);
  assert.match(refusal("ask", free), /1,000,000/);
  assert.match(refusal("scan", free), /10 scans/);
  assert.match(refusal("ask", caller("whale", "holder:0x")), /15 AI questions/);
});

test("an environment override lifts only the free tier", () => {
  const lifted = { MOPAO_ANALYST_DAILY_PER_VISITOR: "100" } as NodeJS.ProcessEnv;
  assert.deepEqual(limitsFor("free", lifted), { scan: 100, ask: 100 });
  assert.deepEqual(limitsFor("holder", lifted), TIERS.holder);
});

test("a missing or forged holder proof is treated as a free visitor", async () => {
  assert.equal((await resolveCaller(undefined, "1.2.3.4", env)).tier, "free");
  assert.equal((await resolveCaller("0x0000000000000000000000000000000000000001.0xdeadbeef", "1.2.3.4", env)).tier, "free");
  assert.match(proofMessage("0xABC"), /Wallet: 0xabc/);
});
