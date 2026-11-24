import { spawnSync } from "node:child_process";
process.loadEnvFile(".env");
const names = ["CMC_API_KEY", "COINGECKO_DEMO_API_KEY", "OPENROUTER_API_KEY", "RELAY_API_KEY", "ZEROX_API_KEY", "ROBINHOOD_RPC_URL", "ROBINHOOD_WSS_URL", "MOPAO_ADMIN_TOKEN", "MOPAO_ADMIN_ADDRESS", "MOPAO_BSC_FEE_RECIPIENT", "MOPAO_SOLANA_FEE_RECIPIENT", "OPENROUTER_MODEL", "OPENROUTER_MODEL_FALLBACKS", "OPENROUTER_AUTOMATION_MODEL", "WATCH_MAX_PER_DAY", "MOPAO_LISTING_PAYMENT_ADDRESS", "MOPAO_USDG_ADDRESS"];
const secrets = Object.fromEntries(names.filter((name) => process.env[name]?.trim()).map((name) => [name, process.env[name].trim()]));
for (const required of ["CMC_API_KEY", "OPENROUTER_API_KEY", "ROBINHOOD_RPC_URL", "MOPAO_ADMIN_TOKEN"]) if (!secrets[required]) throw new Error(`Missing required local setting: ${required}`);
const result = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "secret", "bulk"], { input: JSON.stringify(secrets), stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
process.exitCode = result.status ?? 1;
