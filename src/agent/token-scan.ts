import { MOPAO_CA } from "./mopao-token.js";

/** "Scan CA": a token report built straight from public data. No model is involved, so nothing is invented. */

const CHAINS: Record<string, { id: string; name: string }> = {
  solana: { id: "501", name: "Solana" },
  bsc: { id: "56", name: "BNB Chain" },
  base: { id: "8453", name: "Base" },
  ethereum: { id: "1", name: "Ethereum" },
  robinhood: { id: "4663", name: "Robinhood Chain" },
};
const ADDRESS = /0x[a-fA-F0-9]{40}(?![a-fA-F0-9])|\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/;
const INTENT = /\b(scan|cek|check|aman|safe|rug|scam|legit|analy[sz]e?|analisis|analisa|gimana|worth|beli|buy|info)\b/i;

/** The address to scan, when the message is just an address or asks about one. */
export function scanTarget(question: string): string | null {
  const address = question.match(ADDRESS)?.[0];
  if (!address) return null;
  const rest = question.replace(address, "").replace(/\b(ca|token|koin|coin|ini|this|dong|nih)\b/gi, "").replace(/[\s:?!.,]+/g, "");
  return !rest || INTENT.test(question) ? address : null;
}

type Json = Record<string, any>;
const getJson = async (url: string): Promise<Json | null> => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    return response.ok ? await response.json() as Json : null;
  } catch { return null; }
};

const num = (value: unknown) => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = (value: unknown) => num(value) === null ? "n/a" : "$" + compact.format(Number(value));
const price = (value: unknown) => num(value) === null ? "n/a" : "$" + new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 }).format(Number(value));
const signed = (value: unknown) => num(value) === null ? "n/a" : `${Number(value) > 0 ? "+" : ""}${Number(value).toFixed(1)}%`;
const percent = (value: number) => `${value < 10 ? value.toFixed(1) : value.toFixed(0)}%`;

export interface Security { holders: number | null; top10: number | null; dev: number | null; buyTax: number | null; sellTax: number | null; flags: string[]; passed: string[] }

const BURN = /^0x0{38}(00|dead)$/i;

export function evmSecurity(raw: Json, indonesian: boolean): Security {
  const say = (id: string, en: string) => indonesian ? id : en;
  const flags: string[] = [], passed: string[] = [];
  const check = (value: unknown, bad: string, good: string) => { if (value === "1") flags.push(bad); else if (value === "0") passed.push(good); };
  check(raw.is_honeypot, say("Terdeteksi honeypot (tidak bisa dijual)", "Honeypot detected (cannot sell)"), say("Bukan honeypot", "No honeypot"));
  check(raw.is_mintable, say("Supply masih bisa ditambah (mint)", "Supply can still be minted"), say("Tidak bisa mint", "Not mintable"));
  check(raw.hidden_owner, say("Ada owner tersembunyi", "Hidden owner"), say("Tidak ada owner tersembunyi", "No hidden owner"));
  check(raw.transfer_pausable, say("Transfer bisa dihentikan", "Transfers can be paused"), say("Transfer tidak bisa dihentikan", "Transfers cannot be paused"));
  if (raw.is_blacklisted === "1") flags.push(say("Kontrak bisa memblokir wallet", "Contract can blacklist wallets"));
  if (raw.can_take_back_ownership === "1") flags.push(say("Ownership bisa diambil kembali", "Ownership can be taken back"));
  const tax = (value: unknown) => num(value) === null ? null : Number(value) * 100;
  const buyTax = tax(raw.buy_tax), sellTax = tax(raw.sell_tax);
  if ((buyTax ?? 0) > 10 || (sellTax ?? 0) > 10) flags.push(say("Pajak transaksi tinggi", "High transfer tax"));
  const rows: Json[] = Array.isArray(raw.holders) ? raw.holders : [];
  // Pools, lockers and burn addresses are not someone's bag.
  const wallets = rows.filter((row) => !Number(row.is_contract) && !Number(row.is_locked) && !BURN.test(String(row.address)));
  const top10 = rows.length ? wallets.slice(0, 10).reduce((sum, row) => sum + Number(row.percent || 0) * 100, 0) : null;
  const dev = num(raw.creator_percent) === null ? null : Number(raw.creator_percent) * 100;
  return { holders: num(raw.holder_count), top10, dev, buyTax, sellTax, flags, passed };
}

export function solanaSecurity(raw: Json, indonesian: boolean): Security {
  const say = (id: string, en: string) => indonesian ? id : en;
  const flags: string[] = [], passed: string[] = [];
  if (raw.mintAuthority) flags.push(say("Supply masih bisa ditambah (mint)", "Supply can still be minted")); else passed.push(say("Tidak bisa mint", "Not mintable"));
  if (raw.freezeAuthority) flags.push(say("Token di wallet bisa dibekukan", "Tokens can be frozen")); else passed.push(say("Tidak bisa dibekukan", "Cannot be frozen"));
  if (raw.rugged) flags.push(say("Ditandai rugged oleh RugCheck", "Marked as rugged by RugCheck"));
  const known = raw.knownAccounts ?? {};
  const rows: Json[] = Array.isArray(raw.topHolders) ? raw.topHolders : [];
  const wallets = rows.filter((row) => !["AMM", "LOCKER"].includes(known[row.owner]?.type));
  const top10 = rows.length ? wallets.slice(0, 10).reduce((sum, row) => sum + Number(row.pct || 0), 0) : null;
  const supply = Number(raw.token?.supply);
  const dev = supply > 0 && num(raw.creatorBalance) !== null ? Number(raw.creatorBalance) / supply * 100 : null;
  return { holders: num(raw.totalHolders) || null, top10, dev, buyTax: null, sellTax: null, flags, passed };
}

async function collect(address: string, indonesian: boolean) {
  const evm = address.startsWith("0x");
  const same = (value: unknown) => evm ? String(value).toLowerCase() === address.toLowerCase() : value === address;
  const market = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
  const pair = ((market?.pairs ?? []) as Json[])
    .filter((row) => CHAINS[row.chainId] && same(row.baseToken?.address))
    .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0];
  if (!pair) return null;
  const chain = CHAINS[pair.chainId];
  const [security, orders] = await Promise.all([
    evm
      ? getJson(`https://api.gopluslabs.io/api/v1/token_security/${chain.id}?contract_addresses=${address}`).then((data) => { const raw = data?.result?.[address.toLowerCase()]; return raw ? evmSecurity(raw, indonesian) : null; })
      : getJson(`https://api.rugcheck.xyz/v1/tokens/${address}/report`).then((raw) => raw?.token ? solanaSecurity(raw, indonesian) : null),
    getJson(`https://api.dexscreener.com/orders/v1/${pair.chainId}/${address}`),
  ]);

  return { address, pair, chain, security, orders };
}

type Report = NonNullable<Awaited<ReturnType<typeof collect>>>;

/** Which supported chain holds the deepest market for this address, or null when none does. */
export async function locateToken(address: string): Promise<{ id: string; name: string; symbol: string } | null> {
  const evm = address.startsWith("0x");
  const market = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
  const pair = ((market?.pairs ?? []) as Json[])
    .filter((row) => CHAINS[row.chainId] && (evm ? String(row.baseToken?.address).toLowerCase() === address.toLowerCase() : row.baseToken?.address === address))
    .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0];
  return pair ? { ...CHAINS[pair.chainId], symbol: String(pair.baseToken?.symbol ?? "") } : null;
}

function warnings({ pair, security }: Report, indonesian: boolean) {
  const say = (id: string, en: string) => indonesian ? id : en;
  const flags = [...(security?.flags ?? [])], passed = [...(security?.passed ?? [])];
  const liquidity = num(pair.liquidity?.usd), cap = num(pair.marketCap);
  if (liquidity !== null && liquidity < 20000) flags.push(say(`Likuiditas tipis (${usd(liquidity)}), order besar akan menggeser harga`, `Thin liquidity (${usd(liquidity)}), large orders will move the price`));
  if ((security?.top10 ?? 0) > 30) flags.push(say(`10 wallet teratas pegang ${percent(security!.top10!)}`, `Top 10 wallets hold ${percent(security!.top10!)}`));
  if ((security?.dev ?? 0) > 5) flags.push(say(`Dev masih pegang ${percent(security!.dev!)} di wallet`, `Dev still holds ${percent(security!.dev!)} in the wallet`));
  const ageHours = num(pair.pairCreatedAt) ? (Date.now() - Number(pair.pairCreatedAt)) / 3600000 : null;
  if (ageHours !== null && ageHours < 72) flags.push(say("Token masih sangat baru", "Very new token"));
  return { flags, passed, liquidity, cap, ageHours };
}

const ageText = (ageHours: number | null, indonesian: boolean) => ageHours === null ? "n/a" : ageHours < 48 ? `${Math.max(1, Math.round(ageHours))} ${indonesian ? "jam" : "hours"}` : `${Math.round(ageHours / 24)} ${indonesian ? "hari" : "days"}`;
const dexPaid = (orders: Json | null) => orders ? (orders.orders ?? []).some((order: Json) => order.status === "approved") ? "Paid" : "Unpaid" : "n/a";

export async function scanToken(address: string, indonesian: boolean): Promise<string | null> {
  const say = (id: string, en: string) => indonesian ? id : en;
  const report = await collect(address, indonesian);
  if (!report) return null;
  const { pair, chain, security, orders } = report;
  const { flags, passed, liquidity, cap, ageHours } = warnings(report, indonesian);
  const ours = address.toLowerCase() === MOPAO_CA;
  const age = ageText(ageHours, indonesian);
  const txns = pair.txns?.h24;

  const holders = security
    ? [
      `| Holder | ${security.holders === null ? "n/a" : compact.format(security.holders)} |`,
      `| ${say("10 wallet teratas", "Top 10 wallets")} | ${security.top10 === null ? "n/a" : percent(security.top10)} |`,
      `| ${say("Wallet dev", "Dev wallet")} | ${security.dev === null ? "n/a" : percent(security.dev)} |`,
      ...(security.buyTax !== null && security.sellTax !== null ? [`| ${say("Pajak beli / jual", "Buy / sell tax")} | ${percent(security.buyTax)} / ${percent(security.sellTax)} |`] : []),
    ]
    : [`| ${say("Holder dan kontrak", "Holders and contract")} | n/a |`];

  return [
    `**${pair.baseToken.symbol}** (${pair.baseToken.name}) on ${chain.name}`,
    ...(ours ? [say("CA resmi $MOPAO. 8% supply dev dikunci di PinkLock, diumumkan di https://x.com/mopaoxyz", "Official $MOPAO contract. The 8% dev supply is locked on PinkLock, announced on https://x.com/mopaoxyz")] : []),
    "",
    "| Market | |",
    "| --- | --- |",
    `| ${say("Harga", "Price")} | ${price(pair.priceUsd)} |`,
    `| Market cap | ${usd(cap)} |`,
    `| ${say("Likuiditas", "Liquidity")} | ${usd(liquidity)} |`,
    `| ${say("Volume 24 jam", "24h volume")} | ${usd(pair.volume?.h24)} |`,
    `| 1h / 24h | ${signed(pair.priceChange?.h1)} / ${signed(pair.priceChange?.h24)} |`,
    `| ${say("Beli / jual 24 jam", "24h buys / sells")} | ${txns ? `${txns.buys} / ${txns.sells}` : "n/a"} |`,
    `| ${say("Umur pair", "Pair age")} | ${age} |`,
    "",
    `| ${say("Keamanan", "Safety")} | |`,
    "| --- | --- |",
    ...holders,
    `| DEX Screener | ${dexPaid(orders)} |`,
    "",
    flags.length ? `**${say("Perlu diperhatikan", "Watch out")} (${flags.length})**\n${flags.map((flag) => `- ⚠️ ${flag}`).join("\n")}` : say("Tidak ada tanda bahaya dari pemeriksaan ini.", "These checks found no warning signs."),
    ...(passed.length ? ["", `✅ ${passed.join(", ")}`] : []),
    "",
    `[${say("Buka di Mopao Spot", "Open in Mopao Spot")}](/trade/spot/${chain.id}/${pair.baseToken.address})`,
    "",
    say("_Data live dari DEX Screener dan pemeriksaan kontrak. Lolos cek bukan jaminan aman, dan ini bukan saran beli atau jual._", "_Live data from DEX Screener and contract checks. Passing them does not guarantee safety, and this is not advice to buy or sell._"),
  ].join("\n");
}

/** Two or three tokens side by side. */
export async function compareTokens(addresses: string[], indonesian: boolean): Promise<string | null> {
  const say = (id: string, en: string) => indonesian ? id : en;
  const found = (await Promise.all(addresses.slice(0, 3).map((address) => collect(address, indonesian)))).filter((report): report is Report => !!report);
  if (found.length < 2) return null;
  const notes = found.map((report) => warnings(report, indonesian));
  const row = (label: string, cell: (report: Report, index: number) => string) => `| ${label} | ${found.map(cell).join(" | ")} |`;
  return [
    row("", (r) => `**${r.pair.baseToken.symbol}**`),
    `| --- |${found.map(() => " --- |").join("")}`,
    row("Chain", (r) => r.chain.name),
    row(say("Harga", "Price"), (r) => price(r.pair.priceUsd)),
    row("Market cap", (r) => usd(r.pair.marketCap)),
    row(say("Likuiditas", "Liquidity"), (r) => usd(r.pair.liquidity?.usd)),
    row(say("Volume 24 jam", "24h volume"), (r) => usd(r.pair.volume?.h24)),
    row("24h", (r) => signed(r.pair.priceChange?.h24)),
    row("Holder", (r) => r.security?.holders ? compact.format(r.security.holders) : "n/a"),
    row(say("10 wallet teratas", "Top 10 wallets"), (r) => r.security?.top10 == null ? "n/a" : percent(r.security.top10)),
    row(say("Wallet dev", "Dev wallet"), (r) => r.security?.dev == null ? "n/a" : percent(r.security.dev)),
    row(say("Umur", "Age"), (_r, i) => ageText(notes[i].ageHours, indonesian)),
    row("DEX Screener", (r) => dexPaid(r.orders)),
    row(say("Peringatan", "Warnings"), (_r, i) => String(notes[i].flags.length)),
    "",
    ...found.flatMap((r, i) => notes[i].flags.length ? [`**${r.pair.baseToken.symbol}:** ${notes[i].flags.join("; ")}`, ""] : []),
    say("_Data live. Lebih sedikit peringatan bukan berarti aman, dan ini bukan saran beli atau jual._", "_Live data. Fewer warnings does not mean safe, and this is not advice to buy or sell._"),
  ].join("\n");
}

export function compareTargets(question: string): string[] | null {
  if (!/\b(banding\w*|compare|vs|versus)\b/i.test(question)) return null;
  const found: string[] = question.match(new RegExp(ADDRESS.source, "g")) ?? [];
  if (/\bmopao\b/i.test(question) && !found.some((a) => a.toLowerCase() === MOPAO_CA)) found.unshift(MOPAO_CA);
  return found.length > 1 ? found : null;
}
