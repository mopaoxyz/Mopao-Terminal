/**
 * Trading on Lighter (Robinhood Chain) from the browser, with Lighter's own signer.
 * The wallet signs once to register a trading key. The key stays in this browser and can trade and
 * withdraw back to the owner's wallet, but it cannot send funds anywhere else without the wallet.
 */
import { createPublicClient, encodeFunctionData, erc20Abi, parseAbi, parseUnits, type Address, type Hex } from "viem";
import { robinhoodChain, robinhoodTransport } from "./wallet";
import type { Market } from "./lighter";

const API = "https://api.rh.lighter.xyz/api/v1";
const SIGNING_CHAIN_ID = 466324;
const CONTRACT: Address = "0x94bAB9693Ba2f6358507eFfcbd372b0660AFfF9d";
const USDG: Address = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const USDG_ASSET = 3;
const PERPS_ROUTE = 0;
/** Slots 0 to 3 and 157 belong to Lighter's own apps. */
const KEY_SLOT = 42;
const TX = { changeKey: 8, withdraw: 13, order: 14, cancel: 15, leverage: 20 } as const;
const LIMIT = 0;
const GOOD_TILL_TIME = 1;
const STOP_LOSS = 2;
const TAKE_PROFIT = 4;
/** Wider than a normal order: an exit that misses in a fast market is worse than a slightly worse price. */
const TRIGGER_SLIPPAGE = 0.03;
/** Just under Lighter's 28 day maximum. */
const ORDER_LIFETIME = 28 * 86_400_000 - 60_000;
export const SLIPPAGE = 0.01;
export const MIN_TRANSFER = 1;

const chain = createPublicClient({ chain: robinhoodChain, transport: robinhoodTransport });
const depositAbi = parseAbi(["function deposit(address _to, uint16 _assetIndex, uint8 _routeType, uint256 _amount) payable"]);

type SendEvm = (tx: { to: Address; data?: Hex; value?: bigint; chainId?: number }) => Promise<Hex>;
type Signed = { txInfo?: string; error?: string };
type Call<T> = (...args: unknown[]) => () => Promise<T>;
type Signer = {
  _createClient: Call<{ pk?: string; prv?: string; body?: string; error?: string }>;
  _createClientByPrv: Call<{ pk?: string; error?: string }>;
  _signChangePubKey: Call<Signed>;
  _signCreateOrder: Call<Signed>;
  _signUpdateLeverage: Call<Signed>;
  _signWithdraw: Call<Signed>;
  _signCancelOrder: Call<Signed>;
  _createAuthToken: Call<{ token?: string; error?: string }>;
};

export type Position = { marketId: number; symbol: string; long: boolean; size: number; entry: number; value: number; pnl: number; liquidation: number; leverage: number };
export type Account = { index: number; available: number; collateral: number; positions: Position[]; orderMarkets: number[] };

let signerPromise: Promise<Signer> | null = null;
/** The signer is 8 MB, so it only loads once someone actually trades. */
function loadSigner(): Promise<Signer> {
  signerPromise ??= (async () => {
    type GoRuntime = new () => { importObject: WebAssembly.Imports; run: (instance: WebAssembly.Instance) => void };
    const scope = window as unknown as Signer & { Go?: GoRuntime };
    if (!scope.Go) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/lighter/wasm_exec.js";
        script.onload = () => resolve();
        script.onerror = () => reject(Error("Could not load the trading signer"));
        document.head.append(script);
      });
    }
    const go = new scope.Go!();
    const file = await fetch("/lighter/lighter-signer-web.wasm");
    if (!file.ok) throw Error("Could not load the trading signer");
    const { instance } = await WebAssembly.instantiate(await file.arrayBuffer(), go.importObject);
    go.run(instance);
    for (let tries = 0; !scope._createClient; tries++) {
      if (tries > 100) throw Error("The trading signer did not start");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return scope;
  })().catch((error) => {
    signerPromise = null;
    throw error;
  });
  return signerPromise;
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(API + path, { signal: AbortSignal.timeout(12_000) });
  return response.json() as Promise<T>;
}

async function send(type: number, signed: Signed) {
  if (signed.error || !signed.txInfo) throw Error(signed.error || "Signing failed");
  const response = await fetch(`${API}/sendTx`, { method: "POST", body: new URLSearchParams({ tx_type: String(type), tx_info: signed.txInfo }), signal: AbortSignal.timeout(15_000) });
  const result = (await response.json()) as { code: number; message?: string; tx_hash?: string };
  if (result.code !== 200) throw Error(result.message || "Lighter rejected the request");
  return result.tx_hash;
}

/** Accepted is not the same as done: waits until Lighter has actually run the transaction. */
async function executed(hash: string | undefined) {
  for (let tries = 0; hash && tries < 12; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const tx = await get<{ code: number; status?: number }>(`/tx?by=hash&value=${hash}`).catch(() => null);
    if (tx?.status === 2) return;
  }
  throw Error("Lighter has not confirmed the change yet. Try again.");
}

async function nextNonce(account: number) {
  const result = await get<{ code: number; nonce: number; message?: string }>(`/nextNonce?account_index=${account}&api_key_index=${KEY_SLOT}`);
  if (result.code !== 200) throw Error(result.message || "Lighter is unavailable");
  return result.nonce;
}

/** The wallet's Lighter account, or null when it has never deposited. */
export async function readAccount(owner: string): Promise<Account | null> {
  const list = await get<{ code: number; message?: string; sub_accounts?: { index: number }[] }>(`/accountsByL1Address?l1_address=${owner}`);
  if (list.code === 21100) return null;
  if (!list.sub_accounts?.length) throw Error(list.message || "Could not read your account");
  const index = Math.min(...list.sub_accounts.map((a) => a.index));
  const detail = await get<{ accounts?: { available_balance: string; collateral: string; positions?: Record<string, string | number>[] }[] }>(`/account?by=index&value=${index}`);
  const account = detail.accounts?.[0];
  if (!account) throw Error("Could not read your account");
  return {
    index,
    available: Number(account.available_balance),
    collateral: Number(account.collateral),
    // Markets with an order waiting, with or without a position.
    orderMarkets: (account.positions ?? []).filter((p) => Number(p.open_order_count) > 0).map((p) => Number(p.market_id)),
    positions: (account.positions ?? [])
      .filter((p) => Number(p.position) !== 0)
      .map((p) => ({
        marketId: Number(p.market_id),
        symbol: String(p.symbol),
        long: Number(p.sign) > 0,
        size: Math.abs(Number(p.position)),
        entry: Number(p.avg_entry_price),
        value: Number(p.position_value),
        pnl: Number(p.unrealized_pnl),
        liquidation: Number(p.liquidation_price),
        leverage: Math.max(1, Math.round(100 / (Number(p.initial_margin_fraction) || 100))),
      })),
  };
}

const keyName = (owner: string, account: number) => `mopao.lighter.${owner.toLowerCase()}.${account}`;
const ready = new Set<number>();

async function isRegistered(account: number, publicKey: string) {
  const result = await get<{ api_keys?: { api_key_index: number; public_key: string }[] }>(`/apikeys?account_index=${account}&api_key_index=${KEY_SLOT}`);
  return !!result.api_keys?.some((k) => k.api_key_index === KEY_SLOT && k.public_key.replace(/^0x/, "") === publicKey.replace(/^0x/, ""));
}

/** Loads the saved trading key. False means the wallet has to enable trading (again). */
export async function restoreKey(owner: string, account: number): Promise<boolean> {
  const saved = localStorage.getItem(keyName(owner, account));
  if (!saved) return false;
  const signer = await loadSigner();
  const client = await signer._createClientByPrv(saved, SIGNING_CHAIN_ID, account, 0, KEY_SLOT)();
  if (!client.pk || !(await isRegistered(account, client.pk))) return false;
  ready.add(account);
  return true;
}

/** Creates a trading key in this browser and registers it with one wallet signature. No funds move. */
export async function enableTrading(owner: string, account: number, signText: (message: string) => Promise<string>) {
  const signer = await loadSigner();
  const nonce = await nextNonce(account);
  const seed = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  const client = await signer._createClient(seed, SIGNING_CHAIN_ID, account, nonce, KEY_SLOT)();
  if (!client.pk || !client.prv || !client.body) throw Error(client.error || "Could not create a trading key");
  const signature = await signText(client.body);
  await send(TX.changeKey, await signer._signChangePubKey(account, signature, nonce, KEY_SLOT)());
  for (let tries = 0; tries < 20; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    if (await isRegistered(account, client.pk)) {
      localStorage.setItem(keyName(owner, account), client.prv);
      ready.add(account);
      return;
    }
  }
  throw Error("Lighter has not confirmed the trading key yet. Try again in a minute.");
}

async function signerFor(account: number) {
  if (!ready.has(account)) throw Error("Enable trading first");
  return loadSigner();
}

/** Sets isolated margin, so a position can only lose the margin put into it. */
export async function setLeverage(account: number, marketId: number, leverage: number) {
  const signer = await signerFor(account);
  // The order that follows must not run before the new leverage is in place.
  await executed(await send(TX.leverage, await signer._signUpdateLeverage(account, marketId, Math.ceil(10_000 / leverage), 1, await nextNonce(account))()));
}

/** Market order that fills at once or not at all beyond the slippage limit. */
export async function marketOrder(account: number, market: Market, order: { buy: boolean; size: number; reduceOnly: boolean }) {
  const amount = Math.floor(order.size * 10 ** market.sizeDecimals + 1e-6);
  if (amount <= 0) throw Error("Order size is too small");
  const limit = Math.round(market.price * (order.buy ? 1 + SLIPPAGE : 1 - SLIPPAGE) * 10 ** market.priceDecimals);
  const signer = await signerFor(account);
  const clientOrderIndex = Date.now() % 2 ** 47;
  await send(TX.order, await signer._signCreateOrder(account, market.id, clientOrderIndex, String(amount), String(limit), order.buy ? 0 : 1, 1, 0, order.reduceOnly ? 1 : 0, "0", 0, await nextNonce(account))());
}

export type Trigger = { id: string; marketId: number; kind: TriggerKind; price: number };
export type TriggerKind = "tp" | "sl";

type ActiveOrder = { order_index: number; type: string; trigger_price: string; price: string; remaining_base_amount: string; is_ask: boolean; marketId: number };

async function activeOrders(account: number, marketIds: number[]): Promise<ActiveOrder[]> {
  const signer = await signerFor(account);
  const { token, error } = await signer._createAuthToken(account, KEY_SLOT)();
  if (!token) throw Error(error || "Could not read your orders");
  const lists = await Promise.all(marketIds.map(async (marketId) => {
    const response = await fetch(`${API}/accountActiveOrders?account_index=${account}&market_id=${marketId}`, { headers: { authorization: token }, signal: AbortSignal.timeout(12_000) });
    const result = (await response.json()) as { code: number; message?: string; orders?: Omit<ActiveOrder, "marketId">[] };
    if (result.code !== 200) throw Error(result.message || "Could not read your orders");
    return (result.orders ?? []).map((o) => ({ ...o, marketId }));
  }));
  return lists.flat();
}

/** The take profit and stop loss orders waiting on these markets. */
export async function readTriggers(account: number, marketIds: number[]): Promise<Trigger[]> {
  return (await activeOrders(account, marketIds))
    .filter((o) => o.type.startsWith("stop-loss") || o.type.startsWith("take-profit"))
    .map((o) => ({ id: String(o.order_index), marketId: o.marketId, kind: o.type.startsWith("stop-loss") ? "sl" : "tp", price: Number(o.trigger_price) }));
}

export type LimitOrder = { id: string; marketId: number; buy: boolean; price: number; size: number };

/** The limit orders still waiting for their price. */
export async function readLimitOrders(account: number, marketIds: number[]): Promise<LimitOrder[]> {
  return (await activeOrders(account, marketIds))
    .filter((o) => o.type === "limit")
    .map((o) => ({ id: String(o.order_index), marketId: o.marketId, buy: !o.is_ask, price: Number(o.price), size: Number(o.remaining_base_amount) }));
}

export type Fill = { id: string; marketId: number; symbol: string; buy: boolean; price: number; value: number; size: number; pnl: number; time: number; leverage: number | null };

/** The account's latest trades, newest first, with the profit or loss each one realized. */
export async function readHistory(account: number): Promise<Fill[]> {
  const signer = await signerFor(account);
  const { token, error } = await signer._createAuthToken(account, KEY_SLOT)();
  if (!token) throw Error(error || "Could not read your history");
  const response = await fetch(`${API}/trades?account_index=${account}&limit=50&sort_by=timestamp`, { headers: { authorization: token }, signal: AbortSignal.timeout(12_000) });
  type Trade = { trade_id_str: string; market_id: number; market_symbol: string; size: string; price: string; usd_amount: string; ask_account_id: number; ask_account_pnl?: string; bid_account_pnl?: string; timestamp: number; is_maker_ask: boolean; taker_initial_margin_fraction_before?: number; maker_initial_margin_fraction_before?: number };
  const result = (await response.json()) as { code: number; message?: string; trades?: Trade[] };
  if (result.code !== 200) throw Error(result.message || "Could not read your history");
  return (result.trades ?? [])
    .map((t) => {
      const sold = t.ask_account_id === account;
      const fraction = sold === t.is_maker_ask ? t.maker_initial_margin_fraction_before : t.taker_initial_margin_fraction_before;
      return { leverage: fraction ? Math.max(1, Math.round(10_000 / fraction)) : null, id: t.trade_id_str, marketId: t.market_id, symbol: t.market_symbol, buy: !sold, price: Number(t.price), value: Number(t.usd_amount), size: Number(t.size), pnl: Number((sold ? t.ask_account_pnl : t.bid_account_pnl) ?? 0), time: t.timestamp };
    })
    .sort((a, b) => b.time - a.time);
}

/** Waits in the book until the market reaches the price. Lighter holds it for up to 28 days. */
export async function limitOrder(account: number, market: Market, order: { buy: boolean; size: number; price: number }) {
  const amount = Math.floor(order.size * 10 ** market.sizeDecimals + 1e-6);
  if (amount <= 0) throw Error("Order size is too small");
  const price = Math.round(order.price * 10 ** market.priceDecimals);
  const signer = await signerFor(account);
  const clientOrderIndex = Date.now() % 2 ** 47;
  await executed(await send(TX.order, await signer._signCreateOrder(account, market.id, clientOrderIndex, String(amount), String(price), order.buy ? 0 : 1, LIMIT, GOOD_TILL_TIME, 0, "0", Date.now() + ORDER_LIFETIME, await nextNonce(account))()));
}

/**
 * Closes the whole position at market once the price reaches the trigger. Lighter runs it, so it works
 * with the browser closed, and drops it when the position is closed. It expires after 28 days.
 */
export async function setTrigger(account: number, market: Market, order: { long: boolean; kind: TriggerKind; price: number }) {
  const units = (price: number) => String(Math.round(price * 10 ** market.priceDecimals));
  const worst = order.price * (order.long ? 1 - TRIGGER_SLIPPAGE : 1 + TRIGGER_SLIPPAGE);
  const signer = await signerFor(account);
  const clientOrderIndex = Date.now() % 2 ** 47;
  // A size of 0 means the whole position, whatever its size is by then.
  await executed(await send(TX.order, await signer._signCreateOrder(account, market.id, clientOrderIndex, "0", units(worst), order.long ? 1 : 0, order.kind === "sl" ? STOP_LOSS : TAKE_PROFIT, 0, 1, units(order.price), Date.now() + ORDER_LIFETIME, await nextNonce(account))()));
}

export async function cancelOrder(account: number, order: { id: string; marketId: number }) {
  const signer = await signerFor(account);
  await executed(await send(TX.cancel, await signer._signCancelOrder(account, order.marketId, order.id, await nextNonce(account))()));
}

/** Moves USDG from the trading account back to the owner's own wallet. */
export async function withdraw(account: number, amount: string) {
  const signer = await signerFor(account);
  await send(TX.withdraw, await signer._signWithdraw(account, USDG_ASSET, PERPS_ROUTE, parseUnits(amount, 6).toString(), await nextNonce(account))());
}

export const walletUsdg = async (owner: string) => Number(await chain.readContract({ address: USDG, abi: erc20Abi, functionName: "balanceOf", args: [owner as Address] })) / 1e6;

/** Approves exactly this amount when needed, then deposits it into the owner's trading account. */
export async function deposit(owner: string, amount: string, sendEvm: SendEvm, onStep: (step: string) => void) {
  const units = parseUnits(amount, 6);
  const allowance = await chain.readContract({ address: USDG, abi: erc20Abi, functionName: "allowance", args: [owner as Address, CONTRACT] });
  const confirm = async (hash: Hex) => {
    const receipt = await chain.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== "success") throw Error("The transaction failed on chain");
  };
  if (allowance < units) {
    onStep("Approve USDG in your wallet");
    await confirm(await sendEvm({ to: USDG, chainId: robinhoodChain.id, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [CONTRACT, units] }) }));
  }
  onStep("Confirm the deposit in your wallet");
  await confirm(await sendEvm({ to: CONTRACT, chainId: robinhoodChain.id, data: encodeFunctionData({ abi: depositAbi, functionName: "deposit", args: [owner as Address, USDG_ASSET, PERPS_ROUTE, units] }) }));
}
