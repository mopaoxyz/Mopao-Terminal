/** Health telemetry for MOPAO's shared Analyst service.
 *
 * Free providers do not expose a reliable remaining-quota meter. This records
 * what MOPAO can verify: which model succeeded, which failed, and whether the
 * fallback chain is being used. It deliberately never stores prompts or keys.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import { config } from "../config.js";

type Outcome = "success" | "rate_limited" | "unavailable" | "error";
type Row = { model: string; successes: number; failures: number; consecutiveFailures: number; lastSuccessAt: string | null; lastFailureAt: string | null; lastOutcome: Outcome | null };
type State = { models: Record<string, Row>; currentModel: string | null; lastFallbackAt: string | null; updatedAt: string | null };

const FILE = process.env.ANALYST_HEALTH_FILE ?? ".cache/analyst-health.json";
let state = load();

function load(): State {
  try {
    const value = JSON.parse(readFileSync(FILE, "utf8")) as Partial<State>;
    return { models: value.models && typeof value.models === "object" ? value.models : {}, currentModel: typeof value.currentModel === "string" ? value.currentModel : null, lastFallbackAt: typeof value.lastFallbackAt === "string" ? value.lastFallbackAt : null, updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null };
  } catch { return { models: {}, currentModel: null, lastFallbackAt: null, updatedAt: null }; }
}

function save(): void {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    const temporary = `${FILE}.tmp`;
    writeFileSync(temporary, JSON.stringify(state), "utf8");
    renameSync(temporary, FILE);
  } catch (error) { console.warn("[analyst-health] could not persist:", error instanceof Error ? error.message : error); }
}

function row(model: string): Row {
  return state.models[model] ??= { model, successes: 0, failures: 0, consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, lastOutcome: null };
}

function outcome(error: unknown): Outcome {
  const message = error instanceof Error ? error.message : String(error);
  if (/429|rate limit|quota|resource exhausted/i.test(message)) return "rate_limited";
  if (/retired|deprecated|not available|no provider|not a valid model|404|not found/i.test(message)) return "unavailable";
  return "error";
}

export function recordAnalystModelSuccess(model: string): void {
  const item = row(model); const now = new Date().toISOString();
  item.successes += 1; item.consecutiveFailures = 0; item.lastSuccessAt = now; item.lastOutcome = "success";
  state.currentModel = model; state.updatedAt = now; save();
}

export function recordAnalystModelFailure(model: string, error: unknown): void {
  const item = row(model); const now = new Date().toISOString();
  item.failures += 1; item.consecutiveFailures += 1; item.lastFailureAt = now; item.lastOutcome = outcome(error);
  state.lastFallbackAt = now; state.updatedAt = now; save();
}

export function analystHealthSummary() {
  const configured = Array.from(new Set([config.model, ...config.modelFallbacks]));
  const models = Array.from(new Set([...configured, ...Object.keys(state.models)])).map((model) => state.models[model] ?? { model, successes: 0, failures: 0, consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, lastOutcome: null });
  const alerts = models.filter((item) => item.consecutiveFailures >= 3).length;
  return { currentModel: state.currentModel, lastFallbackAt: state.lastFallbackAt, updatedAt: state.updatedAt, alerts, models };
}
