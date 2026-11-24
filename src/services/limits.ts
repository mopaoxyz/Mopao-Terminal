/**
 * Caps on analyst questions answered with this site's shared OpenRouter key, so a public
 * link cannot run up the bill. All Analyst requests use MOPAO's server-managed key.
 * Counts live in memory and reset on restart; the daily cap resets at midnight UTC.
 */
export const LIMITS = {
  perHour: Number(process.env.ANALYST_SHARED_PER_HOUR ?? 6),
  perDay: Number(process.env.ANALYST_SHARED_PER_DAY ?? 40),
};

const hits = new Map<string, number[]>();
let day = "";
let dayCount = 0;

export type Gate = { ok: true; remainingToday: number } | { ok: false; reason: "hour" | "day"; message: string };

export function takeSharedQuestion(visitor: string, now = Date.now(), limits = LIMITS): Gate {
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) { day = today; dayCount = 0; }
  if (dayCount >= limits.perDay) {
    return { ok: false, reason: "day", message: "Mopao Analyst has reached today's usage limit. Please try again tomorrow." };
  }
  const recent = (hits.get(visitor) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= limits.perHour) {
    return { ok: false, reason: "hour", message: `You've reached the hourly Analyst limit (${limits.perHour}). Please try again later.` };
  }
  recent.push(now);
  hits.set(visitor, recent);
  dayCount += 1;
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
  return { ok: true, remainingToday: limits.perDay - dayCount };
}

export function sharedQuestionsToday(now = Date.now()): number {
  return new Date(now).toISOString().slice(0, 10) === day ? dayCount : 0;
}

/** Test helper. */
export function resetLimits(): void {
  hits.clear();
  day = "";
  dayCount = 0;
}
