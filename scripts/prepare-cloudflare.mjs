import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
const paths = ["robinhood-pool-archive.json", "mopao-listings.json", "intelligence-promos.json", "brief.json", "watch.json"];
const seed = {};
for (const name of paths) {
  const path = `.cache/${name}`;
  if (existsSync(path)) seed[path] = JSON.parse(readFileSync(path, "utf8"));
}
if (existsSync(".cache/market-cache")) for (const name of readdirSync(".cache/market-cache")) {
  if (/^[a-f0-9]{64}\.json$/.test(name)) seed[`.cache/market-cache/${name}`] = JSON.parse(readFileSync(`.cache/market-cache/${name}`, "utf8"));
}
// Only public market data is bundled. Wallet quotas, admin metrics, shares,
// credentials and private conversations are deliberately excluded.
mkdirSync("src/cloudflare", { recursive: true });
writeFileSync("src/cloudflare/seed.json", JSON.stringify(seed));
console.log(`Prepared ${Object.keys(seed).length} public market snapshots for initial migration.`);
