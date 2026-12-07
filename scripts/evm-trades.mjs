// Latest trades of an EVM token read straight from the chain (BSC / Base / Ethereum / Robinhood), like the Solana
// trades: the token's main pool (DexScreener pair) -> its recent Swap logs over public RPC -> trade rows.
// Free, no key, and outside the GeckoTerminal lane (30/min per IP), which made a first visit wait 10-60 s.
// Pools: Uniswap/PancakeSwap V2 forks, Aerodrome/Velodrome V2, Uniswap V3 forks (incl. PancakeSwap V3, Aerodrome
// Slipstream, Ramses) and Uniswap V4 (pool id -> PoolManager logs). Anything else returns null (GeckoTerminal fallback).
import {EVM_CHAINS} from '../shared/chains.mjs';
import {bestPair} from './terminal-free.mjs';

const V2_SWAP = '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822';
const AERO_V2_SWAP = '0xb3e2773606abfd36b5bd91394b3a54d1398336c65005baf7bf7a05efeffaf75b'; // Swap(sender, to, a0In, a1In, a0Out, a1Out)
const V3_SWAP = '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67';
const PCS_V3_SWAP = '0x19b47279256b2a23a1665c810c8d55a1758940ee09377d4f8d26497a3577dc83';
const V4_SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f'; // Swap(bytes32 id, sender, int128 a0, int128 a1, ...)
const POOL_TOPICS = [V2_SWAP, AERO_V2_SWAP, V3_SWAP, PCS_V3_SWAP];
const V4_POOL_MANAGER = {'4663': '0x8366a39cc670b4001a1121b8f6a443a643e40951', '99901': '0xe2e105d3f7209a9da11f83ccf3e7398a753823f1', '1': '0x000000000004444c5dc75cb358380d2e3de08a90', '8453': '0x498581ff718922c3f8e6a244956af099b2652b2b', '56': '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df'};
// Log-friendly endpoints (some defaults cap or refuse eth_getLogs) and how far back to look. Robinhood makes blocks
// very fast (400k blocks ~ 12 h) and its RPC answers wide ranges in ~0.5 s.
const LOGS = {
 '56': {url: 'https://bsc-rpc.publicnode.com', near: 2_000, far: 20_000},
 '8453': {url: 'https://base-rpc.publicnode.com', near: 2_000, far: 5_000},
 '1': {url: null, near: 1_000, far: 5_000},
 '4663': {url: null, near: 29_000, far: 400_000},
 '99901': {url: null, near: 10_000, far: 100_000}, // Elysium ~0.42s blocks, Kinetiq RPC answers 100k-block ranges
};
const WANT = 60;
const MAX_SPAN = {'4663': 29_000};

const rpcUrl = chain => LOGS[chain]?.url || EVM_CHAINS[chain].rpc(process.env);
// Public endpoints cap JSON-RPC batches (~10-20 calls), so big batches go out as parallel chunks of 10.
async function rpcBatch(chain, calls, url) {
 if (calls.length > 10) { const parts = []; for (let i = 0; i < calls.length; i += 10) parts.push(rpcChunk(chain, calls.slice(i, i + 10), url).catch(() => new Array(Math.min(10, calls.length - i)).fill(null))); return (await Promise.all(parts)).flat(); }
 return rpcChunk(chain, calls, url);
}
async function rpcChunk(chain, calls, url, attempt = 0) {
 if (!calls.length) return [];
 const r = await fetch(url || rpcUrl(chain), {method: 'POST', signal: AbortSignal.timeout(12000), headers: {'content-type': 'application/json'},
  body: JSON.stringify(calls.map(([method, params], id) => ({jsonrpc: '2.0', id, method, params})))});
 // Public RPCs answer bursts with 429 (HTTP or JSON error): wait briefly and try again, twice at most.
 const body = r.ok ? await r.json().catch(() => null) : null;
 const throttled = r.status === 429 || (Array.isArray(body) ? body : [body]).some(x => x?.error?.code === 429 || /too many|rate limit/i.test(x?.error?.message || ''));
 if (throttled && attempt < 2) { await new Promise(res => setTimeout(res, 500 * (attempt + 1))); return rpcChunk(chain, calls, url, attempt + 1); }
 if (!body) throw Error('RPC ' + r.status);
 const list = Array.isArray(body) ? body : [body];
 const out = new Array(calls.length).fill(null);
 for (const item of list) if (item && typeof item.id === 'number' && !item.error) out[item.id] = item.result;
 return out;
}
const rpc = async (chain, method, params, url) => { const [res] = await rpcBatch(chain, [[method, params]], url); if (res == null) throw Error(method + ' failed'); return res; };
const hex = n => '0x' + n.toString(16);
const word = (data, i) => BigInt('0x' + (data.slice(2 + i * 64, 2 + (i + 1) * 64) || '0'));
const signed = (data, i) => BigInt.asIntN(256, word(data, i));
const units = (raw, decimals) => { const neg = raw < 0n, v = neg ? -raw : raw, s = v.toString().padStart(decimals + 1, '0'); const n = Number(s.slice(0, s.length - decimals) + '.' + s.slice(s.length - decimals)); return neg ? -n : n; };
const decimalsOf = v => v && v !== '0x' ? Number(BigInt(v)) : 18;

const SECOND_RPC = {'99901': 'https://elysium-rpc.publicnode.com'};
const poolInfo = new Map(); // chain:pool -> {tokenIs0, tokenDecimals, quoteDecimals}
async function pool(chain, address, token, quote) {
 const key = chain + ':' + address;
 if (poolInfo.has(key)) return poolInfo.get(key);
 const [token0, dt, dq] = await rpcBatch(chain, [['eth_call', [{to: address, data: '0x0dfe1681'}, 'latest']], ['eth_call', [{to: token, data: '0x313ce567'}, 'latest']], ['eth_call', [{to: quote, data: '0x313ce567'}, 'latest']]]);
 if (!token0 || token0.length < 42) return null;
 const t0 = '0x' + token0.slice(-40).toLowerCase();
 const tokenIs0 = t0 === token.toLowerCase();
 if (!tokenIs0 && t0 !== quote.toLowerCase()) return null;
 const info = {tokenIs0, tokenDecimals: decimalsOf(dt), quoteDecimals: decimalsOf(dq)};
 poolInfo.set(key, info);
 if (poolInfo.size > 3000) poolInfo.delete(poolInfo.keys().next().value);
 return info;
}

const cache = new Map();
/** Trade rows in the terminal shape (newest first), or null when the pool type is not readable from logs. */
export function evmChainTrades(chain, address, knownPool) {
 if (!EVM_CHAINS[chain]) return Promise.resolve(null);
 const key = chain + ':' + address.toLowerCase(), hit = cache.get(key);
 if (hit && Date.now() - hit.at < 4000) return Promise.resolve(hit.rows);
 if (hit?.pending) return hit.rows ? Promise.resolve(hit.rows) : hit.pending;
 const pending = read(chain, address, knownPool).then(rows => { cache.set(key, {at: Date.now(), rows}); return rows; })
  .catch(() => { cache.set(key, {at: hit?.at ?? 0, rows: hit?.rows ?? null}); return hit?.rows ?? null; });
 cache.set(key, {...hit, pending});
 if (cache.size > 2000) cache.delete(cache.keys().next().value);
 return hit?.rows ? Promise.resolve(hit.rows) : pending;
}

async function read(chain, address, knownPool) {
 const pair = knownPool ? null : await bestPair(chain, address);
 const id = String(knownPool?.id || pair?.pairAddress || '').toLowerCase();
 const quoteAddress = knownPool?.quote || pair?.quoteToken?.address;
 if (!quoteAddress) return null;
 const v4 = /^0x[0-9a-f]{64}$/.test(id);
 if (!v4 && !/^0x[0-9a-f]{40}$/.test(id)) return null; // curves and other ids
 const manager = knownPool?.manager || V4_POOL_MANAGER[chain];
 if (v4 && !manager) return null;
 const readPoolInfo = async () => {
  if (!v4) return pool(chain, id, address, quoteAddress);
  if (knownPool && typeof knownPool.tokenIs0 === 'boolean' && knownPool.tokenDecimals != null && knownPool.quoteDecimals != null) {
   return {tokenIs0: knownPool.tokenIs0, tokenDecimals: knownPool.tokenDecimals, quoteDecimals: knownPool.quoteDecimals};
  }
  const [dt, dq] = await rpcBatch(chain, [['eth_call', [{to: address, data: '0x313ce567'}, 'latest']], ['eth_call', [{to: quoteAddress, data: '0x313ce567'}, 'latest']]]);
  return {tokenIs0: null, tokenDecimals: decimalsOf(dt), quoteDecimals: decimalsOf(dq)};
 };
 const poolInfoPromise = readPoolInfo().catch(() => null);
 const quoteUsd = knownPool?.quoteUsd || (Number(pair?.priceUsd) > 0 && Number(pair?.priceNative) > 0 ? Number(pair.priceUsd) / Number(pair.priceNative) : null);
 const head = Number(await rpc(chain, 'eth_blockNumber', []));
 const range = LOGS[chain] || {near: 1_000, far: 5_000};
 // Recent range and a wider one at once: busy tokens fill WANT in the recent range, quiet ones need the wider one.
 // A refused read is retried once on the chain's default RPC.
 const filter = from => ({address: v4 ? manager : id, topics: v4 ? [V4_SWAP, id] : [POOL_TOPICS], fromBlock: hex(from), toBlock: hex(head)});
 const getRange = f => rpc(chain, 'eth_getLogs', [f]).catch(() => rpc(chain, 'eth_getLogs', [f], EVM_CHAINS[chain].rpc(process.env)));
 const getLogs = from => (head - from > (MAX_SPAN[chain] || Infinity) ? chunked(from) : getRange(filter(from))).catch(() => null);
 // Some RPCs refuse long ranges: read newest first in allowed pieces and stop once there are enough trades.
 const chunked = async from => {
  const span = MAX_SPAN[chain], found = [];
  for (let to = head; to >= from && found.length < WANT; to -= span * 4) {
   const parts = [0, 1, 2, 3].map(i => to - i * span).filter(end => end >= from)
    .map(end => getRange({...filter(from), fromBlock: hex(Math.max(from, end - span + 1)), toBlock: hex(end)}));
   found.unshift(...(await Promise.all(parts)).reverse().flat());
  }
  return found;
 };
 const created = Number(knownPool?.createdBlock);
 const coversLaunch = Number.isSafeInteger(created) && created > 0 && created <= head && head - created <= range.near;
 let logs;
 if (coversLaunch) {
  logs = await getLogs(created);
  // An empty successful scan from launch is different from missing or throttled data.
  if (logs?.length === 0) return [];
 } else {
  const near = getLogs(Math.max(0, head - range.near));
  const far = range.far > range.near ? getLogs(Math.max(0, head - range.far)) : near;
  logs = await near;
  if ((logs?.length || 0) < WANT) { const wide = await far; if ((wide?.length || 0) > (logs?.length || 0)) logs = wide; }
 }
 if (!logs?.length) return null;
 logs = logs.slice(-WANT).reverse();
 const info = await poolInfoPromise;
 if (!info) return null;
 const deltas = log => { // pool-side deltas: positive = into the pool
  const t = log.topics[0];
  if (t === V2_SWAP || t === AERO_V2_SWAP) return [word(log.data, 0) - word(log.data, 2), word(log.data, 1) - word(log.data, 3)];
  if (t === V4_SWAP) return [-signed(log.data, 0), -signed(log.data, 1)]; // V4 reports the swapper's side
  return [signed(log.data, 0), signed(log.data, 1)];
 };
 if (info.tokenIs0 === null) {
  // V4 currencies are ordered by address (native ETH/BNB = 0x0 comes first), and DexScreener names the wrapped token,
  // so pick the order whose implied price matches DexScreener's price in quote units.
  const ref = Number(pair?.priceNative), sample = logs.map(deltas).find(([a, b]) => a !== 0n && b !== 0n);
  if (!sample || !(ref > 0)) return null;
  const priceIf = is0 => Math.abs(units(is0 ? sample[1] : sample[0], info.quoteDecimals) / units(is0 ? sample[0] : sample[1], info.tokenDecimals));
  info.tokenIs0 = Math.abs(Math.log(priceIf(true) / ref)) <= Math.abs(Math.log(priceIf(false) / ref));
 }
 const hashes = [...new Set(logs.map(l => l.transactionHash))];
 // Block times: full blocks are heavy (BSC: thousands of tx hashes each), so read only the newest and the oldest block
 // of the window and interpolate between them; these chains produce blocks at a fixed interval.
 const nums = logs.map(l => Number(BigInt(l.blockNumber))), hi = Math.max(...nums), lo = Math.min(...nums);
 const [refs, txRows] = await Promise.all([
  rpcBatch(chain, [...new Set([hi, lo])].map(n => ['eth_getBlockByNumber', [hex(n), false]])).catch(() => []),
  rpcBatch(chain, hashes.map(h => ['eth_getTransactionByHash', [h]])).catch(() => []),
 ]);
 // A throttled batch answers empty: ask for the newest block alone before giving up. Rows without a time are never
 // returned (the page showed them as 7:00:00 AM).
 for (let attempt = 0; !refs[0]?.timestamp && attempt < 3; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
  refs[0] = await rpc(chain, 'eth_getBlockByNumber', [hex(hi), false]).catch(() => null);
 }
 if (!refs[0]?.timestamp) return null;
 const hiTs = Number(BigInt(refs[0].timestamp)), loTs = refs[1]?.timestamp ? Number(BigInt(refs[1].timestamp)) : hiTs;
 const perBlock = hi > lo && hiTs > loTs ? (hiTs - loTs) / (hi - lo) : 0;
 const timeOf = new Map(logs.map(l => { const n = Number(BigInt(l.blockNumber)); return [l.blockNumber, hiTs ? Math.round((hiTs - (hi - n) * perBlock) * 1000) : 0]; }));
 const fromOf = new Map(hashes.map((h, i) => [h, txRows[i]?.from || '']));
 // Senders a throttled batch left empty: ask once more in small steps, on a second public RPC where there is one.
 const missing = hashes.filter(h => !fromOf.get(h));
 for (let i = 0; i < missing.length; i += 10) {
  const part = missing.slice(i, i + 10);
  const again = await rpcBatch(chain, part.map(h => ['eth_getTransactionByHash', [h]]), SECOND_RPC[chain]).catch(() => []);
  part.forEach((h, n) => fromOf.set(h, again[n]?.from || ''));
 }
 const rows = [];
 for (const log of logs) {
  const [a0, a1] = deltas(log);
  const tokenRaw = info.tokenIs0 ? a0 : a1, quoteRaw = info.tokenIs0 ? a1 : a0;
  if (tokenRaw === 0n || quoteRaw === 0n) continue;
  const buy = tokenRaw < 0n; // token left the pool
  const amount = Math.abs(units(tokenRaw, info.tokenDecimals)), quoteAmount = Math.abs(units(quoteRaw, info.quoteDecimals));
  const volume = quoteUsd ? quoteAmount * quoteUsd : null;
  rows.push({id: log.transactionHash + ':' + Number(BigInt(log.logIndex)), type: buy ? 'buy' : 'sell',
   price: volume != null && amount > 0 ? String(volume / amount) : '', volume: volume != null ? String(volume) : '', time: String(timeOf.get(log.blockNumber) || ''),
   userAddress: fromOf.get(log.transactionHash) || '', txHashUrl: log.transactionHash, changedTokenInfo: [{amount: String(amount), tokenContractAddress: address}]});
 }
 return rows.length ? rows : null;
}
