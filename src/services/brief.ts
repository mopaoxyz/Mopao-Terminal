/**
 * Automated market brief. MOPAO composes a structured brief from verified market data on a schedule
 * (every six hours in production) and on first request, so the Home screen always has
 * a fresh read of the market without anyone typing a prompt.
 */
import { mkdirSync, readFileSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import { automationPaused } from "./settings.js";
import { background } from "../storage/background.js";
import { generateDataBrief } from "./brief-data.js";
import { budgetAllows } from "./budget.js";

export interface Brief {
  text: string;
  generatedAt: string;
  model: string;
  calls: number;
  credits: number;
  durationMs: number;
  generationMode?: "ai" | "market-data";
  sourceUpdatedAt?: string;
}

export const BRIEF_REFRESH_MINUTES = Number(process.env.BRIEF_REFRESH_MINUTES ?? 720);
const REFRESH_MS = BRIEF_REFRESH_MINUTES * 60_000;
const CACHE_FILE = process.env.BRIEF_CACHE_FILE ?? ".cache/brief.json";

function load(): Brief | null {
  try {
    const b = JSON.parse(readFileSync(CACHE_FILE, "utf8")) as Brief;
    // Keep a stale brief: showing yesterday's read beats a blank Home while a new one
    // generates, or while automation is paused or the key is down. The schedule refreshes it.
    if (b && typeof b.text === "string" && b.text.trim()) return b;
  } catch {
    /* no cache yet */
  }
  return null;
}

function isStale(b: Brief): boolean {
  return !(Date.now() - Date.parse(b.generatedAt) < REFRESH_MS);
}

function save(b: Brief): void {
  try {
    mkdirSync(dirname(CACHE_FILE), { recursive: true });
    writeFileSync(CACHE_FILE, JSON.stringify(b));
  } catch (err) {
    console.warn("[brief] could not persist brief:", err instanceof Error ? err.message : err);
  }
}

let current: Brief | null = load();
let inflight: Promise<Brief> | null = null;
let timer: NodeJS.Timeout | null = null;
let lastAttempt = 0;

async function generate():Promise<Brief> {
 const started=Date.now();const data=await generateDataBrief();
 const brief:Brief={...data,generatedAt:new Date().toISOString(),model:"mopao-market-summary",generationMode:"market-data",durationMs:Date.now()-started};
 current=brief;save(brief);return brief;
}

/** Returns the latest brief, generating one if none exists yet. */
export function getBrief(): Promise<Brief> | Brief {
  if (current) {
    if (isStale(current) && !automationPaused() && Date.now()-lastAttempt>5*60000) background(refreshBrief());
    return current;
  }
  return refreshBrief();
}

export function refreshBrief(): Promise<Brief> {
  if (!inflight) {
    lastAttempt=Date.now();
    inflight = generate().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export function currentBrief(): Brief | null {
  return current;
}

/** Start the background schedule. Safe to call once at server boot. */
export function startBriefSchedule(): void {
  if (timer) return;
  // Warm on boot when there is no brief or only a stale one, then refresh on an interval.
  // Both respect the pause switch; a manual refresh from the API still works.
  if ((!current || isStale(current)) && !automationPaused() && budgetAllows("brief")) refreshBrief().catch((err) => console.error("[brief] initial generation failed:", err instanceof Error ? err.message : err));
  timer = setInterval(() => {
    if (automationPaused() || !budgetAllows("brief")) return;
    refreshBrief().catch((err) => console.error("[brief] refresh failed:", err instanceof Error ? err.message : err));
  }, REFRESH_MS);
  timer.unref();
}
