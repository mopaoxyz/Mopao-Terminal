import { randomBytes, createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, unlinkSync } from "../storage/files.js";
import { dirname } from "node:path";
import { createPublicClient, http, erc20Abi, isAddress, formatUnits, type Address, type Hex } from "viem";
import { Hono } from "hono";
import { config } from "../config.js";

const TOKEN = (process.env.MOPAO_TOKEN_ADDRESS || "") as Address;
const client = createPublicClient({ transport: http(config.robinhoodRpcUrl, { timeout: 12000, retryCount: 1 }) });
const FILE = process.env.HOLDER_QUOTA_FILE || ".cache/holder-quotas.json";
const origin = new URL(process.env.PUBLIC_APP_URL || "http://localhost:5173");
const challenges = new Map<string, { address: Address; message: string; expires: number }>();
const sessions = new Map<string, { address: Address; expires: number }>();
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const day = () => new Date().toISOString().slice(0, 10);
export function holderTier(balance: bigint, decimals = 18) {
  const unit = 10n ** BigInt(decimals);
  if (balance >= 10_000_000n * unit) return { tier: "Prophet", allowance: 15 };
  if (balance >= 5_000_000n * unit) return { tier: "Oracle", allowance: 5 };
  if (balance >= 100_000n * unit) return { tier: "Seeker", allowance: 1 };
  return { tier: null, allowance: 0 };
}
type Quotas = Record<string, Record<string, number>>;
interface Receipt { address: string; date: string; status: "pending" | "success" | "refunded"; expires: number }
interface Ledger { version: 2; days: Quotas; requests: Record<string, Receipt> }
function readLedger(): Ledger {
  try { const value = JSON.parse(readFileSync(FILE, "utf8")); return value.version === 2 ? value : { version: 2, days: value, requests: {} }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 2, days: {}, requests: {} }; throw error; }
}
// Exclusive filesystem lock serializes reservations, including separate Node processes
// sharing the same persistent volume. A damaged ledger or abandoned lock fails closed.
async function updateLedger<T>(update: (ledger: Ledger) => T): Promise<T> {
  mkdirSync(dirname(FILE), { recursive: true });
  let fd: number | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    try { fd = openSync(`${FILE}.lock`, "wx"); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; await new Promise((resolve) => setTimeout(resolve, 25)); }
  }
  if (fd === undefined) throw new Error("Holder quota storage is busy. Please retry.");
  try {
    const all = readLedger();
    for (const receipt of Object.values(all.requests)) if (receipt.status === "pending" && receipt.expires <= Date.now()) {
      (all.days[receipt.date] ??= {})[receipt.address] = Math.max(0, (all.days[receipt.date]?.[receipt.address] ?? 0) - 1);
      receipt.status = "refunded";
    }
    const result = update(all);
    for (const date of Object.keys(all.days).sort().slice(0, -30)) delete all.days[date];
    for (const [id, receipt] of Object.entries(all.requests)) if (!all.days[receipt.date]) delete all.requests[id];
    const temporary = `${FILE}.${randomBytes(8).toString("hex")}.tmp`;
    writeFileSync(temporary, JSON.stringify(all));
    renameSync(temporary, FILE);
    return result;
  } finally { closeSync(fd); unlinkSync(`${FILE}.lock`); }
}
export async function holderUsage(address: string) {
  return updateLedger((all) => all.days[day()]?.[address] ?? 0);
}
export async function reserveHolderQuery(address: string, allowance: number) {
  return updateLedger((all) => { const today = day(), used = all.days[today]?.[address] ?? 0; if (used >= allowance) return false; (all.days[today] ??= {})[address] = used + 1; return true; });
}
export async function reserveHolderRequest(address: string, allowance: number, requestId: string) {
  const id = hash(`${address}:${requestId}`);
  return updateLedger((all) => {
    if (all.requests[id]) return { error: "duplicate" as const };
    const today = day(), used = all.days[today]?.[address] ?? 0;
    if (used >= allowance) return { error: "quota" as const };
    (all.days[today] ??= {})[address] = used + 1;
    all.requests[id] = { address, date: today, status: "pending", expires: Date.now() + 5 * 60000 };
    return { id };
  });
}
export async function settleHolderRequest(id: string, success: boolean) {
  await updateLedger((all) => {
    const receipt = all.requests[id];
    if (!receipt || receipt.status !== "pending") return;
    receipt.status = success ? "success" : "refunded";
    if (!success) (all.days[receipt.date] ??= {})[receipt.address] = Math.max(0, (all.days[receipt.date]?.[receipt.address] ?? 0) - 1);
  });
}
async function entitlement(address: Address) {
  if (!isAddress(TOKEN)) throw new Error("Mopao token contract is not configured yet.");
  if (await client.getChainId() !== 56) throw new Error("BSC holder verification is unavailable.");
  const [balance, decimals] = await Promise.all([
    client.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
    client.readContract({ address: TOKEN, abi: erc20Abi, functionName: "decimals" }),
  ]);
  const access = holderTier(balance, decimals);
  const used = await updateLedger((all) => all.days[day()]?.[address.toLowerCase()] ?? 0);
  return { address, ...access, balance: formatUnits(balance, decimals), used, remaining: Math.max(0, access.allowance - used), resetsAt: `${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}T00:00:00Z` };
}
function session(header: string | undefined) {
  const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
  const current = sessions.get(hash(token));
  if (!current || current.expires <= Date.now()) throw new Error("Connect and verify your holder wallet to use Mopao Analyst.");
  return current;
}
export async function authorizeHolder(header: string | undefined, requestId = randomBytes(24).toString("hex")) {
  let current;
  try { current = session(header); } catch (error) { return { ok: false as const, status: 401 as const, message: (error as Error).message }; }
  try {
    const access = await entitlement(current.address);
    if (!access.allowance) return { ok: false as const, status: 403 as const, message: "Hold at least 100,000 MOPAO to unlock Seeker access." };
    const reservation = await reserveHolderRequest(current.address.toLowerCase(), access.allowance, requestId);
    if (reservation.error === "duplicate") return { ok: false as const, status: 409 as const, message: "This question was already submitted. Wait for its result." };
    if (reservation.error === "quota") return { ok: false as const, status: 429 as const, message: "Your daily Analyst allowance is used. It resets at 00:00 UTC." };
    return { ok: true as const, address: current.address, reservationId: reservation.id! };
  } catch { return { ok: false as const, status: 503 as const, message: "Holder verification is temporarily unavailable. No query was accepted. Please retry." }; }
}
export const holderApi = new Hono();
holderApi.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("Vary", "Authorization");
  await next();
});
holderApi.post("/challenge", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (typeof body.address !== "string" || !isAddress(body.address)) return c.json({ message: "Valid wallet address required." }, 400);
  for (const [key, value] of challenges) if (value.expires <= Date.now()) challenges.delete(key);
  if (challenges.size >= 1000) return c.json({ message: "Verification is busy. Please retry." }, 429);
  const nonce = randomBytes(24).toString("hex"), expires = Date.now() + 300000;
  const message = `${origin.host} requests wallet verification for Mopao Analyst.\nWallet: ${body.address}\nURI: ${origin.origin}\nChain ID: 4663\nNonce: ${nonce}\nExpires: ${new Date(expires).toISOString()}\nThis signature verifies wallet ownership. It does not authorize a transaction.`;
  challenges.set(nonce, { address: body.address, message, expires });
  return c.json({ nonce, message });
});
holderApi.post("/verify", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (typeof body.nonce !== "string" || typeof body.signature !== "string" || !/^0x[0-9a-f]+$/i.test(body.signature)) return c.json({ message: "Invalid verification request." }, 400);
  const challenge = challenges.get(body.nonce);
  challenges.delete(body.nonce);
  if (!challenge || challenge.expires <= Date.now()) return c.json({ message: "Verification expired. Request a new signature." }, 401);
  try {
    if (!await client.verifyMessage({ address: challenge.address, message: challenge.message, signature: body.signature as Hex })) return c.json({ message: "Invalid wallet signature." }, 401);
    const access = await entitlement(challenge.address);
    if (!access.allowance) return c.json({ message: "Hold at least 100,000 MOPAO to unlock Seeker access." }, 403);
    for (const [key, value] of sessions) if (value.expires <= Date.now()) sessions.delete(key);
    if (sessions.size >= 5000) return c.json({ message: "Verification is busy. Please retry." }, 503);
    const token = randomBytes(32).toString("hex");
    sessions.set(hash(token), { address: challenge.address, expires: Date.now() + 8 * 3600000 });
    return c.json({ token, ...access });
  } catch { return c.json({ message: "Unable to verify your MOPAO balance. Please retry." }, 503); }
});
holderApi.get("/status", async (c) => {
  let current;
  try { current = session(c.req.header("authorization")); } catch { return c.json({ message: "Verify your wallet to continue." }, 401); }
  try { return c.json(await entitlement(current.address)); } catch { return c.json({ message: "Balance verification unavailable." }, 503); }
});
