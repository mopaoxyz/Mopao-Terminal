// Mopao trade ledger: every confirmed Mopao trade is re-read on-chain from its tx hash and stored per wallet,
// so Portfolio PnL no longer depends on an indexer. Amounts come from the chain, never from the client.
// USD value = the counter leg (native coin x live native price at record time, or USD stablecoins 1:1).
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {EVM_CHAINS, SOLANA, isEvm, isTradeChain, addressKey} from '../shared/chains.mjs';
import {evm, sol, erc20Meta, units} from './chain-reads.mjs';
import {nativeUsd} from './native-prices.mjs';

const FILE = join(process.cwd(), '.cache', 'trade-ledger.json');
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WSOL = 'So11111111111111111111111111111111111111112';
/** USD stablecoins per chain (counted 1:1 as the trade's USD leg). */
export const USD_STABLES = {
 '56': ['0x55d398326f99059ff775485246999027b3197955', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d'],
 '1': ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xdac17f958d2ee523a2206206994597c13d831ec7', '0x6b175474e89094c44da98b954eedeac495271d0f'],
 '8453': ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x50c5725949a6f0c72e6c4a641f24049a917db0cb'],
 '4663': ['0x5fc5360d0400a0fd4f2af552add042d716f1d168'],
 '99901': ['0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65'],
 [SOLANA]: ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'],
};
const isStable = (chain, address) => (USD_STABLES[chain] || []).includes(addressKey(chain, address));
const isWrapped = (chain, address) => chain === SOLANA ? address === WSOL : addressKey(chain, address) === EVM_CHAINS[chain]?.wrapped;

let ledger = {};
try { ledger = JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch { /* first run */ }
let saving = null;
function save() {
 clearTimeout(saving);
 saving = setTimeout(() => { try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(FILE + '.tmp', JSON.stringify(ledger)); renameSync(FILE + '.tmp', FILE); } catch { /* retried on next record */ } }, 500);
}
const walletKey = (chain, wallet) => `${chain}:${addressKey(chain, wallet)}`;
export const ledgerEntries = (chain, wallet) => ledger[walletKey(chain, wallet)] || [];
/** One token's trades for the chart: only what the chart draws, oldest first. */
export const ledgerTrades = (chain, wallet, token) => ledgerEntries(chain, wallet)
 .filter(e => addressKey(chain, e.token) === addressKey(chain, token))
 .map(({tx, side, amount, usd, time}) => ({tx, side, amount, usd, time}));

/** Token/USD flows of one transaction for its signer. Returns null while the tx isn't visible yet. */
async function readSolana(signature) {
 const tx = await sol('getTransaction', [signature, {encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0}]);
 if (!tx) return null;
 if (tx.meta?.err) throw Error('Transaction failed on-chain');
 const keys = tx.transaction.message.accountKeys.map(k => typeof k === 'string' ? k : k.pubkey);
 const wallet = keys[0], index = 0, meta = tx.meta;
 const owned = list => (list || []).filter(b => b.owner === wallet);
 const pre = owned(meta.preTokenBalances), post = owned(meta.postTokenBalances);
 const deltas = new Map(), decimals = new Map();
 for (const [list, sign] of [[pre, -1n], [post, 1n]]) for (const b of list) {
  deltas.set(b.mint, (deltas.get(b.mint) || 0n) + sign * BigInt(b.uiTokenAmount.amount));
  decimals.set(b.mint, b.uiTokenAmount.decimals);
 }
 // SOL that went into the swap: wallet lamport change without the network fee and token-account rent
 // (rent of accounts opened here is refundable, rent returned by closed accounts is not trade proceeds).
 const preIdx = new Set(pre.map(b => b.accountIndex)), postIdx = new Set(post.map(b => b.accountIndex));
 const opened = post.filter(b => !preIdx.has(b.accountIndex)).reduce((s, b) => s + BigInt(meta.postBalances[b.accountIndex]), 0n);
 const closed = pre.filter(b => !postIdx.has(b.accountIndex) && Number(meta.postBalances[b.accountIndex]) === 0).reduce((s, b) => s + BigInt(meta.preBalances[b.accountIndex]), 0n);
 let native = BigInt(meta.postBalances[index]) - BigInt(meta.preBalances[index]) + BigInt(meta.fee) + opened - closed;
 if (deltas.has(WSOL)) { native += deltas.get(WSOL); deltas.delete(WSOL); }
 return {wallet, time: (tx.blockTime || Math.floor(Date.now() / 1000)) * 1000, nativeRaw: native, nativeDecimals: 9, deltas, decimals};
}
async function readEvm(chain, hash) {
 const [tx, receipt] = await Promise.all([evm(chain, 'eth_getTransactionByHash', [hash]), evm(chain, 'eth_getTransactionReceipt', [hash])]);
 if (!tx || !receipt) return null;
 if (receipt.status !== '0x1') throw Error('Transaction failed on-chain');
 const wallet = tx.from.toLowerCase(), topic = '0x' + wallet.slice(2).padStart(64, '0');
 const deltas = new Map();
 for (const log of receipt.logs || []) {
  if (log.topics?.[0] !== TRANSFER || log.topics.length !== 3 || log.data === '0x') continue;
  const token = log.address.toLowerCase(), amount = BigInt(log.data);
  if (log.topics[2] === topic) deltas.set(token, (deltas.get(token) || 0n) + amount);
  if (log.topics[1] === topic) deltas.set(token, (deltas.get(token) || 0n) - amount);
 }
 const block = BigInt(receipt.blockNumber);
 const gas = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice || tx.gasPrice || '0x0') + BigInt(receipt.l1Fee || '0x0');
 let native = null;
 try {
  const [after, before] = await Promise.all([evm(chain, 'eth_getBalance', [wallet, '0x' + block.toString(16)]), evm(chain, 'eth_getBalance', [wallet, '0x' + (block - 1n).toString(16)])]);
  native = BigInt(after) - BigInt(before) + gas;
 } catch { native = BigInt(tx.value || '0x0') > 0n ? -BigInt(tx.value) : null; } // pruned history: only a native buy is still known
 const wrapped = EVM_CHAINS[chain].wrapped;
 if (deltas.has(wrapped)) { native = (native ?? 0n) + deltas.get(wrapped); deltas.delete(wrapped); }
 const head = await evm(chain, 'eth_getBlockByNumber', [receipt.blockNumber, false]).catch(() => null);
 const decimals = new Map();
 for (const token of deltas.keys()) decimals.set(token, (await erc20Meta(chain, token).catch(() => null))?.decimals);
 return {wallet, time: head?.timestamp ? Number(BigInt(head.timestamp)) * 1000 : Date.now(), nativeRaw: native, nativeDecimals: 18, deltas, decimals};
}

/** Reads until the transaction is visible. Every attempt is bounded: in production one read never settled right after
 *  a trade, so the buy and the sell were never recorded. A transient RPC error is retried; a failed tx is not. */
export async function confirmedFlow(read, {attempts = 15, timeout = 10000, wait = 3000} = {}) {
 for (let attempt = 0; attempt < attempts; attempt++) {
  let timer;
  try {
   const flow = await Promise.race([read(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Read timed out')), timeout); })]);
   if (flow) return flow;
  } catch (error) {
   if (/failed on-chain/.test(error.message)) throw error;
  } finally { clearTimeout(timer); }
  if (attempt < attempts - 1) await new Promise(r => setTimeout(r, wait));
 }
 throw Error('Transaction not found yet');
}

// The record endpoint is public and every lookup costs RPC calls and disk, so both are bounded.
const MAX_WALLET_ENTRIES = 2000, MAX_ENTRIES = 100000;
let total = Object.values(ledger).reduce((sum, list) => sum + list.length, 0);
export function createRecordGuard({perMinute = 12, perClient = 3, overall = 30, now = Date.now} = {}) {
 const recent = new Map(), running = new Map();
 let active = 0;
 /** Returns a release function, or null when this caller has to wait. */
 return client => {
  const at = now();
  if (recent.size > 5000) for (const [key, times] of recent) if (at - times.at(-1) >= 60000) recent.delete(key);
  const times = (recent.get(client) || []).filter(time => at - time < 60000);
  if (times.length >= perMinute || (running.get(client) || 0) >= perClient || active >= overall) return null;
  times.push(at); recent.set(client, times);
  active++; running.set(client, (running.get(client) || 0) + 1);
  return () => { active--; const left = running.get(client) - 1; if (left) running.set(client, left); else running.delete(client); };
 };
}

/** Verify a confirmed trade on-chain and add it to its signer's ledger. Retries while the tx propagates (~45s). */
export async function recordTrade(chain, txHash) {
 if (!isTradeChain(chain)) throw Error('Unsupported network');
 if (!(isEvm(chain) ? /^0x[0-9a-fA-F]{64}$/ : /^[1-9A-HJ-NP-Za-km-z]{64,90}$/).test(txHash)) throw Error('Invalid transaction hash');
 const flow = await confirmedFlow(() => isEvm(chain) ? readEvm(chain, txHash) : readSolana(txHash));
 const key = walletKey(chain, flow.wallet), list = ledger[key] || [];
 if (list.some(e => e.tx === txHash)) return list.filter(e => e.tx === txHash);
 if (total >= MAX_ENTRIES || list.length >= MAX_WALLET_ENTRIES) throw Error('Trade history is full');
 let usdLeg = null;
 const stableUsd = [...flow.deltas].filter(([t]) => isStable(chain, t)).reduce((s, [t, raw]) => flow.decimals.get(t) == null ? NaN : s + Number(units(raw, flow.decimals.get(t))), 0);
 const nativeAmount = flow.nativeRaw === null ? null : Number(units(flow.nativeRaw, flow.nativeDecimals));
 const nativePrice = await nativeUsd(chain).catch(() => null);
 // Counter leg in USD (negative = paid, positive = received). Unknown parts make the whole leg unknown.
 if (Number.isFinite(stableUsd) && nativeAmount !== null && (nativeAmount === 0 || nativePrice)) usdLeg = stableUsd + (nativeAmount ? nativeAmount * nativePrice : 0);
 const tokens = [...flow.deltas].filter(([t, raw]) => raw !== 0n && !isStable(chain, t) && !isWrapped(chain, t));
 const added = [];
 for (const [token, raw] of tokens) {
  const decimals = flow.decimals.get(token);
  if (decimals == null) continue;
  const side = raw > 0n ? 'buy' : 'sell', amount = Math.abs(Number(units(raw, decimals)));
  // One token per trade: the counter leg must flow the opposite way, otherwise its USD value is unknown.
  const usd = tokens.length === 1 && usdLeg !== null && (side === 'buy' ? usdLeg < 0 : usdLeg > 0) ? Math.abs(usdLeg) : null;
  const entry = {tx: txHash, chain, token, side, amount, usd, time: flow.time, recordedAt: Date.now()};
  list.push(entry); added.push(entry);
 }
 if (!added.length) throw Error('No token trade found in this transaction');
 // Stored only once there is a trade, so a lookup that finds none leaves nothing behind.
 ledger[key] = list; total += added.length;
 list.sort((a, b) => a.time - b.time);
 save();
 return added;
}

/** Average-cost positions from the ledger. price(address) -> live USD price or null. */
export function ledgerPositions(chain, wallet, price, balance, symbol) {
 const groups = new Map();
 for (const e of ledgerEntries(chain, wallet)) (groups.get(e.token) || groups.set(e.token, []).get(e.token)).push(e);
 return [...groups].map(([token, entries]) => {
  let held = 0, cost = 0, realized = 0, bought = 0, sold = 0, known = true, buys = 0, sells = 0;
  for (const e of entries) {
   if (e.usd === null) known = false;
   if (e.side === 'buy') { buys++; held += e.amount; cost += e.usd ?? 0; bought += e.usd ?? 0; }
   else {
    sells++; sold += e.usd ?? 0;
    const part = held > 0 ? Math.min(e.amount, held) : 0, basis = held > 0 ? cost * part / held : 0;
    realized += (e.usd ?? 0) * (e.amount ? part / e.amount : 0) - basis; held -= part; cost -= basis;
   }
  }
  const bal = balance(token), live = price(token);
  // Tokens bought elsewhere and sold here have no basis: the uncovered part counts as unknown.
  const remaining = Math.min(held, bal ?? held), closed = (bal ?? held) <= held * 1e-9 || held <= 0;
  const unrealized = closed ? 0 : live === null ? null : remaining * live - (held > 0 ? cost * remaining / held : 0);
  const pnl = known && unrealized !== null ? realized + unrealized : null;
  return {address: token, symbol: symbol(token) || 'Token', chain, balance: bal, value: bal !== null && live !== null ? bal * live : null,
   bought: known ? bought : null, sold: known ? sold : null, realized: known ? realized : null, unrealized: known ? unrealized : null,
   pnl, pnlPercent: pnl !== null && bought > 0 ? pnl / bought * 100 : null, buyCount: buys, sellCount: sells, closed, lastActive: entries.at(-1).time, source: 'mopao'};
 });
}

/** Daily realized PnL from ledger sells (average cost), in the viewer's time zone. */
export function ledgerHistory(chain, wallet, begin, end, timeZone) {
 const formatter = new Intl.DateTimeFormat('en-CA', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'});
 const dateKey = t => { const p = Object.fromEntries(formatter.formatToParts(new Date(t)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
 const daily = new Map();
 for (let t = begin; t < Math.min(end, Date.now() + 1); t += 6 * 3600000) daily.set(dateKey(t), 0);
 const state = new Map();
 for (const e of ledgerEntries(chain, wallet)) {
  const s = state.get(e.token) || {held: 0, cost: 0, known: true}; state.set(e.token, s);
  if (e.usd === null) s.known = false;
  if (e.side === 'buy') { s.held += e.amount; s.cost += e.usd ?? 0; continue; }
  const part = s.held > 0 ? Math.min(e.amount, s.held) : 0, basis = s.held > 0 ? s.cost * part / s.held : 0;
  const pnl = s.known && e.usd !== null ? e.usd * (e.amount ? part / e.amount : 0) - basis : null;
  s.held -= part; s.cost -= basis;
  if (e.time < begin || e.time >= end) continue;
  const day = dateKey(e.time);
  daily.set(day, pnl === null || daily.get(day) === null ? null : (daily.get(day) || 0) + pnl);
 }
 const values = [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, pnl]) => ({date, pnl}));
 const complete = values.every(d => d.pnl !== null);
 return {daily: values, complete, realized: complete ? values.reduce((s, d) => s + d.pnl, 0) : null, source: 'mopao'};
}
