import { dataServiceFetch } from "./data-service.js";

/** Plain-language token search over the live Trenches feed. A model only reads the filters; the rows are real data. */

const CHAINS: Record<string, { id: string; name: string; slug: string }> = {
  sol: { id: "501", name: "Solana", slug: "solana" },
  bsc: { id: "56", name: "BNB Chain", slug: "bsc" },
  base: { id: "8453", name: "Base", slug: "base" },
  eth: { id: "1", name: "Ethereum", slug: "ethereum" },
  robinhood: { id: "4663", name: "Robinhood Chain", slug: "robinhood" },
};
const NUMBERS = ["minLiquidityUsd", "minMarketCapUsd", "maxMarketCapUsd", "maxDevPercent", "maxTop10Percent", "maxSnipersPercent", "maxInsidersPercent", "minHolders", "minVolume1hUsd", "maxAgeMinutes"] as const;

export type Filters = Partial<Record<(typeof NUMBERS)[number], number>> & { chain: string; stage: "new" | "migrated" | "any"; dexPaid?: boolean; hasSocials?: boolean };

export function isFinderQuestion(question: string): boolean {
  return /\b(cari\w*|find|screen|filter|kasih|show me|list|rekomendasi\w*|ada)\b/i.test(question)
    && /\b(token|tokens|koin|coin|coins|gem|gems|launch\w*|trenches)\b/i.test(question)
    && /\b(baru|new|trenches|launch\w*|migrat\w*|graduat\w*|likuiditas|liquidity|liq|mc|mcap|market cap|dev|holder\w*|sniper\w*|insider\w*|top ?10|paid|volume|rame|trending|gem\w*)\b/i.test(question);
}

export const FILTER_TOOL = {
  type: "function" as const,
  function: {
    name: "set_token_filters",
    description: "Turn the user's token search into filters. Set only what the user asked for.",
    parameters: {
      type: "object",
      properties: {
        chain: { type: "string", enum: Object.keys(CHAINS), description: "Default sol" },
        stage: { type: "string", enum: ["new", "migrated", "any"], description: "new = still on the bonding curve, migrated = graduated to a DEX" },
        ...Object.fromEntries(NUMBERS.map((key) => [key, { type: "number" }])),
        dexPaid: { type: "boolean" },
        hasSocials: { type: "boolean" },
      },
    },
  },
};

export function readFilters(raw: unknown): Filters {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const filters: Filters = {
    chain: typeof input.chain === "string" && CHAINS[input.chain] ? input.chain : "sol",
    stage: input.stage === "new" || input.stage === "migrated" ? input.stage : "any",
  };
  for (const key of NUMBERS) if (Number.isFinite(Number(input[key])) && Number(input[key]) > 0) filters[key] = Number(input[key]);
  if (input.dexPaid === true) filters.dexPaid = true;
  if (input.hasSocials === true) filters.hasSocials = true;
  return filters;
}

type Card = Record<string, any>;

/** The feed is a live stream; the first message of each list holds everything on it right now. */
export async function readFeed(chainId: string, stages: string[]): Promise<Card[]> {
  const keys = stages.map((stage) => `${chainId}:${stage}`);
  const waiting = new Set(keys);
  const cards = new Map<string, Card>();
  try {
    const response = await dataServiceFetch(`/api/trenches/stream?lists=${keys.join(",")}`, 3102, 12000);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (waiting.size) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const line = buffer.slice(0, end).split("\n").find((part) => part.startsWith("data:"));
        buffer = buffer.slice(end + 2);
        if (!line) continue;
        const message = JSON.parse(line.slice(5)) as { key?: string; full?: Card[] };
        if (!message.full || !message.key) continue;
        waiting.delete(message.key);
        for (const card of message.full) cards.set(String(card.tokenAddress), { ...card, stage: message.key.split(":")[1] });
      }
    }
    await reader.cancel();
  } catch { /* whatever arrived before the timeout is still real data */ }
  return [...cards.values()];
}

const num = (value: unknown) => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const atMost = (value: unknown, limit?: number) => limit === undefined || (num(value) !== null && num(value)! <= limit);
const atLeast = (value: unknown, limit?: number) => limit === undefined || (num(value) !== null && num(value)! >= limit);

/** A card with an unknown value never passes a filter on that value. */
export function matches(card: Card, filters: Filters, now = Date.now()): boolean {
  const tags = card.tags ?? {}, market = card.market ?? {};
  const created = num(card.createdTimestamp);
  const age = created === null ? null : (now - (created < 1e12 ? created * 1000 : created)) / 60000;
  return atLeast(market.marketCapUsd, filters.minMarketCapUsd) && atMost(market.marketCapUsd, filters.maxMarketCapUsd)
    && atMost(tags.devHoldingsPercent, filters.maxDevPercent) && atMost(tags.top10HoldingsPercent, filters.maxTop10Percent)
    && atMost(tags.snipersPercent, filters.maxSnipersPercent) && atMost(tags.insidersPercent, filters.maxInsidersPercent)
    && atLeast(tags.totalHolders, filters.minHolders) && atLeast(market.volumeUsd1h, filters.minVolume1hUsd)
    && atMost(age, filters.maxAgeMinutes)
    && (!filters.dexPaid || card.social?.dexScreenerPaid === true)
    && (!filters.hasSocials || !!(card.social?.x || card.social?.telegram || card.social?.website));
}

async function liquidityOf(slug: string, addresses: string[]): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  for (let i = 0; i < addresses.length; i += 30) {
    try {
      const response = await fetch(`https://api.dexscreener.com/tokens/v1/${slug}/${addresses.slice(i, i + 30).join(",")}`, { signal: AbortSignal.timeout(10000) });
      for (const pair of await response.json() as Card[]) {
        const key = String(pair.baseToken?.address).toLowerCase(), value = num(pair.liquidity?.usd);
        if (value !== null && value > (found.get(key) ?? 0)) found.set(key, value);
      }
    } catch { /* unknown stays unknown */ }
  }
  return found;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = (value: unknown) => num(value) === null ? "n/a" : "$" + compact.format(Number(value));
const pct = (value: unknown) => num(value) === null ? "n/a" : `${Number(value).toFixed(0)}%`;

export async function findTokens(filters: Filters, indonesian: boolean): Promise<string> {
  const say = (id: string, en: string) => indonesian ? id : en;
  const chain = CHAINS[filters.chain];
  const stages = filters.stage === "new" ? ["NEW", "MIGRATING"] : filters.stage === "migrated" ? ["MIGRATED"] : ["NEW", "MIGRATING", "MIGRATED"];
  const cards = await readFeed(chain.id, stages);
  if (!cards.length) return say("Feed Trenches sedang tidak bisa dibaca. Coba lagi sebentar.", "The Trenches feed cannot be read right now. Try again shortly.");
  let rows = cards.filter((card) => matches(card, filters))
    .sort((a, b) => Number(b.market?.volumeUsd1h || 0) - Number(a.market?.volumeUsd1h || 0)).slice(0, 90);
  const liquidity = await liquidityOf(chain.slug, rows.map((card) => String(card.tokenAddress)));
  const depth = (card: Card) => liquidity.get(String(card.tokenAddress).toLowerCase()) ?? null;
  if (filters.minLiquidityUsd !== undefined) rows = rows.filter((card) => atLeast(depth(card), filters.minLiquidityUsd));
  const labels: Record<string, string> = {
    minLiquidityUsd: "liq ≥", minMarketCapUsd: "MC ≥", maxMarketCapUsd: "MC ≤", maxDevPercent: "dev ≤", maxTop10Percent: "top 10 ≤",
    maxSnipersPercent: "snipers ≤", maxInsidersPercent: "insiders ≤", minHolders: "holders ≥", minVolume1hUsd: "1h vol ≥", maxAgeMinutes: say("umur menit ≤", "age min ≤"),
  };
  const used = [
    chain.name,
    ...(filters.stage === "any" ? [] : [filters.stage]),
    ...NUMBERS.filter((key) => filters[key] !== undefined).map((key) => `${labels[key]} ${/Usd/.test(key) ? usd(filters[key]) : /Percent/.test(key) ? `${filters[key]}%` : filters[key]}`),
    ...(filters.dexPaid ? ["DEX paid"] : []),
    ...(filters.hasSocials ? ["socials"] : []),
  ].join(", ");
  if (!rows.length) return say(`Belum ada token yang lolos filter: ${used}. Coba longgarkan salah satu.`, `No token passes these filters right now: ${used}. Try loosening one.`);
  return [
    `**${say("Filter", "Filters")}:** ${used}. ${say(`${rows.length} lolos, diurutkan dari volume 1 jam.`, `${rows.length} match, sorted by 1h volume.`)}`,
    "",
    "| Token | MC | Liq | 1h Vol | Holders | Dev | Top 10 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows.slice(0, 8).map((card) => {
      const symbol = String(card.symbol || "?").replace(/[|[\]()\\\r\n]/g, "").slice(0, 16);
      const holders = num(card.tags?.totalHolders);
      return `| [${symbol}](/trade/${chain.id}/${card.tokenAddress}) | ${usd(card.market?.marketCapUsd)} | ${usd(depth(card))} | ${usd(card.market?.volumeUsd1h)} | ${holders === null ? "n/a" : holders} | ${pct(card.tags?.devHoldingsPercent)} | ${pct(card.tags?.top10HoldingsPercent)} |`;
    }),
    "",
    say("_Dari feed Trenches saat ini. Token launchpad sangat berisiko. Tempel CA-nya untuk scan lengkap. Ini bukan saran beli._", "_From the live Trenches feed. Launchpad tokens are high risk. Paste a contract for a full scan. This is not advice to buy._"),
  ].join("\n");
}
