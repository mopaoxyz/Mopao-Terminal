import type { RobinhoodPool } from "./api";

/**
 * Curated initial MOPAO Listed set, keyed by Robinhood Chain token contract.
 * These were selected from the previous candidate set using a stronger
 * observed market screen: reported market cap >= $250K, pool liquidity >=
 * $250K, 24h volume >= $50K, and not identified as a tokenized stock.
 * This is a fixed set: new tokens are never auto-listed from live metrics.
 */
export const MOPAO_LISTED_TOKEN_ADDRESSES = new Set<string>([
  "0x000050e18ffa3f8f7ad170eb9cef160eb3ed1111", // TORCH
  "0x020bfc650a365f8bb26819deaabf3e21291018b4", // CASHCAT
  "0x0b7c6c138dc75622f4200d157b13fb93e6bd94fa", // MOW
  "0x18e674231a58c239dc7daedcffe15ec3a24cff5c", // HOOKR
  "0x2e8c31162b855a2ffa90f6f8634643ad6f111e18", // AI
  "0x39dbed3a2bd333467115de45665cc57f813c4571", // PONS
  "0x5173d45a1191ee33cbb7d8c7e65f21b04ed54802", // RAM
  "0x56910d4409f3a0c78c64dd8d0545ff0705389870", // Index
  "0x6245e67affa44a23077f0ea7f981a8dc743a0c47", // FRONG
  "0x88ad8ddf1e3898412146a534538d418c6f8a9062", // STANDARD
  "0x94641b97010608c3827fb058074889f19868ff33", // VRAX
  "0xaa07a0e9209e16ac99708c3ec70159c6ef3128a3", // ORBIO
  "0xb8fa8010833463aac5595b55b9045479239eff79", // WTH
  "0xc60ba256b44334a0cd2c7242e98b88f031abb006", // V4
  "0xce24439f2d9c6a2289f741120fe202248b666666", // U
  "0xe8ffd7e24187f72afb08d75b1bb13088a989a791", // DELTA
  "0xedbf91223639800bcd5756815caf908df3b890be", // PRIORS
  "0xf9e990ccb47806ac9268922bd21dc9a91c8e8899", // DOPE
]);

export function isMopaoListed(pool: RobinhoodPool, adminListedAddresses: ReadonlySet<string> = new Set()): boolean {
  const address = pool.baseToken.address.trim().toLowerCase();
  return MOPAO_LISTED_TOKEN_ADDRESSES.has(address) || adminListedAddresses.has(address);
}
