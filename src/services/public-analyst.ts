import { createHash } from "node:crypto";
import { reserveHolderRequest, settleHolderRequest } from "./holder-access.js";

/** Open access to Mopao AI: no token needed, capped per visitor and for everyone together. */
export const publicAnalystEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.MOPAO_ANALYST_PUBLIC === "1";

const limit = (value: string | undefined, fallback: number) => Number(value) > 0 ? Math.floor(Number(value)) : fallback;

export async function reservePublicRequest(ip: string, requestId: string, env: NodeJS.ProcessEnv = process.env) {
  // Only a hash of the address is stored.
  const address = `public:${createHash("sha256").update(ip).digest("hex").slice(0, 24)}`;
  const own = await reserveHolderRequest(address, limit(env.MOPAO_ANALYST_DAILY_PER_VISITOR, 10), requestId);
  if (own.error) return { ok: false as const, status: 429 as const, message: own.error === "quota" ? "You reached today's Mopao AI limit. Hold 1M $MOPAO for 5 questions a day, or 5M for 15. It resets at 00:00 UTC." : "This question was already sent." };
  const all = await reserveHolderRequest("public-total", limit(env.MOPAO_ANALYST_DAILY_TOTAL, 500), `${address}:${requestId}`);
  if (all.error) {
    await settleHolderRequest(own.id, false);
    return { ok: false as const, status: 429 as const, message: "Mopao AI is at capacity today. Try again tomorrow." };
  }
  return { ok: true as const, address, reservationIds: [own.id, all.id] };
}
