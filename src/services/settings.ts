/**
 * Small persisted settings for the running server. Runtime controls are
 * intentionally read only by the wallet-authenticated MOPAO admin.
 */
import { mkdirSync, readFileSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";

interface Settings {
  automationPaused: boolean;
  analystPaused: boolean;
}

const FILE = process.env.SETTINGS_FILE ?? ".cache/settings.json";
let settings: Settings = load();

function load(): Settings {
  try {
    const s = JSON.parse(readFileSync(FILE, "utf8")) as Partial<Settings>;
    return {
      automationPaused: Boolean(s.automationPaused),
      analystPaused: Boolean(s.analystPaused),
    };
  } catch {
    return {
      automationPaused: process.env.AUTOMATION_PAUSED === "1",
      analystPaused: process.env.ANALYST_PAUSED === "1",
    };
  }
}

export function getSettings(): Settings {
  return { ...settings };
}

export function setAutomationPaused(paused: boolean): Settings {
  settings = { ...settings, automationPaused: paused };
  persist();
  return getSettings();
}

export function setAnalystPaused(paused: boolean): Settings {
  settings = { ...settings, analystPaused: paused };
  persist();
  return getSettings();
}

function persist(): void {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(settings));
  } catch (err) {
    console.warn("[settings] could not persist:", err instanceof Error ? err.message : err);
  }
}

export function automationPaused(): boolean {
  return settings.automationPaused;
}

export function analystPaused(): boolean {
  return settings.analystPaused;
}
