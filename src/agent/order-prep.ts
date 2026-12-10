import { dataServiceFetch } from "./data-service.js";
import { MOPAO_CA } from "./mopao-token.js";
import { readFeed } from "./token-finder.js";
import { locateToken, scanToken } from "./token-scan.js";

/**
 * "buy $10 of PEPE" or "beli $10 0x...": Mopao AI prepares the order and links to the real trade panel with the amount filled in.
 * It never signs or sends anything; the user reviews the quote and confirms in the panel.
 */

const CHAINS = [["501", "Solana"], ["56", "BNB Chain"], ["8453", "Base"], ["1", "Ethereum"], ["4663", "Robinhood Chain"]] as const;
const BUY = /\b(buy|beli|beliin|ape)\b/i;
const AMOUNT = /\$\s*(\d{1,6}(?:\.\d{1,2})?)(?![\d.])|(\d{1,6}(?:\.\d{1,2})?)\s*(?:usd[tc]?|dollars?|dolar|\$)/i;
const ADDRESS = /0x[a-fA-F0-9]{40}(?![a-fA-F0-9])|\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/;
const FILLER = /\b(of|worth|for|in|to|a|the|token|koin|coin|dong|nih|please|pls|tolong|sebesar|senilai|seharga|usd|usdc|usdt|dollars?|dolar|ca|on|di|me|saya|aku|gue|gw|with|pake|pakai|ini|itu|should|i|can|could|how|much|want|wanna|mau|pengen|ingin|gimana|apa|yang|aja|doang|sekarang|now|some|and|then|just|ya|kak|bro)\b/gi;

export interface Trigger { kind: "below" | "above"; price: number }
export interface Order { amount: number; address?: string; ticker?: string; trigger?: Trigger; sell?: boolean }

/** "when price below 0.00001": a price condition makes the order a rule instead of an immediate buy. */
const TRIGGER = /\b(?:when|if|once|kalau|kalo|pas|saat|ketika)\b\s*(?:the\s+)?(?:price|harga)?\s*(?:is\s+|nya\s+)?(?:(below|under|<=|<|turun\s+ke|di\s*bawah|dibawah)|(above|over|>=|>|naik\s+ke|di\s*atas|diatas))\s*\$?\s*(\d*\.?\d+(?:e-?\d+)?)/i;

const SELL = /\b(sell|jual)\b/i;
const PERCENT = /(\d{1,3}(?:\.\d{1,2})?)\s*(?:%|percent|persen)/i;

/** "sell 50% of mopao when price above X": only ever a rule, never an immediate sale. amount holds the percent. */
function parseSell(question: string): Order | null {
  if (!SELL.test(question)) return null;
  const when = question.match(TRIGGER);
  const pct = question.match(PERCENT);
  if (!when || !pct) return null;
  const percent = Number(pct[1]), price = Number(when[3]);
  if (!(percent > 0 && percent <= 100) || !(price > 0 && price < 1e9)) return null;
  const trigger: Trigger = { kind: when[1] ? "below" : "above", price };
  const text = question.replace(TRIGGER, " ");
  const address = text.match(ADDRESS)?.[0];
  if (address) return { amount: percent, address, trigger, sell: true };
  const rest = text.replace(PERCENT, " ").replace(SELL, " ").replace(FILLER, " ");
  const ticker = rest.match(/\$?\b((?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{2,12})\b/)?.[1];
  return { amount: percent, ticker, trigger, sell: true };
}

export function parseOrder(question: string): Order | null {
  if (!BUY.test(question)) return parseSell(question);
  const when = question.match(TRIGGER);
  const text = when ? question.replace(TRIGGER, " ") : question;
  const price = when ? Number(when[3]) : null;
  if (when && !(price !== null && Number.isFinite(price) && price > 0 && price < 1e9)) return null;
  const trigger: Trigger | undefined = when ? { kind: when[1] ? "below" : "above", price: price! } : undefined;
  const match = text.match(AMOUNT);
  if (!match) return null;
  const amount = Number(match[1] ?? match[2]);
  if (!(amount >= 1 && amount <= 100000)) return null;
  const address = text.match(ADDRESS)?.[0];
  if (address) return { amount, address, ...(trigger ? { trigger } : {}) };
  const rest = text.replace(AMOUNT, " ").replace(BUY, " ").replace(FILLER, " ");
  const ticker = rest.match(/\$?\b((?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{2,12})\b/)?.[1];
  return { amount, ticker, ...(trigger ? { trigger } : {}) };
}

interface Candidate { chainId: string; chainName: string; address: string; symbol: string; marketCap: number | null; liquidity: number | null; spot: boolean }

const num = (value: unknown) => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;

/** Tickers are looked up only in what Mopao itself lists: the Spot markets first, then the Trenches feed. */
async function findByTicker(ticker: string): Promise<Candidate[]> {
  const wanted = ticker.toLowerCase();
  if (wanted === "mopao") return [{ chainId: "4663", chainName: "Robinhood Chain", address: MOPAO_CA, symbol: "MOPAO", marketCap: null, liquidity: null, spot: true }];
  const found = new Map<string, Candidate>();
  const add = (candidate: Candidate) => { found.set(`${candidate.chainId}:${candidate.address.toLowerCase()}`, candidate); };
  await Promise.all(CHAINS.map(async ([chainId, chainName]) => {
    try {
      const response = await dataServiceFetch(`/api/markets?chain=${chainId}&kind=all&page=1&search=${encodeURIComponent(ticker)}`, 3104, 9000);
      if (!response.ok) return;
      const data = await response.json() as { pools?: Array<Record<string, any>> };
      for (const pool of data.pools ?? []) {
        if (String(pool.base?.symbol).toLowerCase() !== wanted || !pool.base?.address) continue;
        add({ chainId, chainName, address: String(pool.base.address), symbol: String(pool.base.symbol), marketCap: num(pool.marketCap), liquidity: num(pool.liquidity), spot: true });
      }
    } catch { /* this chain stays unknown */ }
  }));
  if (found.size) return rank(found);
  await Promise.all(CHAINS.map(async ([chainId, chainName]) => {
    for (const card of await readFeed(chainId, ["NEW", "MIGRATING", "MIGRATED"])) {
      if (String(card.symbol).toLowerCase() !== wanted || !card.tokenAddress) continue;
      add({ chainId, chainName, address: String(card.tokenAddress), symbol: String(card.symbol), marketCap: num(card.market?.marketCapUsd), liquidity: null, spot: false });
    }
  }));
  return rank(found);
}

const rank = (found: Map<string, Candidate>) => [...found.values()].sort((a, b) => (b.liquidity ?? b.marketCap ?? 0) - (a.liquidity ?? a.marketCap ?? 0));

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = (value: number | null) => value === null ? "n/a" : "$" + compact.format(value);

export interface BuyAction { chain: string; token: string; usd: number; symbol: string; trigger?: Trigger; side?: "sell"; percent?: number }

/** Symbols come from token metadata anyone can set, so only plain characters pass. */
const cleanSymbol = (value: string) => value.replace(/[^A-Za-z0-9$._-]/g, "").slice(0, 16);

/** Price rules stay hidden until the agent is announced. Set MOPAO_AGENT_RULES=1 to turn them on. */
export const agentRulesEnabled = (env: NodeJS.ProcessEnv = process.env) => env.MOPAO_AGENT_RULES === "1";

export async function prepareOrder(order: Order, indonesian: boolean): Promise<{ text: string; buy?: BuyAction }> {
  if (order.trigger && !agentRulesEnabled()) return { text: indonesian ? "Aturan beli atau jual otomatis dengan harga target segera hadir. Untuk sekarang Mopao AI belum bisa membuat aturan." : "Auto buy and sell rules are coming soon. Mopao AI cannot create rules yet." };
  const sink: { buy?: BuyAction } = {};
  const text = await build(order, indonesian, sink);
  return { text, buy: sink.buy };
}

async function build(order: Order, indonesian: boolean, sink: { buy?: BuyAction }): Promise<string> {
  const say = (id: string, en: string) => indonesian ? id : en;
  let target: { chainId: string; chainName: string; address: string; symbol: string; spot: boolean } | null = null;

  if (order.address) {
    const chain = await locateToken(order.address);
    if (!chain) return say("Aku belum menemukan market untuk kontrak itu di chain yang didukung Mopao. Kalau token masih di launchpad, buka dari Trenches.", "I could not find a market for that contract on a chain Mopao supports. If it is still on a launchpad, open it from Trenches.");
    target = { chainId: chain.id, chainName: chain.name, address: order.address, symbol: cleanSymbol(chain.symbol), spot: true };
  } else if (order.ticker) {
    const candidates = await findByTicker(order.ticker);
    if (!candidates.length) return say(`Aku tidak menemukan **${order.ticker}** di Spot atau Trenches Mopao. Tempel kontraknya, misalnya "${order.sell ? `jual ${order.amount}% 0x...` : `beli $${order.amount} 0x...`}".`, `I could not find **${order.ticker}** in Mopao Spot or Trenches. Paste its contract, for example "${order.sell ? `sell ${order.amount}% of 0x...` : `buy $${order.amount} of 0x...`}".`);
    if (candidates.length > 1) {
      return [
        say(`Ada ${candidates.length} token bernama **${order.ticker}**. Tempel kontrak yang kamu mau supaya tidak salah token:`, `${candidates.length} tokens are called **${order.ticker}**. Paste the contract you want so you do not trade the wrong one:`),
        "",
        "| Chain | MC | Liq | Contract |",
        "| --- | --- | --- | --- |",
        ...candidates.slice(0, 5).map((c) => `| ${c.chainName} | ${usd(c.marketCap)} | ${usd(c.liquidity)} | \`${c.address}\` |`),
        "",
        say("_Token palsu dengan nama yang sama itu umum. Cek kontraknya dulu._", "_Fake tokens with the same name are common. Check the contract first._"),
      ].join("\n");
    }
    target = candidates[0];
  } else {
    return say(`Mau beli token apa? Tulis ticker atau kontraknya, misalnya "beli $${order.amount} 0x...".`, `Which token? Give a ticker or a contract, for example "buy $${order.amount} of 0x...".`);
  }

  const report = await scanToken(target.address, indonesian);
  const link = `${target.spot ? "/trade/spot" : "/trade"}/${target.chainId}/${target.address}?usd=${order.amount}`;
  const title = target.symbol ? `: ${target.symbol} ${say("di", "on")} ${target.chainName}` : "";
  // The Buy card is only attached to this fixed reply, never to model text, so a token name cannot conjure one.
  if (order.sell && order.trigger) {
    const when = `${order.trigger.kind === "below" ? "≤" : "≥"} $${order.trigger.price}`;
    const name = target.symbol || say("token ini", "this token");
    sink.buy = { chain: target.chainId, token: target.address, usd: 0, symbol: target.symbol || "token", trigger: order.trigger, side: "sell", percent: order.amount };
    return [
      `**${say("Siapkan aturan", "Prepare a rule")}: ${say("jual", "sell")} ${order.amount}% ${say("dari", "of your")} ${name} ${say("saat harga", "when price")} ${when}**`,
      "",
      report ?? say("_Laporan scan belum tersedia untuk token ini._", "_No scan report is available for this token yet._"),
      "",
      say(
        `**Aturanmu:** jual ${order.amount}% posisi ${name} saat harga ${when}. Belum ada yang dijual sekarang. Tekan **Create rule** di kartu bawah, lalu nyalakan di halaman [Auto rules](/auto).`,
        `**Your rule:** sell ${order.amount}% of your ${name} when the price is ${when}. Nothing is sold now. Tap **Create rule** on the card below, then turn it on at the [Auto rules](/auto) page.`,
      ),
      "",
      say(
        "_Aturan hanya jalan selama Mopao terbuka di browser ini, dan penjualan yang terkirim tidak bisa dibatalkan. Harga isi bisa meleset dari pemicu. Bukan saran jual._",
        "_Rules run only while Mopao is open in this browser, and a sale that goes out cannot be undone. The fill price can differ from the trigger. Not advice to sell._",
      ),
    ].join("\n");
  }
  sink.buy = { chain: target.chainId, token: target.address, usd: order.amount, symbol: target.symbol || "token", ...(order.trigger ? { trigger: order.trigger } : {}) };
  if (order.trigger) {
    const when = `${order.trigger.kind === "below" ? "≤" : "≥"} $${order.trigger.price}`;
    const name = target.symbol || say("token ini", "this token");
    return [
      `**${say("Siapkan aturan", "Prepare a rule")}: ${say("beli", "buy")} $${order.amount} ${say("untuk", "of")} ${name} ${say("saat harga", "when price")} ${when}**`,
      "",
      report ?? say("_Laporan scan belum tersedia untuk token ini._", "_No scan report is available for this token yet._"),
      "",
      say(
        `**Aturanmu:** beli $${order.amount} saat harga ${when}. Belum ada yang dibeli sekarang. Tekan **Create rule** di kartu bawah, lalu nyalakan Auto buy di halaman [Auto rules](/auto).`,
        `**Your rule:** buy $${order.amount} when the price is ${when}. Nothing is bought now. Tap **Create rule** on the card below, then turn on Auto buy on the [Auto rules](/auto) page.`,
      ),
      "",
      say(
        "_Aturan hanya jalan selama Mopao terbuka di browser ini, dan order yang terkirim tidak bisa dibatalkan. Bukan saran beli._",
        "_Rules run only while Mopao is open in this browser, and an order that goes out cannot be undone. Not advice to buy._",
      ),
    ].join("\n");
  }
  return [
    `**${say("Siapkan beli", "Prepare a buy")} $${order.amount}${title}**`,
    "",
    report ?? say("_Laporan scan belum tersedia untuk token ini._", "_No scan report is available for this token yet._"),
    "",
    `**${say("Ordermu", "Your order")}:** $${order.amount} ${say("untuk", "of")} ${target.symbol || say("token ini", "this token")} ${say("di", "on")} ${target.chainName}. ${say("Tekan **Buy** di kartu bawah untuk eksekusi.", "Tap **Buy** on the card below to execute.")} [${say("Atau buka panel trade", "Or open the trade panel")}](${link})`,
    "",
    say(
      "_Dibayar dari koin native wallet Mopao-mu pada harga live. Cek token dan kontraknya dulu. Mopao AI tidak pernah mengirim order sendiri. Bukan saran beli._",
      "_Paid in the native coin of your Mopao wallet at the live price. Check the token and contract first. Mopao AI never sends an order by itself. Not advice to buy._",
    ),
  ].join("\n");
}
