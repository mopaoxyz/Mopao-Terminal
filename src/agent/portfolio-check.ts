import { dataServiceFetch } from "./data-service.js";

/** "Check my bags": reads the asker's public wallet balances and points at positions that may be hard to exit. */

export interface Wallets { evm?: string; sol?: string }

export function isPortfolioQuestion(question: string): boolean {
  return /\b(cek|check|review|analisa|analisis|analy[sz]e|lihat|roast)\b.*\b(bag|bags|portfolio|portofolio|holding\w*|posisi|positions?)\b/i.test(question)
    || /\b(bag|bags|portfolio|portofolio|holding\w*|posisi)\s+(gue|gua|gw|ku|saya|aku)\b/i.test(question)
    || /\bmy\s+(bag|bags|portfolio|holdings|positions)\b/i.test(question);
}

export function readWallets(raw: unknown): Wallets {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    ...(typeof input.evm === "string" && /^0x[a-fA-F0-9]{40}$/.test(input.evm) ? { evm: input.evm } : {}),
    ...(typeof input.sol === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input.sol) ? { sol: input.sol } : {}),
  };
}

const CHAINS = [
  { id: "501", name: "Solana", slug: "solana", wallet: "sol" },
  { id: "56", name: "BNB Chain", slug: "bsc", wallet: "evm" },
  { id: "8453", name: "Base", slug: "base", wallet: "evm" },
  { id: "1", name: "Ethereum", slug: "ethereum", wallet: "evm" },
  { id: "4663", name: "Robinhood", slug: "robinhood", wallet: "evm" },
] as const;

export interface Holding { chain: string; slug: string; chainName: string; address: string; symbol: string; native: boolean; value: number | null; risk: boolean; liquidity?: number | null }

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = (value: number | null | undefined) => value === null || value === undefined ? "n/a" : value >= 1000 ? "$" + compact.format(value) : "$" + value.toFixed(2);

async function holdingsOf(chain: (typeof CHAINS)[number], wallet: string): Promise<Holding[] | null> {
  try {
    const response = await dataServiceFetch(`/api/trenches/portfolio?chain=${chain.id}&wallet=${wallet}&lite=1`, 3102, 25000);
    if (!response.ok) return null;
    const data = await response.json() as { assets?: Array<Record<string, any>> };
    return (data.assets ?? []).filter((asset) => Number(asset.balance) > 0).map((asset) => ({
      chain: chain.id, slug: chain.slug, chainName: chain.name, address: String(asset.address || ""),
      symbol: String(asset.symbol || "?").replace(/[|[\]()\\\r\n]/g, "").slice(0, 16),
      native: !!asset.native, value: Number(asset.price) > 0 ? Number(asset.value) : null, risk: !!asset.risk,
    }));
  } catch { return null; }
}

async function addLiquidity(holdings: Holding[]) {
  await Promise.all(CHAINS.map(async (chain) => {
    const rows = holdings.filter((row) => row.chain === chain.id && !row.native).slice(0, 30);
    if (!rows.length) return;
    try {
      const response = await fetch(`https://api.dexscreener.com/tokens/v1/${chain.slug}/${rows.map((row) => row.address).join(",")}`, { signal: AbortSignal.timeout(10000) });
      const pairs = await response.json() as Array<Record<string, any>>;
      for (const row of rows) {
        const depths = pairs.filter((pair) => String(pair.baseToken?.address).toLowerCase() === row.address.toLowerCase()).map((pair) => Number(pair.liquidity?.usd || 0));
        row.liquidity = depths.length ? Math.max(...depths) : null;
      }
    } catch { /* leave unknown */ }
  }));
}

export function renderPortfolio(holdings: Holding[], failed: string[], indonesian: boolean): string {
  const say = (id: string, en: string) => indonesian ? id : en;
  const total = holdings.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const all = holdings.filter((row) => !row.native);
  // Dust under one cent would only bury the positions that matter.
  const tokens = all.filter((row) => (row.value ?? 0) >= 0.01).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const dust = all.length - Math.min(tokens.length, 10);
  const note = (row: Holding) => {
    if (row.risk) return say("⚠️ Ditandai berisiko", "⚠️ Flagged as risky");
    if (row.value === null) return say("⚠️ Tidak ada harga", "⚠️ No price");
    if (row.liquidity === undefined) return "n/a";
    if (row.liquidity === null) return say("⚠️ Pasar tidak ditemukan", "⚠️ No market found");
    if (row.liquidity < 20000) return say("⚠️ Likuiditas tipis", "⚠️ Thin liquidity");
    if (row.value > row.liquidity * 0.05) return say("⚠️ Posisi besar untuk pasarnya", "⚠️ Large for this market");
    return "✅ OK";
  };
  const biggest = tokens[0];
  const share = biggest && total > 0 ? (biggest.value ?? 0) / total * 100 : 0;
  const warned = tokens.filter((row) => note(row).startsWith("⚠️"));
  return [
    `**${say("Total terbaca", "Total read")}: ${usd(total)}** ${say(`dalam ${holdings.length} aset`, `across ${holdings.length} assets`)}`,
    "",
    ...(tokens.length
      ? [
        `| Token | Chain | ${say("Nilai", "Value")} | ${say("Likuiditas", "Liquidity")} | ${say("Catatan", "Note")} |`,
        "| --- | --- | --- | --- | --- |",
        ...tokens.slice(0, 10).map((row) => `| [${row.symbol}](/trade/spot/${row.chain}/${row.address}) | ${row.chainName} | ${usd(row.value)} | ${usd(row.liquidity)} | ${note(row)} |`),
      ]
      : [say("Tidak ada token bernilai di atas $0.01 selain coin native.", "No token above $0.01 besides native coins.")]),
    ...(dust > 0 ? ["", say(`${dust} token kecil atau tanpa harga tidak ditampilkan.`, `${dust} tiny or unpriced tokens are not shown.`)] : []),
    "",
    ...(share > 50 ? [say(`**${biggest!.symbol}** adalah ${share.toFixed(0)}% dari portfolio kamu.`, `**${biggest!.symbol}** is ${share.toFixed(0)}% of your portfolio.`)] : []),
    ...(warned.length ? [say(`${warned.length} posisi perlu dicek, bisa susah dijual di harga yang tampil.`, `${warned.length} positions need a look; they may be hard to sell at the shown price.`)] : []),
    ...(failed.length ? [say(`Belum terbaca: ${failed.join(", ")}.`, `Could not read: ${failed.join(", ")}.`)] : []),
    "",
    say("_Hanya membaca saldo, tidak bisa memindahkan apa pun. Bisa saja ada token yang belum terindeks. Ini bukan saran jual._", "_Read only, nothing can be moved. Some tokens may not be indexed yet. This is not advice to sell._"),
  ].join("\n");
}

export async function checkPortfolio(wallets: Wallets, indonesian: boolean): Promise<string> {
  if (!wallets.evm && !wallets.sol) return indonesian ? "Masuk dulu ke akun Mopao, lalu tanya lagi \"cek portfolio gue\"." : "Sign in to your Mopao account first, then ask \"check my portfolio\" again.";
  const failed: string[] = [];
  const results = await Promise.all(CHAINS.map(async (chain) => {
    const wallet = wallets[chain.wallet];
    if (!wallet) return [];
    const rows = await holdingsOf(chain, wallet);
    if (!rows) failed.push(chain.name);
    return rows ?? [];
  }));
  const holdings = results.flat();
  if (!holdings.length) return indonesian
    ? failed.length ? "Saldo belum bisa dibaca sekarang. Coba lagi sebentar." : "Wallet Mopao kamu masih kosong."
    : failed.length ? "Balances cannot be read right now. Try again shortly." : "Your Mopao wallet is empty.";
  await addLiquidity(holdings);
  return renderPortfolio(holdings, failed, indonesian);
}
