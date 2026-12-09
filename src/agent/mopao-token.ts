import { dataServiceFetch } from "./data-service.js";

export const MOPAO_CA = "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096";

const SAFETY = /\b(aman|safe|rug|rugpull|scam|legit|worth|beli|buy|invest)\b/;

/** Small free models often pick the wrong tool for $MOPAO, so its live market row is handed to them directly. */
export async function mopaoTokenContext(question: string): Promise<string | null> {
  const q = question.toLowerCase();
  if (!q.includes(MOPAO_CA) && !(/\bmopao\b(?!\s+(terminal|ai|wallet))/.test(q) && SAFETY.test(q)) && !/\$mopao\b|\bmopao\s+(token|coin|price|market|chart|harga)|\b(price|harga|analyze|analisis|analisa)\b.*\bmopao\b(?!\s+(terminal|ai))/.test(q)) return null;
  try {
    const response = await dataServiceFetch(`/api/markets?chain=4663&kind=all&page=1&search=${MOPAO_CA}`, 3104, 10000);
    if (!response.ok) return null;
    const data = await response.json() as { asOf?: number; pools?: Array<Record<string, any>> };
    const pool = data.pools?.find((p) => String(p.base?.address).toLowerCase() === MOPAO_CA);
    if (!pool) return null;
    const row = { pair: pool.name, priceUsd: pool.price, marketCapUsd: pool.marketCap, liquidityUsd: pool.liquidity, volume24hUsd: pool.volume, change24hPercent: pool.change24h, observedAt: data.asOf };
    return `Live market data for the official $MOPAO token on Robinhood Chain (contract ${MOPAO_CA}), from Mopao Terminal. Use these figures; a null value means unavailable. ${JSON.stringify(row)}`;
  } catch { return null; }
}

/** Safety and "should I buy" questions about our own token get one fixed, factual answer: no verdict, no advice. */
export function mopaoSafetyReply(question: string, context: string, indonesian: boolean): string | null {
  const q = question.toLowerCase();
  if (!SAFETY.test(q) || /\b(cara|how|where|di ?mana)\b/.test(q)) return null;
  const row = JSON.parse(context.slice(context.indexOf("{"))) as Record<string, unknown>;
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  const usd = (value: unknown) => Number(value) > 0 ? "$" + compact.format(Number(value)) : indonesian ? "tidak tersedia" : "unavailable";
  const lines = indonesian
    ? [
      "Yang bisa kamu cek sendiri soal $MOPAO:",
      "",
      `- CA resmi di Robinhood Chain: \`${MOPAO_CA}\``,
      "- 8% supply dev dikunci di PinkLock, diumumkan di https://x.com/mopaoxyz",
      `- Sekarang: market cap ${usd(row.marketCapUsd)}, likuiditas ${usd(row.liquidityUsd)}, volume 24 jam ${usd(row.volume24hUsd)}`,
      "",
      "Ini token baru dan masih kecil, jadi risikonya tinggi dan harganya bisa naik turun tajam. Cek sendiri dulu, ini bukan saran beli atau jual.",
    ]
    : [
      "What you can check yourself about $MOPAO:",
      "",
      `- Official contract on Robinhood Chain: \`${MOPAO_CA}\``,
      "- The 8% dev supply is locked on PinkLock, announced on https://x.com/mopaoxyz",
      `- Right now: market cap ${usd(row.marketCapUsd)}, liquidity ${usd(row.liquidityUsd)}, 24h volume ${usd(row.volume24hUsd)}`,
      "",
      "It is a new, small token, so risk is high and the price can swing hard. Check for yourself, this is not advice to buy or sell.",
    ];
  return lines.join("\n");
}
