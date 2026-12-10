/** Applications from projects that want a partner staking pool. The owner reviews them on /admin/listings. */
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";

export type StakingApplicationStatus = "new" | "approved" | "rejected";
export interface StakingApplication {
  id: string;
  projectName: string;
  ticker: string;
  contractAddress: string;
  reward: string;
  days: number;
  lockUrl: string;
  contact: string;
  website: string;
  note: string;
  tokenTx: string;
  mopaoTx: string;
  status: StakingApplicationStatus;
  submittedAt: string;
}
export type StakingApplicationInput = Omit<StakingApplication, "id" | "status" | "submittedAt">;

const FILE = process.env.MOPAO_STAKING_APPLICATIONS_FILE?.trim() || ".cache/staking-applications.json";
const MAX_STORED = 500;
const PER_VISITOR_PER_DAY = 5;
const recent = new Map<string, number[]>();

function load(): StakingApplication[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(FILE, "utf8"));
    return Array.isArray(parsed) ? parsed as StakingApplication[] : [];
  } catch { return []; }
}

function persist(next: StakingApplication[]): void {
  mkdirSync(dirname(FILE), { recursive: true });
  const temporary = `${FILE}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(next), "utf8");
  renameSync(temporary, FILE);
}

const fail = (message: string, status: 400 | 409 | 429) => Object.assign(new Error(message), { status });

export function parseStakingApplication(body: Record<string, unknown>): StakingApplicationInput {
  const text = (key: string, max: number) => typeof body[key] === "string" ? (body[key] as string).trim().slice(0, max) : "";
  const link = (key: string, label: string, required: boolean) => {
    const value = text(key, 300);
    if (!value && !required) return "";
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password) return url.toString();
    } catch { /* reported below */ }
    throw fail(`Enter a valid ${label} link starting with https://`, 400);
  };
  const hash = (key: string) => {
    const value = text(key, 80).toLowerCase();
    if (value && !/^0x[a-f0-9]{64}$/.test(value)) throw fail("A transaction hash looks wrong. Paste the full hash starting with 0x.", 400);
    return value;
  };
  const projectName = text("projectName", 64);
  const ticker = text("ticker", 16).replace(/^\$/, "").toUpperCase();
  const contractAddress = text("contractAddress", 42);
  const reward = text("reward", 100);
  const days = Number(body.days);
  const contact = text("contact", 100);
  if (!projectName) throw fail("Enter your project name.", 400);
  if (!/^[A-Z0-9._-]{1,16}$/.test(ticker)) throw fail("Enter your token ticker.", 400);
  if (!/^0x[a-fA-F0-9]{40}$/.test(contractAddress)) throw fail("Enter your Robinhood Chain contract address.", 400);
  if (!reward) throw fail("Enter the reward amount.", 400);
  if (!Number.isInteger(days) || days < 30 || days > 730) throw fail("The pool must run between 30 and 730 days.", 400);
  if (!contact) throw fail("Enter your Telegram or X handle.", 400);
  return {
    projectName, ticker, contractAddress: contractAddress.toLowerCase(), reward, days, contact,
    lockUrl: link("lockUrl", "liquidity lock", true),
    website: link("website", "website", false),
    note: text("note", 600),
    tokenTx: hash("tokenTx"),
    mopaoTx: hash("mopaoTx"),
  };
}

export function createStakingApplication(input: StakingApplicationInput, visitor: string, now = Date.now()): StakingApplication {
  const times = (recent.get(visitor) ?? []).filter((at) => now - at < 86_400_000);
  if (times.length >= PER_VISITOR_PER_DAY) throw fail("Too many applications today. Try again tomorrow.", 429);
  const all = load();
  if (all.some((entry) => entry.contractAddress === input.contractAddress && entry.status !== "rejected")) {
    throw fail("This token already has an application.", 409);
  }
  const used = new Set(all.filter((entry) => entry.status !== "rejected").flatMap((entry) => [entry.tokenTx, entry.mopaoTx]).filter(Boolean));
  if (used.has(input.tokenTx) || used.has(input.mopaoTx)) throw fail("That transaction hash was already used in another application.", 409);
  if (all.filter((entry) => entry.status === "new").length >= MAX_STORED) throw fail("Applications are full right now. Message us on Telegram.", 429);
  const application: StakingApplication = { ...input, id: randomBytes(8).toString("hex"), status: "new", submittedAt: new Date(now).toISOString() };
  persist([application, ...all].slice(0, MAX_STORED * 2));
  recent.set(visitor, [...times, now]);
  return application;
}

export function listStakingApplications(): StakingApplication[] {
  return load();
}

export function setStakingApplicationStatus(id: string, status: "approved" | "rejected"): StakingApplication | null {
  const all = load();
  const current = all.find((entry) => entry.id === id);
  if (!current) return null;
  const updated = { ...current, status };
  persist(all.map((entry) => entry.id === id ? updated : entry));
  return updated;
}
