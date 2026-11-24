/**
 * Last-resort discovery for the shared Analyst key.
 *
 * Free providers change their catalogue often. We keep a small list of tested
 * models in config, then only consult OpenRouter's live catalogue after every
 * tested fallback is unavailable. That avoids needless requests in normal use
 * while still allowing a deployed site to recover from model retirements.
 */

const CATALOG_URL = "https://openrouter.ai/api/v1/models";
const CACHE_MS = 6 * 60 * 60 * 1_000;
const MAX_DISCOVERED = 24;
let cache: { models: string[]; expiresAt: number } | null = null;

type ModelRow = { id?: unknown; supported_parameters?: unknown };

export async function discoverFreeToolModels(key: string): Promise<string[]> {
  if (cache && cache.expiresAt > Date.now()) return cache.models;
  try {
    const response = await fetch(CATALOG_URL, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return cache?.models ?? [];
    const body = await response.json() as { data?: ModelRow[] };
    const models = (body.data ?? [])
      .filter((item) => {
        const id = typeof item.id === "string" ? item.id : "";
        const parameters = Array.isArray(item.supported_parameters) ? item.supported_parameters : [];
        return id.endsWith(":free")
          && !/content-safety/i.test(id)
          && parameters.includes("tools");
      })
      .map((item) => item.id as string)
      .slice(0, MAX_DISCOVERED);
    cache = { models, expiresAt: Date.now() + CACHE_MS };
    return models;
  } catch {
    return cache?.models ?? [];
  }
}
