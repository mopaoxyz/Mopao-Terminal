import { history } from "../src/services/gecko.ts";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
const address = "0x153b1969c6deee36e1a9e21ab69199dceb7c7295";
const frames = { "15m": "minute-15", "1m": "minute-1", "5m": "minute-5", "1h": "hour-1", "4h": "hour-4", "24h": "24h", "1y": "1y" };
mkdirSync(".cache/market-cache", { recursive: true });
let failed = 0;
for (const [range, frame] of Object.entries(frames)) {
  try {
    const value = await history(address, range);
    if (!value.candles.length) throw new Error("No candles returned");
    const key = `${["24h", "1y"].includes(range) ? "ohlcv" : "ohlcv-short"}:${address}:${frame}`;
    const file = `.cache/market-cache/${createHash("sha256").update(key).digest("hex")}.json`;
    writeFileSync(file, JSON.stringify({ value, expiresAt: Date.now() + 60000 }));
    console.log(`${range}: saved ${value.candles.length} actual provider candles, as of ${value.updatedAt}`);
  } catch (error) { failed++; console.error(`${range}: ${error.message}`); }
}
if (failed) process.exitCode = 1;
