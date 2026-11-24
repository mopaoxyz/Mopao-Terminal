// Read-only local API host: no schedules, AI keys, wallet signing or deployment.
process.env.NODE_ENV = "development";
process.env.ANALYST_PAUSED = "1";
process.env.AUTOMATION_PAUSED = "1";
process.env.SETTINGS_FILE = ".cache/stock-preview-settings.json";
// Load only the market-data key, never AI or swap credentials.
const { readFileSync } = await import("node:fs");
try {
  const match = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^COINGECKO_DEMO_API_KEY\s*=\s*(.+)$/m);
  if (match) process.env.COINGECKO_DEMO_API_KEY = match[1].trim().replace(/^["']|["']$/g, "");
} catch { /* The history endpoint reports a missing key explicitly. */ }
const { serve } = await import("@hono/node-server");
const { app } = await import("../src/app.ts");
serve({ fetch: app.fetch, port: 3100, hostname: "127.0.0.1" }, () => console.log("Stock preview API: http://127.0.0.1:3100 (no automation)"));
