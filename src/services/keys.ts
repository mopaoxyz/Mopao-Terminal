/** OpenRouter key handling. The AI key is supplied by MOPAO and stays server-side. */
import { config } from "../config.js";

function looksLikeKey(value: string | undefined | null): value is string {
  return typeof value === "string" && /^sk-or-v1-[a-f0-9]{40,}$/i.test(value.trim());
}

export function serverHasOpenRouterKey(): boolean { return looksLikeKey(process.env.OPENROUTER_API_KEY); }

let health: { ok: boolean | null; checkedAt: string | null } = { ok: null, checkedAt: null };
let timer: NodeJS.Timeout | null = null;

export function keyStatus() {
  return { serverKey: serverHasOpenRouterKey(), serverKeyHealthy: health.ok, serverKeyCheckedAt: health.checkedAt, cmcKey: !config.keyless };
}

async function callModel(key: string): Promise<Response> {
  return fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "http-referer": "http://localhost", "x-title": "Mopao Terminal" },
    body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: "hi" }], max_tokens: 1 }),
    signal: AbortSignal.timeout(15_000),
  });
}

export async function recheckServerKey(): Promise<void> {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!looksLikeKey(key)) return;
  try {
    const response = await callModel(key);
    health = { ok: response.ok || response.status === 429 ? true : response.status === 401 || response.status === 403 ? false : health.ok, checkedAt: new Date().toISOString() };
  } catch { /* retain the previous result on network failure */ }
}

export function startKeyHealth(): void {
  if (timer || !serverHasOpenRouterKey()) return;
  void recheckServerKey();
  timer = setInterval(() => void recheckServerKey(), 30 * 60_000);
  timer.unref();
}
