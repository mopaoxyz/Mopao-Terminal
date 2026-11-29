// Real-time launches straight from the chain, so a token shows in Trenches the moment it is created:
//  - Solana: pump.fun program logs over the Solana WebSocket (CreateEvent + TradeEvent, "processed" commitment).
//  - BSC: four.meme TokenManager2 logs (TokenCreate + TokenPurchase/TokenSale), polled every ~0.8s via eth_getLogs.
// Same logic as other terminals: New = just created; Graduating = still on the curve, highest bonding % first,
// MC/bonding updated on every trade; Graduated = curve completed, shown the moment it completes, newest first.
// Streams run only while someone views a Trenches column of that chain (stopped after 60s without demand).
// Cards use the OKX memepump shape; unknown values stay undefined. Images/socials are filled in asynchronously.
import {createHash} from 'node:crypto';
import {solanaWsUrl, solanaWsFailed} from './rpc-pool.mjs';
import {pumpQuote, setPumpQuoteListener} from './pump-quote.mjs';
import {decodeAbiParameters} from 'viem';
import {nativeUsd} from './native-prices.mjs';
import {HolderBook} from './holder-stats.mjs';
import {fetchTokenMeta} from './token-metadata.mjs';
/** Holder book lives on the item but is never serialised to clients. */
const attachBook = (item, book) => { Object.defineProperty(item, 'book', {value: book, enumerable: false}); item.tags = {...item.tags, ...book.stats()}; };
import {touchEvmStream, evmItems, setEvmListener, evmStreamChains, evmGraduated, evmGraduating} from './trench-evm-stream.mjs';

const MAX_AGE = 6 * 3600000, MAX_ITEMS = 400, IDLE_STOP = 60000;
const live = {'501': new Map(), '56': new Map()};
let onChange = () => {};
export const setStreamListener = fn => { onChange = fn; setEvmListener(fn); };
export const streamItems = chain => {
 const own = [...(live[chain]?.values() || [])].filter(t => Date.now() - Number(t.createdTimestamp) <= MAX_AGE);
 if (!evmStreamChains.includes(chain)) return own;
 const seen = new Set(own.map(t => t.tokenAddress));
 return [...own, ...evmItems(chain).filter(t => !seen.has(t.tokenAddress))];
};
function remember(chain, item) {
 const map = live[chain];
 map.set(item.tokenAddress, item);
 if (map.size > MAX_ITEMS) map.delete(map.keys().next().value);
 onChange(chain);
}
// ---- Curve state of every token seen trading (not only launches seen live) ----------------------
const GRADUATING_MIN = 60, ACTIVE_WINDOW = 15 * 60000, CURVE_MAX = 8000;
const curves = {'501': new Map(), '56': new Map()}, graduated = {'501': new Map(), '56': new Map()}, meta = {'501': new Map(), '56': new Map()};
const keyOf = (chain, a) => chain === '501' ? String(a) : String(a).toLowerCase();
function noteCurve(chain, mint, mc, bonding) {
 const map = curves[chain], old = map.get(mint);
 if (old) map.delete(mint);
 map.set(mint, {mc: mc ?? old?.mc, bonding: bonding ?? old?.bonding, at: Date.now()});
 if (map.size > CURVE_MAX) map.delete(map.keys().next().value);
 if ((bonding ?? 0) >= GRADUATING_MIN) { if (!meta[chain].has(mint) && !live[chain].has(mint)) wantMeta(chain, mint); onChange(chain); }
}
/** Polled rows (OKX, Solana Tracker, four.meme) teach names/logos for tokens the stream only saw trading. */
export function learnMetadata(chain, items) {
 const map = meta[chain];
 if (!map) return;
 for (const t of items) {
  const a = keyOf(chain, t.tokenAddress || t.tokenContractAddress || '');
  if (!a) continue;
  const old = map.get(a);
  const social = {...old?.social, ...Object.fromEntries(Object.entries(t.social || {}).filter(([,value])=>value!=null && value!==''))};
  if (old?.logoUrl) { old.social = social; continue; }
  map.set(a, {name: t.name, symbol: t.symbol, logoUrl: t.logoUrl, social, createdTimestamp: t.createdTimestamp, creatorAddress: t.creatorAddress,
   protocolName: t.protocolName, protocolLogo: t.protocolLogo, quoteTokenAddress: t.quoteTokenAddress, tags: t.tags || {}});
  if (map.size > CURVE_MAX) map.delete(map.keys().next().value);
 }
}
const card = (chain, mint) => {
 const known = live[chain].get(mint) || meta[chain].get(mint);
 if (!known?.symbol) return null;
 return {chainIndex: chain, tokenAddress: mint, tokenContractAddress: mint, name: known.name || known.symbol, symbol: known.symbol, logoUrl: known.logoUrl || '',
  createdTimestamp: known.createdTimestamp, creatorAddress: known.creatorAddress, quoteTokenAddress: known.quoteTokenAddress,
  protocolId: chain === '501' ? 'stream:pumpfun' : 'stream:fourmeme', protocolName: known.protocolName || (chain === '501' ? 'Pump.fun' : 'Four.meme'), protocolLogo: known.protocolLogo ?? null,
  market: {...(live[chain].get(mint)?.market || {})}, tags: {...(known.tags || {})}, social: {...meta[chain].get(mint)?.social, ...(known.social || {})}, source: chain === '501' ? 'pumpfun' : 'fourmeme'};
};
/** Live overlay for the Graduating list: bonding/MC per token + stream-only tokens near completion. */
export function streamGraduating(chain) {
 if (!curves[chain]) return {overlay: new Map(), extras: evmStreamChains.includes(chain) ? evmGraduating(chain) : [], done: new Set()};
 const now = Date.now(), extras = [];
 for (const [mint, c] of curves[chain]) {
  if (graduated[chain].has(mint) || !(c.bonding >= GRADUATING_MIN && c.bonding < 100) || now - c.at > ACTIVE_WINDOW) continue;
  const item = card(chain, mint);
  if (!item) continue;
  item.bondingPercent = String(c.bonding); if (c.mc !== undefined) item.market.marketCapUsd = String(c.mc);
  extras.push(item);
 }
 // BSC also has Flap (and other launchpads) from the EVM stream.
 if (chain === '56') { const seen = new Set(extras.map(t => t.tokenAddress)); for (const t of evmGraduating('56')) if (!seen.has(t.tokenAddress)) extras.push(t); }
 extras.sort((a, b) => Number(b.bondingPercent) - Number(a.bondingPercent));
 return {overlay: curves[chain], extras: extras.slice(0, 100), done: new Set(graduated[chain].keys())};
}
/** Tokens whose curve completed while the stream ran, newest first. */
export function streamGraduated(chain) {
 if (evmStreamChains.includes(chain) && chain !== '56') return evmGraduated(chain);
 const evm = chain === '56' ? evmGraduated('56') : [];
 return [...(graduated[chain]?.values() || [])].map(g => {
  const item = card(chain, g.mint);
  if (!item) return null;
  const c = curves[chain].get(g.mint);
  return {...item, venue: chain === '501' ? 'PumpSwap' : 'PancakeSwap', bondingPercent: '100', migratedEndTimestamp: String(g.time), ...(c?.mc !== undefined ? {market: {...item.market, marketCapUsd: String(c.mc)}} : {})};
 }).filter(Boolean).concat(evm).sort((a, b) => Number(b.migratedEndTimestamp) - Number(a.migratedEndTimestamp)).slice(0, 100);
}
function graduate(chain, mint, time) {
 if (graduated[chain].has(mint)) return;
 graduated[chain].set(mint, {mint, time: time || Date.now()});
 if (graduated[chain].size > 300) graduated[chain].delete(graduated[chain].keys().next().value);
 // Keep the card (name, image, holders...) of a stream-born token before it leaves the New list.
 const known = live[chain].get(mint);
 // Same object: an image that lands after graduation (bundled launches complete in seconds) still reaches the card.
 if (known?.symbol && !meta[chain].get(mint)?.logoUrl) meta[chain].set(mint, known);
 savedDirty = true;
 live[chain].delete(mint);
 if (!meta[chain].has(mint) && !live[chain].has(mint)) wantMeta(chain, mint);
 onChange(chain);
}
// Metadata for tokens first seen trading: DexScreener (Solana, batched) / four.meme detail (BSC).
const metaQueue = {'501': new Set(), '56': new Set()}, metaTried = new Set();
function wantMeta(chain, mint) { if (!metaTried.has(chain + mint)) metaQueue[chain].add(mint); }
setInterval(async () => {
 const batch = [...metaQueue['501']].slice(0, 30);
 if (!batch.length) return;
 batch.forEach(m => { metaQueue['501'].delete(m); metaTried.add('501' + m); });
 try {
  const pairs = await (await fetch('https://api.dexscreener.com/tokens/v1/solana/' + batch.join(','), {signal: AbortSignal.timeout(8000)})).json();
  for (const pair of Array.isArray(pairs) ? pairs : []) {
   const b = pair.baseToken; if (!b || !batch.includes(b.address) || meta['501'].has(b.address)) continue;
   const links = Object.fromEntries((pair.info?.socials || []).map(x => [x.type, x.url]));
   meta['501'].set(b.address, {name: b.name, symbol: b.symbol, logoUrl: pair.info?.imageUrl || '', social: {x: links.twitter, telegram: links.telegram, website: pair.info?.websites?.[0]?.url},
    createdTimestamp: pair.pairCreatedAt ? String(pair.pairCreatedAt) : undefined, protocolName: 'Pump.fun', quoteTokenAddress: 'So11111111111111111111111111111111111111112'});
  }
  onChange('501');
 } catch { batch.forEach(m => metaTried.delete('501' + m)); }
}, 1500).unref?.();
setInterval(() => {
 for (const mint of [...metaQueue['56']].slice(0, 3)) {
  metaQueue['56'].delete(mint); metaTried.add('56' + mint);
  const item = {tokenAddress: mint, market: {}, social: {}};
  fourDetail(item).then(() => { if (item.symbol) { meta['56'].set(mint, {...item}); onChange('56'); } });
 }
}, 700).unref?.();

// ---- Graduated persistence: the last 100 graduations per chain survive restarts (no age cutoff, like BasedBot's
// Migrated list); provider lists (OKX, Solana Tracker) are often unavailable, so these are the main source.
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {fourFetch} from './four-limit.mjs';
const GRAD_FILE = join(process.cwd(), '.cache', 'stream-graduated.json');
let savedDirty = false;
try {
 const saved = JSON.parse(readFileSync(GRAD_FILE, 'utf8'));
 for (const chain of Object.keys(graduated)) for (const g of saved[chain] || []) {
  graduated[chain].set(g.mint, {mint: g.mint, time: g.time});
  if (g.card) meta[chain].set(g.mint, g.card);
  if (g.mc !== undefined) curves[chain].set(g.mint, {mc: g.mc, bonding: 100, at: g.time});
 }
} catch { /* first run */ }
setInterval(() => {
 if (!savedDirty) return;
 savedDirty = false;
 const out = {};
 for (const chain of Object.keys(graduated)) out[chain] = [...graduated[chain].values()].sort((a, b) => b.time - a.time).slice(0, 100)
  .map(g => ({mint: g.mint, time: g.time, card: meta[chain].get(g.mint) || null, mc: curves[chain].get(g.mint)?.mc}));
 try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(GRAD_FILE + '.tmp', JSON.stringify(out)); renameSync(GRAD_FILE + '.tmp', GRAD_FILE); } catch { savedDirty = true; }
}, 30000).unref?.();

const demand = {'501': 0, '56': 0};
/** Called on every Trenches request for a stream chain; starts the chain's stream if needed. */
export function touchStream(chain) {
 touchEvmStream(chain);
 if (!(chain in demand)) return;
 demand[chain] = Date.now();
 if (chain === '501') { startPump(); startLaunchpads(); } else startFour();
}
export const streamChains = Object.keys(demand);

// ---- Solana: pump.fun --------------------------------------------------------------------------
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const disc = name => createHash('sha256').update('event:' + name).digest().subarray(0, 8).toString('hex');
const CREATE = disc('CreateEvent'), TRADE = disc('TradeEvent'), COMPLETE = disc('CompleteEvent');
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(bytes) {
 let n = BigInt('0x' + Buffer.from(bytes).toString('hex')), out = '';
 while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
 for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
 return out;
}
let pump = null;
function startPump() {
 if (pump) return;
 const ws = new WebSocket(solanaWsUrl());
 pump = ws;
 let heard = Date.now(), gotAny = false;
 // A connection that opens but stays silent (quota used up) counts as failed, so the next endpoint is used.
 const idle = setInterval(() => { if (Date.now() - demand['501'] > IDLE_STOP) ws.close(); else if (Date.now() - heard > 45000) { solanaWsFailed(); ws.close(); } }, 10000);
 ws.onopen = () => ws.send(JSON.stringify({jsonrpc: '2.0', id: 1, method: 'logsSubscribe', params: [{mentions: [PUMP]}, {commitment: 'processed'}]}));
 ws.onmessage = message => {
  heard = Date.now(); gotAny = true;
  let logs, slot, sig, n = 0;
  try { const result = JSON.parse(message.data).params?.result; logs = result?.value?.logs; slot = result?.context?.slot; sig = result?.value?.signature; } catch { return; }
  if (!logs) return;
  for (const line of logs) if (line.startsWith('Program data: ')) { try { pumpEvent(Buffer.from(line.slice(14), 'base64'), slot, sig, n++); } catch { /* malformed event */ } }
 };
 ws.onclose = ws.onerror = () => {
  clearInterval(idle);
  if (pump !== ws) return;
  if (!gotAny) solanaWsFailed();
  pump = null;
  // Reconnect only while the column is still viewed.
  if (Date.now() - demand['501'] < IDLE_STOP) setTimeout(startPump, 1000);
 };
}
let solUsd = null;
const refreshSol = () => nativeUsd('501').then(p => { solUsd = p; }).catch(() => {});
refreshSol(); setInterval(refreshSol, 30000).unref?.();
// Bonding-curve market cap: price = virtual quote / virtual tokens, supply 1B tokens. The quote is SOL for classic
// curves but can be another SPL token (pump-quote.mjs reads it from the curve account): unknown quote = no number.
const pumpCap = (vSol, vToken, supply, mint) => { const q = pumpQuote(mint); return q && vToken > 0n ? Number(vSol) / 10 ** q.decimals / (Number(vToken) / 1e6) * (Number(supply) / 1e6) * q.usd : undefined; };
// Last reserves per mint, so a card gets its market cap the moment its curve's quote price becomes known.
const lastReserves = new Map();
setPumpQuoteListener(() => {
 let changed = false;
 for (const [mint, [vSol, vToken]] of lastReserves) {
  const item = live['501'].get(mint);
  if (!item || Number(item.market?.marketCapUsd) > 0) continue;
  const mc = pumpCap(vSol, vToken, BigInt(item.supply), mint);
  if (mc !== undefined) { item.market.marketCapUsd = String(mc); changed = true; }
 }
 if (changed) onChange('501');
});
const pumpUsd = (raw, mint) => { const q = pumpQuote(mint); return q ? Number(raw) / 10 ** q.decimals * q.usd : null; };
// Pump curve: ~793.1M tokens are sold on the curve; progress = sold share.
const CURVE_TOKENS = 793100000000000n, INITIAL_REAL = 793100000000000n;
function pumpEvent(buf, slot, sig, index = 0) {
 const kind = buf.subarray(0, 8).toString('hex');
 if (kind === CREATE) {
  let o = 8;
  const str = () => { const n = buf.readUInt32LE(o); o += 4; const s = buf.subarray(o, o + n).toString('utf8'); o += n; return s; };
  const name = str(), symbol = str(), uri = str();
  const key = () => { const k = base58(buf.subarray(o, o + 32)); o += 32; return k; };
  const mint = key(); key(); const user = key(), creator = key();
  const time = Number(buf.readBigInt64LE(o)) * 1000; o += 8;
  const vToken = buf.readBigUInt64LE(o), vSol = buf.readBigUInt64LE(o + 8), supply = buf.readBigUInt64LE(o + 24);
  const item = {chainIndex: '501', tokenAddress: mint, tokenContractAddress: mint, name: name || symbol, symbol, logoUrl: '', createdTimestamp: String(time || Date.now()),
   quoteTokenAddress: 'So11111111111111111111111111111111111111112', protocolId: 'stream:pumpfun', protocolName: 'Pump.fun', venue: 'Bonding curve', protocolLogo: null, creatorAddress: creator || user,
   bondingPercent: '0', market: {marketCapUsd: str2(pumpCap(vSol, vToken, supply, mint)), buyTxCount1h: '0', sellTxCount1h: '0', txCount1h: '0', volumeUsd1h: '0'},
   tags: {}, social: {}, source: 'pumpfun', supply: String(supply)};
  // Holders/dev/snipers/bundlers from every trade since launch (snipers = first buy within 3 slots, ~1.2s).
  attachBook(item, new HolderBook({supply: Number(supply) / 1e6, creator: creator || user, launchMark: slot, sniperWindow: 3}));
  remember('501', item);
  lastReserves.set(mint, [vSol, vToken]); if (lastReserves.size > 3000) lastReserves.delete(lastReserves.keys().next().value);
  pumpMetadata(item, uri);
  return;
 }
 if (kind === COMPLETE) { graduate('501', base58(buf.subarray(40, 72)), Number(buf.readBigInt64LE(104)) * 1000); return; }
 if (kind === TRADE) {
  const mint = base58(buf.subarray(8, 40)), item = live['501'].get(mint);
  const sol = buf.readBigUInt64LE(40), buy = buf[56] === 1, vSol = buf.readBigUInt64LE(97), vToken = buf.readBigUInt64LE(105);
  const real = buf.length >= 129 ? buf.readBigUInt64LE(121) : null;
  const bonding = real !== null && real <= INITIAL_REAL ? Number(CURVE_TOKENS - real) / Number(CURVE_TOKENS) * 100 : undefined;
  if (!graduated['501'].has(mint)) noteCurve('501', mint, pumpCap(vSol, vToken, BigInt(item?.supply || '1000000000000000'), mint), bonding);
  // A buy that empties the curve's real token reserve completes it: that is the graduation moment. pump.fun's own
  // CompleteEvent rarely reaches us through the public WebSocket (0 seen in 90s while BasedBot listed several), the
  // trade that completes the curve always does.
  if (buy && real === 0n && !graduated['501'].has(mint)) { graduate('501', mint, Number(buf.readBigInt64LE(89)) * 1000 || Date.now()); return; }
  if (!item) return;
  lastReserves.set(mint, [vSol, vToken]);
  const m = item.market, usd = pumpUsd(sol, mint);
  m.marketCapUsd = str2(pumpCap(vSol, vToken, BigInt(item.supply), mint)) ?? m.marketCapUsd;
  m[buy ? 'buyTxCount1h' : 'sellTxCount1h'] = String(Number(m[buy ? 'buyTxCount1h' : 'sellTxCount1h']) + 1);
  m.txCount1h = String(Number(m.txCount1h) + 1);
  if (usd !== null) m.volumeUsd1h = String(Number(m.volumeUsd1h) + usd);
  if (real !== null && real <= INITIAL_REAL) item.bondingPercent = String(Number(CURVE_TOKENS - real) / Number(CURVE_TOKENS) * 100);
  const tokens = Number(buf.readBigUInt64LE(48)) / 1e6, wallet = base58(buf.subarray(57, 89));
  if (item.book) { item.book.apply(wallet, buy ? tokens : -tokens, slot); item.tags = {...item.tags, ...item.book.stats()}; }
  // Token page trade list: the last 200 trades seen on-chain (kept off the feed JSON).
  if (!item.trades) Object.defineProperty(item, 'trades', {value: [], enumerable: false, writable: true});
  item.trades.push({id: (sig || slot) + ':' + index, buy, tokens, usd, price: usd !== null && tokens > 0 ? usd / tokens : null, time: Number(buf.readBigInt64LE(89)) * 1000 || Date.now(), wallet, tx: sig});
  if (item.trades.length > 200) item.trades.splice(0, item.trades.length - 200);
  onChange('501');
 }
}
const str2 = v => v === undefined || !Number.isFinite(v) ? undefined : String(v);
// IPFS content is raced across gateways (the first answer wins) so the card image lands in ~1s, not 5-8s.
async function pumpMetadata(item, uri) {
 if (!/^(https?|ipfs):\/\//.test(uri)) return;
 try {
  const meta = await fetchTokenMeta(uri);
  if (!meta) return;
  if (meta.image) item.logoUrl = meta.image;
  item.social = {...item.social, ...Object.fromEntries(Object.entries({x:meta.x, website:meta.website, telegram:meta.telegram}).filter(([,value])=>value))};
  onChange('501');
 } catch { /* image stays empty; other feeds fill it on merge */ }
}

// ---- BSC: four.meme -----------------------------------------------------------------------------
const FOUR = '0x5c952063c7fc8610ffdb798152d69f0b9550762b';
const T_CREATE = '0x396d5e902b675b032348d3d2e9517ee8f0c4a926603fbc075d3d282ff00cad20';
const T_BUY = '0x7db52723a3b2cdd6164364b3b766e65e540d7be48ffa89582956d8eaebe62942', T_SELL = '0x0a5575b3648bae2210cee56bf33254cc1ddfbc7bf637c0af2ac18b14fb1bae19';
const bscRpc = () => process.env.BSC_LOGS_RPC || 'https://bsc-rpc.publicnode.com';
const call = async (method, params) => {
 const r = await fetch(bscRpc(), {method: 'POST', signal: AbortSignal.timeout(6000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})});
 const body = await r.json(); if (body.error) throw Error(body.error.message); return body.result;
};
let four = null;
// four.meme has no graduation event: a curve completes with the TokenPurchase that leaves 0 offers. On start the
// last 6h of purchases are read (10k-block pieces) so Graduated shows recent four.meme migrations, not only those
// seen live since the server started.
let fourBackfilled = false;
async function backfillFourGraduations() {
 if (fourBackfilled) return;
 fourBackfilled = true;
 try {
  const head = Number(BigInt(await call('eth_blockNumber', [])));
  for (let to = head; to > head - 48000; to -= 10000) {
   const from = to - 9999;
   const logs = await call('eth_getLogs', [{address: FOUR, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), topics: [[T_BUY]]}]).catch(() => []);
   for (const log of logs) {
    try {
     const v = decodeAbiParameters(Array(8).fill(0).map((_, i) => ({type: i < 2 ? 'address' : 'uint256'})), log.data);
     if (v[6] === 0n) graduate('56', v[0].toLowerCase(), Date.now() - Math.max(0, head - Number(BigInt(log.blockNumber))) * 450);
    } catch { /* other layout */ }
   }
  }
 } catch { fourBackfilled = false; }
}
function startFour() {
 if (four) return;
 four = {next: null, busy: false};
 backfillFourGraduations();
 const state = four;
 const timer = setInterval(async () => {
  if (Date.now() - demand['56'] > IDLE_STOP) { clearInterval(timer); four = null; return; }
  if (state.busy) return;
  state.busy = true;
  try {
   const head = Number(BigInt(await call('eth_blockNumber', [])));
   // First run backfills ~2 minutes so the column isn't empty.
   const from = state.next ?? head - 250;
   if (from > head) return;
   const to = Math.min(head, from + 400);
   const logs = await call('eth_getLogs', [{address: FOUR, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), topics: [[T_CREATE, T_BUY, T_SELL]]}]);
   for (const log of logs) { try { fourEvent(log, head); } catch { /* skip */ } }
   state.next = to + 1;
  } catch { /* retry next tick */ } finally { state.busy = false; }
 }, 800);
 timer.unref?.();
}
let bnbUsd = null;
const refreshBnb = () => nativeUsd('56').then(p => { bnbUsd = p; }).catch(() => {});
refreshBnb(); setInterval(refreshBnb, 30000).unref?.();
const STABLE_QUOTES = new Set(['USDT', 'USD1', 'USDC']);
const QUOTE_BY_ADDRESS = {'0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': 'BNB', '0x55d398326f99059ff775485246999027b3197955': 'USDT', '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d': 'USD1', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 'USDC'};
const quoteUsd = item => { const symbol = item.quoteSymbol ?? QUOTE_BY_ADDRESS[String(item.quoteTokenAddress || '').toLowerCase()]; return symbol === 'BNB' ? bnbUsd : STABLE_QUOTES.has(symbol) ? 1 : null; };
function fourEvent(log, head) {
 const topic = log.topics[0];
 if (topic === T_CREATE) {
  const [creator, token, , name, symbol, total] = decodeAbiParameters([{type: 'address'}, {type: 'address'}, {type: 'uint256'}, {type: 'string'}, {type: 'string'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}], log.data);
  const address = token.toLowerCase();
  if (live['56'].has(address)) return;
  // Block time isn't in the log; backfilled blocks are dated from the block number difference (~0.45s/block).
  const item = {chainIndex: '56', tokenAddress: address, tokenContractAddress: address, name: name || symbol, symbol, logoUrl: '', createdTimestamp: String(Date.now() - Math.max(0, head - Number(BigInt(log.blockNumber))) * 450),
   protocolId: 'stream:fourmeme', protocolName: 'Four.meme', venue: 'Bonding curve', protocolLogo: null, creatorAddress: creator.toLowerCase(), bondingPercent: '0',
   market: {buyTxCount1h: '0', sellTxCount1h: '0', txCount1h: '0'}, tags: {}, social: {}, source: 'fourmeme', supply: String(total), block: Number(BigInt(log.blockNumber))};
  attachBook(item, new HolderBook({supply: Number(BigInt(total)) / 1e18, creator: creator.toLowerCase(), launchMark: Number(BigInt(log.blockNumber)), sniperWindow: 5, exclude: [FOUR, address]}));
  remember('56', item);
  fourDetail(item);
  return;
 }
 const [token, account, price, amount, cost] = decodeAbiParameters([{type: 'address'}, {type: 'address'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}], log.data);
 const address = token.toLowerCase(), item = live['56'].get(address);
 const offers = decodeAbiParameters(Array(8).fill(0).map((_, i) => ({type: i < 2 ? 'address' : 'uint256'})), log.data)[6];
 // Curve sells 800M tokens: progress = 1 - remaining / 800M (matches four.meme's own progress); sold out = graduated.
 const bonding = Math.min(100, Math.max(0, (1 - Number(offers) / 8e26) * 100));
 const known = item || meta['56'].get(address), q0 = known ? quoteUsd(known) : null;
 if (offers === 0n) graduate('56', address, Date.now() - Math.max(0, head - Number(BigInt(log.blockNumber))) * 450);
 else noteCurve('56', address, q0 ? Number(price) / 1e18 * 1e9 * q0 : undefined, bonding);
 if (!item) return;
 item.bondingPercent = String(bonding);
 const m = item.market, buy = topic === T_BUY, q = quoteUsd(item);
 if (item.book) { const tokens = Number(amount) / 1e18; item.book.apply(account.toLowerCase(), buy ? tokens : -tokens, Number(BigInt(log.blockNumber))); item.tags = {...item.tags, ...item.book.stats()}; }
 item.price = Number(price) / 1e18;
 if (q) m.marketCapUsd = String(item.price * Number(BigInt(item.supply)) / 1e18 * q);
 m[buy ? 'buyTxCount1h' : 'sellTxCount1h'] = String(Number(m[buy ? 'buyTxCount1h' : 'sellTxCount1h']) + 1);
 m.txCount1h = String(Number(m.txCount1h) + 1);
 if (q) m.volumeUsd1h = String(Number(m.volumeUsd1h || 0) + Number(cost) / 1e18 * q);
 onChange('56');
}
async function fourDetail(item) {
 for (let attempt = 0; attempt < 3; attempt++) {
  try {
   const r = await fourFetch('https://four.meme/meme-api/v1/private/token/get/v2?address=' + item.tokenAddress, {headers: {accept: 'application/json'}});
   if (!r || r.status === 429) return; // banned for a while: retrying only extends it (evm-holders.mjs sweeps the lists later)
   const body = await r.json();
   const d = body.data;
   if (body.code === 0 && d) {
    item.logoUrl = d.image || item.logoUrl; item.quoteSymbol = d.symbol; item.name ||= d.name; item.symbol ||= d.shortName;
    item.social = {x: d.twitterUrl || undefined, website: d.webUrl || undefined, telegram: d.telegramUrl || undefined};
    if (d.launchTime || d.createDate) item.createdTimestamp = String(Number(d.launchTime || d.createDate));
    const q = quoteUsd(item);
    if (q && item.price) item.market.marketCapUsd = String(item.price * Number(BigInt(item.supply)) / 1e18 * q);
    onChange('56');
    return;
   }
  } catch { /* retry */ }
  await new Promise(r => setTimeout(r, 1500));
 }
}

// ---- Solana: other launchpads (Meteora DBC: Believe/Bags/Jupiter Studio..., Raydium LaunchLab: Bonk...) --------
// Their events are emitted via self-CPI (not in logs), so a create is detected from the instruction name in the
// logs and the transaction is then read once: name/symbol/uri come from the create instruction's arguments.
const LAUNCHPADS = [
 {program: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN', name: 'Meteora DBC', create: /^InitializeVirtualPoolWith(SplToken|Token2022)$/, skip: 0, mintIndex: 3},
 {program: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', name: 'LaunchLab', create: /^Initialize(V2|WithToken2022)?$/, skip: 1, mintIndex: 6},
];
const QUOTE_MINTS = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
function unbase58(text) {
 let n = 0n;
 for (const c of text) n = n * 58n + BigInt(B58.indexOf(c));
 let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex;
 const zeros = text.match(/^1*/)[0].length;
 return Buffer.concat([Buffer.alloc(zeros), n ? Buffer.from(hex, 'hex') : Buffer.alloc(0)]);
}
const pads = new Map();
function startLaunchpads() {
 for (const pad of LAUNCHPADS) {
  if (pads.has(pad.program)) continue;
  const ws = new WebSocket(solanaWsUrl());
  let opened = false;
  pads.set(pad.program, ws);
  const idle = setInterval(() => { if (Date.now() - demand['501'] > IDLE_STOP) ws.close(); }, 10000);
  ws.onopen = () => { opened = true; ws.send(JSON.stringify({jsonrpc: '2.0', id: 1, method: 'logsSubscribe', params: [{mentions: [pad.program]}, {commitment: 'processed'}]})); };
  ws.onmessage = message => {
   let value;
   try { value = JSON.parse(message.data).params?.result?.value; } catch { return; }
   if (!value?.logs || value.err) return;
   const stack = [];
   for (const line of value.logs) {
    let m;
    if ((m = line.match(/^Program (\w+) invoke/))) stack.push(m[1]);
    else if (/^Program \w+ (success|failed)/.test(line)) stack.pop();
    else if ((m = line.match(/^Program log: Instruction: (\w+)/)) && stack.at(-1) === pad.program && pad.create.test(m[1])) { readLaunch(pad, value.signature); break; }
   }
  };
  ws.onclose = ws.onerror = () => {
   clearInterval(idle);
   if (pads.get(pad.program) !== ws) return;
   if (!opened) solanaWsFailed();
   pads.delete(pad.program);
   if (Date.now() - demand['501'] < IDLE_STOP) setTimeout(startLaunchpads, 1000);
  };
 }
}
const seenLaunch = new Set();
async function readLaunch(pad, signature) {
 if (seenLaunch.has(signature)) return;
 seenLaunch.add(signature);
 if (seenLaunch.size > 5000) seenLaunch.delete(seenLaunch.values().next().value);
 for (let attempt = 0; attempt < 12; attempt++) {
  try {
   const r = await fetch(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {method: 'POST', signal: AbortSignal.timeout(8000), headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [signature, {encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0}]})});
   const tx = (await r.json()).result;
   if (tx) { if (!tx.meta?.err) launchFromTx(pad, tx); return; }
  } catch { /* retry */ }
  await new Promise(res => setTimeout(res, 500));
 }
}
function launchFromTx(pad, tx) {
 const keys = [...tx.transaction.message.accountKeys, ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])];
 const instructions = [...tx.transaction.message.instructions, ...(tx.meta.innerInstructions || []).flatMap(i => i.instructions)];
 const mints = new Set((tx.meta.postTokenBalances || []).map(b => b.mint).filter(m => !QUOTE_MINTS.has(m)));
 for (const ix of instructions) {
  if (keys[ix.programIdIndex] !== pad.program) continue;
  const data = unbase58(ix.data);
  let o = 8 + pad.skip, name, symbol, uri;
  try {
   const str = () => { const n = data.readUInt32LE(o); if (n > 300) throw Error('bad'); o += 4; const v = data.subarray(o, o + n).toString('utf8'); o += n; return v; };
   name = str(); symbol = str(); uri = str();
  } catch { continue; }
  if (!symbol) continue;
  const byIndex = keys[ix.accounts?.[pad.mintIndex]];
  const mint = mints.has(byIndex) ? byIndex : [...mints][0];
  if (!mint || live['501'].has(mint)) return;
  const item = {chainIndex: '501', tokenAddress: mint, tokenContractAddress: mint, name: name || symbol, symbol, logoUrl: '', createdTimestamp: String((tx.blockTime || Date.now() / 1000) * 1000),
   quoteTokenAddress: 'So11111111111111111111111111111111111111112', protocolId: 'stream:' + pad.name.toLowerCase().replace(/\s+/g, '-'), protocolName: pad.name, protocolLogo: null,
   creatorAddress: keys[0], bondingPercent: '0', market: {}, tags: {}, social: {}, source: 'onchain'};
  remember('501', item);
  pumpMetadata(item, uri);
  return;
 }
}

/** Token page data for a pump.fun token the stream tracks: recent trades / holders in the page's row shapes, or null. */
export function solanaTerminal(address, kind) {
 const item = live['501']?.get(address);
 if (!item) return null;
 if (kind === 'trades') {
  if (!item.trades?.length) return null;
  return [...item.trades].reverse().slice(0, 100).map(t => ({id: t.id, type: t.buy ? 'buy' : 'sell', price: t.price != null ? String(t.price) : '', volume: t.usd != null ? String(t.usd) : '', time: String(t.time),
   userAddress: t.wallet, txHashUrl: t.tx || '', changedTokenInfo: [{amount: String(t.tokens), tokenContractAddress: address}]}));
 }
 if (kind === 'holders') {
  const book = item.book;
  if (!book?.balances?.size || !(book.supply > 0)) return null;
  return [...book.balances].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 50).map(([wallet, amount]) => ({holderWalletAddress: wallet, holdAmount: String(amount), holdPercent: String(amount / book.supply * 100), totalPnlUsd: ''}));
 }
 return null;
}
