import { mkdirSync, readFileSync, writeFileSync, renameSync } from "../storage/files.js";
import { dirname } from "node:path";
const FILE = process.env.AUTOMATION_AI_BUDGET_FILE || ".cache/automation-ai-budget.json";
export function takeAutomationCall(now = Date.now()): boolean {
  const configured = Number(process.env.AUTOMATION_AI_CALLS_PER_DAY ?? 4);
  const limit = Number.isInteger(configured) && configured >= 0 ? configured : 4;
  const date = new Date(now).toISOString().slice(0, 10);
  let state = { date, used: 0 };
  try { state = JSON.parse(readFileSync(FILE, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (state.date !== date) state = { date, used: 0 };
  if (!Number.isInteger(state.used) || state.used < 0) throw new Error("Invalid automation budget state");
  if (state.used >= limit) return false;
  state.used++;
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(`${FILE}.tmp`, JSON.stringify(state)); renameSync(`${FILE}.tmp`, FILE);
  return true;
}
