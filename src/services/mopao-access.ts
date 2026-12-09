import { createHash } from "node:crypto";
import { createPublicClient, erc20Abi, formatUnits, http, isAddress, verifyMessage, type Address, type Hex } from "viem";
import { config } from "../config.js";
import { MOPAO_CA } from "../agent/mopao-token.js";
import { holderUsage, reserveHolderRequest, settleHolderRequest } from "./holder-access.js";

/**
 * Daily limits for Mopao AI. A scan is anything answered from data alone (a token report, a comparison,
 * a finder search, a portfolio check, an order or rule preparation). A question is anything that needs the
 * language model. Holders of $MOPAO on Robinhood Chain get more of both. Counters reset at 00:00 UTC.
 */
export type TierName = "free" | "holder" | "whale";
export type Kind = "scan" | "ask";

export const HOLD_HOLDER = 1_000_000;
export const HOLD_WHALE = 5_000_000;
// "Unlimited" scans still carry a very high fair-use cap, so one wallet cannot run a scraper on our data providers.
export const TIERS: Record<TierName, Record<Kind, number>> = {
  free: { scan: 10, ask: 1 },
  holder: { scan: 50, ask: 5 },
  whale: { scan: 1000, ask: 15 },
};

export const tierForBalance = (tokens: number): TierName => tokens >= HOLD_WHALE ? "whale" : tokens >= HOLD_HOLDER ? "holder" : "free";

export interface Caller { key: string; tier: TierName; holder?: string; limits: Record<Kind, number> }

const day = () => new Date().toISOString().slice(0, 10);
export const proofMessage = (address: string, date = day()) => `Mopao AI holder check\nWallet: ${address.toLowerCase()}\nDay: ${date}`;
const positive = (value: string | undefined) => Number(value) > 0 ? Math.floor(Number(value)) : undefined;

const client = createPublicClient({ transport: http(config.robinhoodRpcUrl, { timeout: 10000, retryCount: 1 }) });
const balances = new Map<string, { at: number; tokens: number }>();

/** $MOPAO held by this wallet on Robinhood Chain, cached for a minute. null when the chain cannot be read. */
async function mopaoBalance(address: Address): Promise<number | null> {
  const cached = balances.get(address);
  if (cached && Date.now() - cached.at < 60_000) return cached.tokens;
  try {
    const [raw, decimals] = await Promise.all([
      client.readContract({ address: MOPAO_CA as Address, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
      client.readContract({ address: MOPAO_CA as Address, abi: erc20Abi, functionName: "decimals" }),
    ]);
    const tokens = Number(formatUnits(raw, decimals));
    balances.set(address, { at: Date.now(), tokens });
    if (balances.size > 5000) balances.delete(balances.keys().next().value!);
    return tokens;
  } catch { return null; }
}

export function limitsFor(tier: TierName, env: NodeJS.ProcessEnv = process.env): Record<Kind, number> {
  const base = { ...TIERS[tier] };
  const override = positive(env.MOPAO_ANALYST_DAILY_PER_VISITOR);
  // A deployment can raise the free allowance (local testing, a promotion). It never lowers a holder's.
  if (tier === "free" && override) { base.ask = Math.max(base.ask, override); base.scan = Math.max(base.scan, override); }
  return base;
}

const ipKey = (ip: string) => `public:${createHash("sha256").update(ip).digest("hex").slice(0, 24)}`;

/**
 * Who is asking. The header carries "address.signature": a signature, made quietly by the Mopao wallet,
 * over today's proof message. A valid one lets us read the wallet's $MOPAO balance. Anything else is a free visitor,
 * counted by a hash of the IP address.
 */
export async function resolveCaller(proof: string | undefined, ip: string, env: NodeJS.ProcessEnv = process.env): Promise<Caller> {
  const free: Caller = { key: ipKey(ip), tier: "free", limits: limitsFor("free", env) };
  const [address, signature] = (proof ?? "").split(".");
  if (!address || !signature || !isAddress(address) || !/^0x[0-9a-f]+$/i.test(signature)) return free;
  try {
    if (!await verifyMessage({ address, message: proofMessage(address), signature: signature as Hex })) return free;
  } catch { return free; }
  const tokens = await mopaoBalance(address.toLowerCase() as Address);
  if (tokens === null) return free;
  const tier = tierForBalance(tokens);
  if (tier === "free") return { ...free, holder: address.toLowerCase() };
  return { key: `holder:${address.toLowerCase()}`, tier, holder: address.toLowerCase(), limits: limitsFor(tier, env) };
}

const upgradeHint = (tier: TierName) => tier === "free"
  ? "Holding 1,000,000 $MOPAO on Robinhood Chain raises your daily limits, and 5,000,000 raises them again."
  : tier === "holder" ? "Holding 5,000,000 $MOPAO raises your daily limits again." : "";

export function refusal(kind: Kind, caller: Caller, indonesian = false): string {
  const limit = caller.limits[kind];
  const hint = upgradeHint(caller.tier);
  if (kind === "scan") return indonesian
    ? `Batas scan harianmu (${limit}) sudah habis. Reset jam 00:00 UTC. ${hint ? "Hold 1.000.000 $MOPAO di Robinhood Chain untuk batas lebih besar, 5.000.000 untuk lebih besar lagi." : ""}`.trim()
    : `You used today's ${limit} scans. They reset at 00:00 UTC. ${hint}`.trim();
  return indonesian
    ? `Jatah pertanyaan AI harianmu (${limit}) sudah habis. Scan token, perbandingan, pencarian, dan pengecekan portofolio tetap jalan. Reset jam 00:00 UTC. ${hint ? "Hold 1.000.000 $MOPAO di Robinhood Chain untuk 5 pertanyaan sehari, 5.000.000 untuk 15." : ""}`.trim()
    : `You used today's ${limit} AI question${limit === 1 ? "" : "s"}. Token scans, comparisons, searches and portfolio checks still work. They reset at 00:00 UTC. ${hint}`.trim();
}

/** Counts one unit against today's allowance. Questions also count against the shared daily budget for the model. */
export async function reserveUnit(caller: Caller, kind: Kind, requestId: string, env: NodeJS.ProcessEnv = process.env) {
  const own = await reserveHolderRequest(`${caller.key}:${kind}`, caller.limits[kind], `${requestId}:${kind}`);
  if (own.error === "quota") return { ok: false as const, reason: "quota" as const };
  if (own.error) return { ok: false as const, reason: "duplicate" as const };
  if (kind === "ask") {
    const all = await reserveHolderRequest("public-total", positive(env.MOPAO_ANALYST_DAILY_TOTAL) ?? 500, `${caller.key}:${requestId}`);
    if (all.error) { await settleHolderRequest(own.id, false); return { ok: false as const, reason: "capacity" as const }; }
    return { ok: true as const, ids: [own.id, all.id!] };
  }
  return { ok: true as const, ids: [own.id] };
}

/** What the page shows: tier, limits and what is left today. */
export async function usageFor(caller: Caller) {
  const [scan, ask] = await Promise.all([holderUsage(`${caller.key}:scan`), holderUsage(`${caller.key}:ask`)]);
  return {
    tier: caller.tier,
    holder: caller.tier !== "free",
    scans: { limit: caller.limits.scan, used: Math.min(scan, caller.limits.scan), unlimited: caller.tier === "whale" },
    asks: { limit: caller.limits.ask, used: Math.min(ask, caller.limits.ask) },
    resetsAt: `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`,
    thresholds: { holder: HOLD_HOLDER, whale: HOLD_WHALE },
    tiers: { free: TIERS.free, holder: TIERS.holder, whale: { scan: -1, ask: TIERS.whale.ask } },
  };
}
