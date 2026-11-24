import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";

export interface IntelligencePromo {
  id: string; tokenAddress: string; geckoTerminalUrl?: string; projectName?: string; symbol?: string; website?: string | null; imageUrl?: string | null; title: string; description: string; amountUsdg: string; paymentReference: string;
  startsAt: string; endsAt: string; createdAt: string; active: boolean;
}
const FILE = process.env.INTELLIGENCE_PROMOS_FILE?.trim() || ".cache/intelligence-promos.json";
let promos = load();
function load(): IntelligencePromo[] {
  try {
    const data = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
    if (Array.isArray(data)) return data.filter((entry): entry is IntelligencePromo => Boolean(entry && typeof entry === "object" && typeof (entry as IntelligencePromo).id === "string" && typeof (entry as IntelligencePromo).tokenAddress === "string"));
  } catch { /* first run */ }
  return [];
}
function persist(next: IntelligencePromo[]) {
  mkdirSync(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2));
  renameSync(tmp, FILE);
}
export function listIntelligencePromos(): IntelligencePromo[] { return promos.map((promo) => ({ ...promo })); }
export function activeIntelligencePromos(now = Date.now()): IntelligencePromo[] {
  return promos.filter((promo) => promo.active && Date.parse(promo.startsAt) <= now && Date.parse(promo.endsAt) > now).map((promo) => ({ ...promo }));
}
export function addIntelligencePromo(input: Omit<IntelligencePromo, "id" | "createdAt" | "active">): IntelligencePromo {
  const promo = { ...input, id: randomUUID(), createdAt: new Date().toISOString(), active: true };
  const next = [promo, ...promos];
  persist(next);
  promos = next;
  return { ...promo };
}
export function deactivateIntelligencePromo(id: string): boolean {
  const current = promos.find((promo) => promo.id === id);
  if (!current || !current.active) return false;
  const next = promos.map((promo) => promo.id === id ? { ...promo, active: false } : promo);
  persist(next);
  promos = next;
  return true;
}
