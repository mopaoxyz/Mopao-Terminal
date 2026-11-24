/**
 * One stream of "stories" for the Home carousel: agent findings first, then the
 * five sections of the latest brief, each with a headline, a deck and the article.
 */
import { findings } from "./watch.js";
import { getMopaoListings } from "./mopao-listings.js";
import { activeIntelligencePromos } from "./intelligence-promos.js";
import type { Explanation } from "./explain.js";

export interface Story {
  id: string;
  type: "finding" | "brief";
  category: "market" | "trending" | "mopao_listed" | "project_update";
  kicker: string;
  headline: string;
  deck: string;
  body: string;
  accent: "gold" | "up" | "down" | "blue";
  subject: { type: "robinhood_pool"; poolAddress: string; tokenAddress: string; symbol: string; imageUrl: string | null } | { type: "robinhood_project"; tokenAddress: string; symbol: string; imageUrl: string | null; website: string | null } | { type: "coin"; id: number; symbol: string } | { type: "topic"; key: string } | { type: "market" };
  question: string;
  at: string;
  severity?: number;
  attribution?: Explanation | null;
  meta?: { calls: number; credits: number };
}

const KIND_LABEL: Record<string, string> = {
  robinhood_trending: "Robinhood trending",
  robinhood_move: "Robinhood move",
  coin_move: "Price move",
  volume_spike: "Volume spike",
  liquidation_burst: "Liquidations",
  dominance_break: "Dominance",
  sector_divergence: "Sector",
  sentiment_shift: "Sentiment",
};

/** Most cards the Home coverflow carries; older findings stay in /api/findings. */
export const MAX_CARDS = 8;
const ROBINHOOD_CARD_TARGET = 6;
const GLOBAL_CARD_TARGET = MAX_CARDS - ROBINHOOD_CARD_TARGET;
/** Findings older than this leave the carousel; brief cards fill the space instead. */
export const MAX_AGE_HOURS = Number(process.env.STORY_MAX_AGE_HOURS ?? 48);

function cleanPublicCopy(value: string): string {
  return value
    .replace(/\bGeckoTerminal(?:'s)?\b/gi, "Mopao Terminal")
    .replace(/\s*(?:Data|Source):\s*Mopao Terminal\.?/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function stream(): { stories: Story[]; lastScanAt: string | null; intervalMinutes: number; scanning: boolean } {
  const f = findings();
  // Prefer live findings. If the feed is between scans or its automation is
  // paused, keep the latest saved cards visible as clearly labelled archives.
  const cutoff = Date.now() - MAX_AGE_HOURS * 3_600_000;
  const fresh = f.findings.filter((x) => Date.parse(x.investigatedAt) >= cutoff).sort((a, b) => Date.parse(b.investigatedAt) - Date.parse(a.investigatedAt));
  const usingArchive = fresh.length === 0;
  const displayedFindings = usingArchive
    ? [...f.findings].sort((a, b) => Date.parse(b.investigatedAt) - Date.parse(a.investigatedAt))
    : fresh;
  const listedTokens = new Set(getMopaoListings().map((listing) => listing.tokenAddress.toLowerCase()));
  const fromFindings: Story[] = displayedFindings.map((x) => {
    const isRobinhood = x.subject.type === "robinhood_pool";
    const detail = isRobinhood
      ? x.detail
        .replace(/^.*? ranks #(\d+) in (?:GeckoTerminal's 6h )?Robinhood Chain trending pools, with (.*?)(?:\. Source: GeckoTerminal)?\.?$/i, `${x.subject.type === "robinhood_pool" ? x.subject.name : "Token"} ranks #$1 in Robinhood Chain trending pools. $2.`)
        .replace(/\$(\d{1,3}(?:\.\d{3})+)(?![\d.])/g, (_value, digits: string) => `$${digits.replace(/\./g, ",")}`)
      : x.detail;
    const publicDetail = cleanPublicCopy(detail);
    const deck = isRobinhood
      ? publicDetail.replace(/^.*?ranks #\d+ in Robinhood Chain trending pools\.\s*/i, "").replace(/;/g, " ·")
      : cleanPublicCopy(x.deck || publicDetail);
    const body = isRobinhood
      ? (publicDetail.match(/ranks #\d+/i)?.[0] ? `${publicDetail.match(/ranks #\d+/i)![0]} among Robinhood Chain trending pools.` : publicDetail)
      : cleanPublicCopy(x.summary);
    return ({
    id: x.id,
    type: "finding",
    category: isRobinhood ? (listedTokens.has(x.subject.type === "robinhood_pool" ? x.subject.tokenAddress.toLowerCase() : "") ? "mopao_listed" : "trending") : "market",
    kicker: `${usingArchive ? "MOPAO archive" : "MOPAO signal"} · ${KIND_LABEL[x.kind] ?? x.kind}`,
    headline: cleanPublicCopy(x.headline || x.title),
    deck,
    body,
    accent: x.kind === "robinhood_trending" ? "gold" : x.metric >= 0 ? "up" : "down",
    subject: x.subject.type === "robinhood_pool" ? { type: "robinhood_pool", poolAddress: x.subject.poolAddress, tokenAddress: x.subject.tokenAddress, symbol: x.subject.symbol, imageUrl: x.subject.imageUrl } : x.subject.type === "coin" ? { type: "coin", id: x.subject.id, symbol: x.subject.symbol } : { type: "market" },
    question: cleanPublicCopy(x.question),
    at: x.investigatedAt,
    severity: x.severity,
    attribution: x.attribution,
    meta: { calls: x.calls, credits: x.credits },
  });
  });
  const listings = getMopaoListings();
  const projectUpdates: Story[] = activeIntelligencePromos().flatMap((promo) => {
    const listing = listings.find((item) => item.tokenAddress.toLowerCase() === promo.tokenAddress.toLowerCase());
    const name = promo.projectName || listing?.name;
    const symbol = promo.symbol || listing?.symbol;
    if (!name || !symbol) return [];
    return [{
      id: `project-update:${promo.id}`, type: "finding", category: "project_update", kicker: "Project update",
      headline: cleanPublicCopy(promo.title), deck: cleanPublicCopy(promo.description), body: cleanPublicCopy(`${name} · ${symbol} on Robinhood Chain.`),
      accent: "gold", subject: { type: "robinhood_project", tokenAddress: promo.tokenAddress, symbol, imageUrl: promo.imageUrl || listing?.pool.baseToken.imageUrl || null, website: promo.website || listing?.website || null },
      question: cleanPublicCopy(`Give a neutral overview of ${name} (${symbol}) on Robinhood Chain, and summarize this project update.`), at: promo.createdAt,
    }];
  });
  const robinhoodStories = [...projectUpdates, ...fromFindings.filter((story) => story.subject.type === "robinhood_pool")]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const globalStories = fromFindings.filter((story) => story.subject.type !== "robinhood_pool")
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const stories: Story[] = [];
  let robinhoodIndex = 0;
  let globalIndex = 0;
  let robinhoodCount = 0;
  let globalCount = 0;
  // Three Robinhood stories for every global story, with remaining slots filled
  // by whichever source still has fresh material. This mix can widen as chains are added.
  while (stories.length < MAX_CARDS && (robinhoodIndex < robinhoodStories.length || globalIndex < globalStories.length)) {
    const preferGlobal = stories.length % 4 === 3;
    const canTakeRobinhood = robinhoodIndex < robinhoodStories.length && robinhoodCount < ROBINHOOD_CARD_TARGET;
    const canTakeGlobal = globalIndex < globalStories.length && globalCount < GLOBAL_CARD_TARGET;
    if ((preferGlobal && canTakeGlobal) || !canTakeRobinhood) {
      if (canTakeGlobal) { stories.push(globalStories[globalIndex++]); globalCount += 1; continue; }
    }
    if (canTakeRobinhood) { stories.push(robinhoodStories[robinhoodIndex++]); robinhoodCount += 1; continue; }
    if (globalIndex < globalStories.length) { stories.push(globalStories[globalIndex++]); globalCount += 1; continue; }
    if (robinhoodIndex < robinhoodStories.length) { stories.push(robinhoodStories[robinhoodIndex++]); robinhoodCount += 1; continue; }
    break;
  }
  return { stories, lastScanAt: f.lastScanAt, intervalMinutes: f.intervalMinutes, scanning: f.scanning };
}
