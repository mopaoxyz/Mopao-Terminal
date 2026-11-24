import { createPublicClient, defineChain, webSocket, type Address, type Log } from "viem";
import { config } from "../config.js";
import type { RobinhoodPool } from "./gecko.js";

export interface RobinhoodLivePrice {
  priceUsd: number;
  timestamp: string;
  blockNumber: string | null;
  source: "robinhood-wss";
}

type Listener = (update: RobinhoodLivePrice) => void;
type WatchEntry = { stop: () => void; listeners: Set<Listener>; pool: RobinhoodPool; initialRatio: number | null; busy: boolean };
const watches = new Map<string, WatchEntry>();
const V2_SWAP = "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822";
const V3_SWAP = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const chain = defineChain({ id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [config.robinhoodRpcUrl] } } });
let client: ReturnType<typeof createPublicClient> | undefined;

function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  return fetch(config.robinhoodRpcUrl, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }).then(async (response) => {
    if (!response.ok) throw new Error(`Robinhood RPC returned ${response.status}`);
    const body = await response.json() as { result?: T; error?: { message?: string } };
    if (body.error || body.result === undefined) throw new Error(body.error?.message ?? "Robinhood RPC returned no result");
    return body.result;
  });
}

async function call(address: string, data: string): Promise<string> {
  return rpcCall<string>("eth_call", [{ to: address, data }, "latest"]);
}

function word(value: string, index = 0): bigint {
  const hex = value.replace(/^0x/, "");
  const start = index * 64;
  if (hex.length < start + 64) throw new Error("Incomplete pool response");
  return BigInt(`0x${hex.slice(start, start + 64)}`);
}

async function baseInQuote(address: string, baseAddress: string): Promise<number> {
  const [token0Result, token1Result] = await Promise.all([call(address, "0x0dfe1681"), call(address, "0xd21220a7")]);
  const token0 = `0x${token0Result.slice(-40)}`.toLowerCase();
  const token1 = `0x${token1Result.slice(-40)}`.toLowerCase();
  const base = baseAddress.toLowerCase();
  if (base !== token0 && base !== token1) throw new Error("Pool base token is not present in the swap pair");
  const [decimals0Hex, decimals1Hex] = await Promise.all([call(token0, "0x313ce567"), call(token1, "0x313ce567")]);
  const decimals0 = Number(word(decimals0Hex));
  const decimals1 = Number(word(decimals1Hex));
  if (decimals0 > 36 || decimals1 > 36) throw new Error("Unsupported token decimals");

  let token1PerToken0: number;
  try {
    const reserves = await call(address, "0x0902f1ac");
    const reserve0 = Number(word(reserves, 0)) / 10 ** decimals0;
    const reserve1 = Number(word(reserves, 1)) / 10 ** decimals1;
    token1PerToken0 = reserve1 / reserve0;
  } catch {
    const slot0 = await call(address, "0x3850c7bd");
    const sqrtPriceX96 = Number(word(slot0, 0));
    token1PerToken0 = (sqrtPriceX96 / 2 ** 96) ** 2 * 10 ** (decimals0 - decimals1);
  }
  return quotePerBase(token1PerToken0, base === token0);
}

export function quotePerBase(token1PerToken0: number, baseIsToken0: boolean): number {
  const ratio = baseIsToken0 ? token1PerToken0 : 1 / token1PerToken0;
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("Pool has no usable price ratio");
  return ratio;
}

async function handleLog(entry: WatchEntry, log: Log) {
  if (entry.busy || entry.pool.priceUsd == null || !log.topics[0]) return;
  if (log.topics[0].toLowerCase() !== V2_SWAP && log.topics[0].toLowerCase() !== V3_SWAP) return;
  entry.busy = true;
  try {
    const ratio = await baseInQuote(entry.pool.address, entry.pool.baseToken.address);
    entry.initialRatio ??= ratio;
    const priceUsd = entry.pool.priceUsd * ratio / entry.initialRatio;
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) return;
    const update: RobinhoodLivePrice = {
      priceUsd, timestamp: new Date().toISOString(),
      blockNumber: log.blockNumber == null ? null : `0x${log.blockNumber.toString(16)}`,
      source: "robinhood-wss",
    };
    for (const listener of entry.listeners) listener(update);
  } catch (error) {
    console.warn("[robinhood-wss] Could not derive live pool price:", error instanceof Error ? error.message : error);
  } finally { entry.busy = false; }
}

function startWatch(address: string, pool: RobinhoodPool): WatchEntry | null {
  if (!config.robinhoodWssUrl) return null;
  const existing = watches.get(address);
  if (existing) return existing;
  client ??= createPublicClient({ chain, transport: webSocket(config.robinhoodWssUrl, { reconnect: true, keepAlive: true }) });
  const entry: WatchEntry = { pool, listeners: new Set(), initialRatio: null, busy: false, stop: () => undefined };
  const unwatch = client.watchEvent({ address: address as Address, onLogs: (logs) => { for (const log of logs) void handleLog(entry, log); }, onError: (error) => console.warn("[robinhood-wss] Subscription error:", error instanceof Error ? error.message : error) });
  entry.stop = unwatch;
  watches.set(address, entry);
  void baseInQuote(pool.address, pool.baseToken.address).then((ratio) => { entry.initialRatio = ratio; }).catch(() => undefined);
  return entry;
}

export function subscribeRobinhoodPool(pool: RobinhoodPool, listener: Listener): () => void {
  const address = pool.address.toLowerCase();
  const entry = startWatch(address, pool);
  if (!entry) return () => undefined;
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size) { entry.stop(); watches.delete(address); }
  };
}
