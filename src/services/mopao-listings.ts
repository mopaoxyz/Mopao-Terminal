import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import { verifyMessage, type Address, type Hex } from "viem";
import { config } from "../config.js";
import type { RobinhoodPool } from "./gecko.js";

export interface MopaoListing {
  name: string;
  symbol: string;
  tokenAddress: string;
  poolAddress: string;
  geckoTerminalUrl: string;
  website?: string | null;
  xUrl?: string | null;
  telegramUrl?: string | null;
  description?: string | null;
  applicationId?: string | null;
  listedAt: string;
  pool: RobinhoodPool;
}

interface Challenge { message: string; expiresAt: number }
interface AdminSession { address: string; expiresAt: number }

const FILE = process.env.MOPAO_LISTINGS_FILE?.trim() || ".cache/mopao-listings.json";
const CHALLENGE_TTL_MS = 5 * 60_000;
const SESSION_TTL_MS = 8 * 60 * 60_000;
const challenges = new Map<string, Challenge>();
const sessions = new Map<string, AdminSession>();
let listings = loadListings();

function loadListings(): MopaoListing[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(FILE, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is MopaoListing => item && typeof item === "object"
      && typeof item.tokenAddress === "string" && /^0x[a-fA-F0-9]{40}$/.test(item.tokenAddress)
      && typeof item.poolAddress === "string" && typeof item.name === "string" && typeof item.symbol === "string"
      && typeof item.geckoTerminalUrl === "string" && item.pool && typeof item.pool === "object");
  } catch { return []; }
}

function persist(nextListings: MopaoListing[]): void {
  mkdirSync(dirname(FILE), { recursive: true });
  const temporary = `${FILE}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(nextListings, null, 2), "utf8");
  renameSync(temporary, FILE);
}

export function getMopaoAdminAddress(): string { return config.mopaoAdminAddress.toLowerCase(); }
export function getMopaoListings(): MopaoListing[] { return listings.map((listing) => ({ ...listing, pool: { ...listing.pool } })); }

export function createMopaoAdminChallenge(address: string): string | null {
  const normalized = address.trim().toLowerCase();
  if (!config.mopaoAdminAddress || normalized !== config.mopaoAdminAddress.toLowerCase()) return null;
  const nonce = randomBytes(24).toString("hex");
  const issuedAt = new Date().toISOString();
  const message = [
    "Mopao Terminal admin sign-in",
    `Address: ${normalized}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    "This signature only authorizes managing MOPAO token listings. It cannot move funds or submit transactions.",
  ].join("\n");
  challenges.set(normalized, { message, expiresAt: Date.now() + CHALLENGE_TTL_MS });
  return message;
}

export async function verifyMopaoAdminSignature(address: string, message: string, signature: string): Promise<string | null> {
  const normalized = address.trim().toLowerCase();
  const pending = challenges.get(normalized);
  challenges.delete(normalized);
  if (!pending || pending.expiresAt < Date.now() || pending.message !== message || !config.mopaoAdminAddress
    || normalized !== config.mopaoAdminAddress.toLowerCase() || !/^0x[a-fA-F0-9]{128,130}$/.test(signature)) return null;
  try {
    const valid = await verifyMessage({ address: normalized as Address, message, signature: signature as Hex });
    if (!valid) return null;
    const token = randomBytes(32).toString("base64url");
    sessions.set(token, { address: normalized, expiresAt: Date.now() + SESSION_TTL_MS });
    return token;
  } catch { return null; }
}

export function mopaoAdminSessionAllowed(token: string | undefined): boolean {
  if (!token || token.length > 128) return false;
  const session = sessions.get(token);
  if (!session) return false;
  if (session.expiresAt < Date.now() || session.address !== config.mopaoAdminAddress.toLowerCase()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export function addMopaoListing(entry: Omit<MopaoListing, "listedAt">): MopaoListing {
  const tokenAddress = entry.tokenAddress.toLowerCase();
  if (listings.length >= 100) throw Object.assign(new Error("MOPAO Listings is limited to 100 tokens."), { status: 409 });
  if (listings.some((item) => item.tokenAddress.toLowerCase() === tokenAddress)) throw Object.assign(new Error("This token is already MOPAO Listed."), { status: 409 });
  const listing: MopaoListing = { ...entry, tokenAddress, listedAt: new Date().toISOString() };
  const next = [...listings, listing];
  persist(next);
  listings = next;
  return listing;
}

export function removeMopaoListing(tokenAddress: string): boolean {
  const normalized = tokenAddress.toLowerCase();
  const next = listings.filter((listing) => listing.tokenAddress.toLowerCase() !== normalized);
  if (next.length === listings.length) return false;
  persist(next);
  listings = next;
  return true;
}
