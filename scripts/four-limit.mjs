// One gate for every four.meme API call in the process (list sweep, token detail, fallback lists, launch stream).
// four.meme bans an IP for 15 minutes after a burst (2026-11-13: 12 parallel requests were enough), so calls are
// serialised with at least GAP_MS between them, and a 429 pauses everything for the "remain Ns" the API reports.
// Callers that can't wait (queue full or banned) get null and simply try again on their next turn.
const GAP_MS = Number(process.env.FOUR_MEME_GAP_MS || 3000);
const MAX_WAITING = 6;
let next = 0, pausedUntil = 0, waiting = 0;
export const fourPaused = () => Date.now() < pausedUntil;
/** fetch() through the gate; resolves null when skipped (banned / too many waiting). */
export async function fourFetch(url, init = {}) {
 if (fourPaused() || waiting >= MAX_WAITING) return null;
 waiting++;
 try {
  const slot = Math.max(Date.now(), next);
  next = slot + GAP_MS;
  if (slot > Date.now()) await new Promise(r => setTimeout(r, slot - Date.now()));
  if (fourPaused()) return null;
  const r = await fetch(url, {signal: AbortSignal.timeout(10000), ...init});
  if (r.status === 429) {
   const body = await r.clone().json().catch(() => null);
   const s = Number(String(body?.msg || '').match(/remain (\d+)s/)?.[1]);
   pausedUntil = Date.now() + (s > 0 ? s * 1000 + 10_000 : 15 * 60_000);
   console.error(`[four.meme] rate limited, pausing ${Math.round((pausedUntil - Date.now()) / 1000)}s`);
  }
  return r;
 } finally { waiting--; }
}
