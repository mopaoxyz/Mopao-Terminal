// Native EVM trade routes for launchpad tokens that aggregators (OKX / 0x / KyberSwap) don't reach:
//  - four.meme bonding curves (BSC): TokenManager2 for BNB-quoted tokens, TokenManagerHelper3 for USDT/USD1-quoted ones.
//  - Flap Portal curves (BSC).
//  - Pons V2 curves (Robinhood).
//  - Any Uniswap V4 pool against the native coin / wrapped native (Bankr/Doppler, Clanker, Zora, Pons graduates,
//    Long.xyz, Klik, ...) through the official Universal Router, on BSC, Base, Ethereum and Robinhood.
// The Mopao fee (MOPAO_TRADE_FEE_BPS) is taken inside the same transaction whenever the venue allows it
// (four.meme sells: feeRate/feeRecipient; Universal Router: TRANSFER / PAY_PORTION). Otherwise the quote carries a
// separate `feeTransfer` that the client sends only after the trade confirms. Every quote is checked with
// eth_simulateV1 (approvals + trade + fee) before it is returned, and the simulated output sets the slippage floor.
import {encodeFunctionData, decodeFunctionResult, encodeAbiParameters, parseAbi, keccak256, toHex} from 'viem';
import {EVM_CHAINS, EVM_NATIVE} from '../shared/chains.mjs';

const ZERO = '0x0000000000000000000000000000000000000000';
const MAX = 2n ** 256n - 1n;
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const POOL_MANAGER = {'56': '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df', '8453': '0x498581ff718922c3f8e6a244956af099b2652b2b', '1': '0x000000000004444c5dc75cb358380d2e3de08a90', '4663': '0x8366a39cc670b4001a1121b8f6a443a643e40951', '99901': '0xe2e105d3f7209a9da11f83ccf3e7398a753823f1'};
// UniversalRouter deployments (names verified on Sourcify 2026-11-13). Elysium: Uniswap/contracts deployments/99901.md (UR v2.2, the
// one Ascend and Evermor docs name; read 2026-11-25).
const UNIVERSAL_ROUTER = {'56': '0x1906c1d672b88cd1b9ac7593301ca990f94eae07', '8453': '0x6ff5693b99212da76ad316178a184ab56d299b43', '1': '0x66a9893cc07d91d95644aedd05d03f95e1dba8af', '4663': '0x8876789976decbfcbbbe364623c63652db8c0904', '99901': '0x1b341fdd55d56f8e08409a2c25ddfad93eb03c1a'};
const FOUR = {manager: '0x5c952063c7fc8610ffdb798152d69f0b9550762b', helper: '0xf251f83e40a78868fcfa3fa4599dad6494e46034'};
const FLAP_PORTALS = {'56': '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0', '8453': '0x0000bc1c4fd15dd79029af8f5d77d68ae4490000', '4663': '0x26605f322f7ff986f381bb9a6e3f5dab0beaeb09'};
const PONS_FACTORIES = {'4663': '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e', '56': '0x78eae9537c0ef90dfe9b7ae964682fe8138afe31'}; // Pons V2 + Genius.fun (same contracts)
const INITIALIZE = keccak256(toHex('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)'));
// Log reads need an endpoint that allows topic filters over a few thousand blocks.
const LOG_RPC = {'56': ['https://bsc-rpc.publicnode.com', 'https://bsc.drpc.org'], '8453': ['https://base-rpc.publicnode.com', 'https://base.drpc.org'],
 '1': ['https://eth.drpc.org', 'https://ethereum-rpc.publicnode.com']}; // Ethereum publicnode refuses historical logs; drpc free allows < 10k blocks

const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function decimals() view returns (uint8)']);
const FOUR_ABI = parseAbi([
 'function getTokenInfo(address) view returns (uint256 version,address tokenManager,address quote,uint256 lastPrice,uint256 tradingFeeRate,uint256 minTradingFee,uint256 launchTime,uint256 offers,uint256 maxOffers,uint256 funds,uint256 maxFunds,bool liquidityAdded)',
 'function buyTokenAMAP(address token,uint256 funds,uint256 minAmount) payable',
 'function sellToken(uint256 origin,address token,uint256 amount,uint256 minFunds,uint256 feeRate,address feeRecipient)',
 'function buyWithEth(uint256 origin,address token,address to,uint256 funds,uint256 minAmount) payable',
 'function sellForEth(uint256 origin,address token,uint256 amount,uint256 minFunds,uint256 feeRate,address feeRecipient)',
]);
const FLAP_ABI = parseAbi([
 'function quoteExactInput((address inputToken,address outputToken,uint256 inputAmount)) returns (uint256)',
 'function swapExactInput((address inputToken,address outputToken,uint256 inputAmount,uint256 minOutputAmount,bytes permitData)) payable returns (uint256)',
]);
const PONS_ABI = parseAbi([
 'function getLaunchedToken(address token) view returns ((address token,address curve,address deployer,address creatorFeeRecipient,address pairToken,uint256 graduationThreshold,uint24 poolFee,int24 tickSpacing,uint16 creatorTaxBps,bool buybackEnabled,uint8 phase,uint256 sweptQuote,uint256 sweptTokens,uint256 sweptAt,bool exists))',
 'function memeHook() view returns (address)',
 'function graduated() view returns (bool)',
 'function buy(uint256 amountIn,uint256 minOut,address recipient) payable returns (uint256)',
 'function sell(uint256 amountIn,uint256 minOut,address recipient) returns (uint256)',
]);
const PERMIT2_ABI = parseAbi(['function allowance(address,address,address) view returns (uint160 amount,uint48 expiration,uint48 nonce)', 'function approve(address token,address spender,uint160 amount,uint48 expiration)']);
const UR_ABI = parseAbi(['function execute(bytes commands,bytes[] inputs,uint256 deadline) payable']);

// ---- RPC --------------------------------------------------------------------------------------------------
const rpcUrl = chain => EVM_CHAINS[chain].rpc(process.env);
async function rpc(chain, method, params, url = rpcUrl(chain)) {
 const r = await fetch(url, {method: 'POST', headers: {'content-type': 'application/json'}, signal: AbortSignal.timeout(12000), body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})});
 const body = await r.json();
 if (body.error) throw Object.assign(Error(body.error.message || 'RPC error'), {data: body.error.data});
 return body.result;
}
async function read(chain, to, abi, functionName, args = []) {
 const data = await rpc(chain, 'eth_call', [{to, data: encodeFunctionData({abi, functionName, args})}, 'latest']);
 return decodeFunctionResult({abi, functionName, data});
}
const tryRead = (...a) => read(...a).catch(() => null);

// ---- Simulation ---------------------------------------------------------------------------------------------
const hex = v => '0x' + BigInt(v).toString(16);
const NATIVE_LOG = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const TRANSFER_TOPIC = keccak256(toHex('Transfer(address,address,uint256)'));
/** Runs txs in order from `wallet` (native balance topped up so a quote works before funding) and returns the
 * wallet's gain of `output` (token address or 'native') across them, plus per-call gas. Reverts throw with the reason. */
async function simulate(chain, wallet, txs, output) {
 const value = txs.reduce((s, t) => s + BigInt(t.value || 0), 0n);
 const calls = txs.map(t => ({from: wallet, to: t.to, data: t.data, ...(t.value ? {value: hex(t.value)} : {})}));
 const balanceCall = output !== 'native' ? {from: wallet, to: output, data: encodeFunctionData({abi: ERC20, functionName: 'balanceOf', args: [wallet]})} : null;
 const all = balanceCall ? [balanceCall, ...calls, balanceCall] : calls;
 const res = await rpc(chain, 'eth_simulateV1', [{blockStateCalls: [{stateOverrides: {[wallet]: {balance: hex(value + 10n ** 20n)}}, calls: all}], validation: false, traceTransfers: true}, 'latest']);
 const results = res[0].calls;
 const body = balanceCall ? results.slice(1, -1) : results;
 body.forEach((c, i) => {
  if (c.status !== '0x1') {
   let reason = c.error?.message || 'reverted';
   const d = c.returnData || '';
   if (d.startsWith('0x08c379a0')) try { reason = decodeAbiString(d); } catch { /* keep */ }
   throw Error(`${txs[i].label || 'Trade'} simulation failed: ${reason}`.slice(0, 220));
  }
 });
 let gained;
 if (balanceCall) gained = BigInt(results[results.length - 1].returnData) - BigInt(results[0].returnData);
 else {
  gained = 0n;
  const w = wallet.toLowerCase();
  for (const c of body) for (const l of c.logs || []) {
   if (l.address.toLowerCase() !== NATIVE_LOG || l.topics[0] !== TRANSFER_TOPIC) continue;
   const from = '0x' + l.topics[1].slice(26), to = '0x' + l.topics[2].slice(26);
   if (to === w && from !== w) gained += BigInt(l.data);
   if (from === w && to !== w) gained -= BigInt(l.data);
  }
  gained += value; // the wallet's own payments (value) are not part of the output
 }
 return {gained, gas: body.map(c => BigInt(c.gasUsed))};
}
function decodeAbiString(data) {
 const body = data.slice(10);
 const len = Number(BigInt('0x' + body.slice(64, 128)));
 return Buffer.from(body.slice(128, 128 + len * 2), 'hex').toString('utf8');
}

// ---- Helpers ------------------------------------------------------------------------------------------------
const approveTx = (token, spender, label = 'Approval') => ({to: token, data: encodeFunctionData({abi: ERC20, functionName: 'approve', args: [spender, MAX]}), label});
async function needsApproval(chain, token, wallet, spender, amount) {
 const allowed = await tryRead(chain, token, ERC20, 'allowance', [wallet, spender]);
 return allowed === null || allowed < amount;
}
const nativeTransfer = (to, value) => ({to, data: '0x', value, label: 'Mopao fee'});
const feeOf = (amount, bps) => amount * BigInt(bps) / 10000n;
const isNative = (chain, a) => !a || [ZERO, EVM_NATIVE].includes(a.toLowerCase());

// ---- four.meme (BSC) ----------------------------------------------------------------------------------------
async function fourRoute(chain, token) {
 if (chain !== '56') return null;
 const info = await tryRead(chain, FOUR.helper, FOUR_ABI, 'getTokenInfo', [token]);
 if (!info || info[1].toLowerCase() !== FOUR.manager || info[11]) return null; // not four.meme v2, or migrated to the DEX
 const nativeQuote = info[2] === ZERO;
 const target = nativeQuote ? FOUR.manager : FOUR.helper;
 return {
  name: 'Four.meme', venue: 'Bonding curve',
  buy: ({amount, fee, wallet}) => {
   const funds = amount - fee;
   const data = nativeQuote ? encodeFunctionData({abi: FOUR_ABI, functionName: 'buyTokenAMAP', args: [token, funds, 0n]})
    : encodeFunctionData({abi: FOUR_ABI, functionName: 'buyWithEth', args: [0n, token, wallet, funds, 0n]});
   return {tx: {to: target, data, value: funds}, feeInline: false, withMin: min => ({to: target, value: funds, data: nativeQuote
    ? encodeFunctionData({abi: FOUR_ABI, functionName: 'buyTokenAMAP', args: [token, funds, min]})
    : encodeFunctionData({abi: FOUR_ABI, functionName: 'buyWithEth', args: [0n, token, wallet, funds, min]})})};
  },
  sell: ({amount, bps, recipient}) => {
   // four.meme moves tokens in 1e9 steps; the remainder (dust) stays in the wallet.
   const sellAmount = amount - amount % 1_000_000_000n;
   const make = min => ({to: target, data: encodeFunctionData({abi: FOUR_ABI, functionName: nativeQuote ? 'sellToken' : 'sellForEth', args: [0n, token, sellAmount, min, BigInt(bps), recipient]})});
   return {spender: target, tx: make(0n), feeInline: true, withMin: make};
  },
 };
}

// ---- Flap (BSC) ---------------------------------------------------------------------------------------------
async function flapRoute(chain, token) {
 const FLAP = FLAP_PORTALS[chain];
 if (!FLAP) return null;
 const probe = await rpc(chain, 'eth_call', [{to: FLAP, data: encodeFunctionData({abi: FLAP_ABI, functionName: 'quoteExactInput', args: [{inputToken: ZERO, outputToken: token, inputAmount: 10n ** 15n}]})}, 'latest']).catch(() => null);
 if (!probe || BigInt(probe) === 0n) return null;
 const swap = (input, output, amount, value) => min => ({to: FLAP, value, data: encodeFunctionData({abi: FLAP_ABI, functionName: 'swapExactInput', args: [{inputToken: input, outputToken: output, inputAmount: amount, minOutputAmount: min, permitData: '0x'}]})});
 return {
  name: 'Flap', venue: 'Bonding curve',
  buy: ({amount, fee}) => { const make = swap(ZERO, token, amount - fee, amount - fee); return {tx: make(0n), feeInline: false, withMin: make}; },
  sell: ({amount}) => { const make = swap(token, ZERO, amount, 0n); return {spender: FLAP, tx: make(0n), feeInline: false, withMin: make}; },
 };
}

// ---- Pons V2 (Robinhood) -------------------------------------------------------------------------------------
async function ponsLaunch(chain, token) {
 if (!PONS_FACTORIES[chain]) return null;
 const r = await tryRead(chain, PONS_FACTORIES[chain], PONS_ABI, 'getLaunchedToken', [token]);
 return r?.exists ? r : null;
}
async function ponsRoute(chain, token) {
 const launch = await ponsLaunch(chain, token);
 if (!launch || launch.pairToken !== ZERO) return null; // ERC-20 paired curves need a second hop
 if (await tryRead(chain, launch.curve, PONS_ABI, 'graduated')) return null; // trades on Uniswap V4 now
 const curve = launch.curve;
 return {
  name: chain === '56' ? 'Genius.fun' : 'Pons V2', venue: 'Bonding curve',
  buy: ({amount, fee, wallet}) => { const make = min => ({to: curve, value: amount - fee, data: encodeFunctionData({abi: PONS_ABI, functionName: 'buy', args: [amount - fee, min, wallet]})}); return {tx: make(0n), feeInline: false, withMin: make}; },
  sell: ({amount, wallet}) => { const make = min => ({to: curve, data: encodeFunctionData({abi: PONS_ABI, functionName: 'sell', args: [amount, min, wallet]})}); return {spender: curve, tx: make(0n), feeInline: false, withMin: make}; },
 };
}

// ---- Uniswap V4 pools ----------------------------------------------------------------------------------------
const poolCache = new Map();
const keyFromLog = log => ({currency0: '0x' + log.topics[2].slice(26), currency1: '0x' + log.topics[3].slice(26), fee: Number(BigInt('0x' + log.data.slice(2, 66))),
 tickSpacing: Number(BigInt.asIntN(24, BigInt('0x' + log.data.slice(66, 130)))), hooks: '0x' + log.data.slice(154, 194)});
// Block at a timestamp: interpolation from the head with a measured block time, then a short bisection.
// Block lookups: the chain's default RPC first, then the log RPCs (public endpoints rate-limit bursts).
async function rpcAny(chain, method, params) {
 let last;
 for (const url of [rpcUrl(chain), ...(LOG_RPC[chain] || [])]) { try { return await rpc(chain, method, params, url); } catch (e) { last = e; } }
 throw last;
}
async function blockAt(chain, ts) {
 const head = await rpcAny(chain, 'eth_getBlockByNumber', ['latest', false]);
 const headN = Number(head.number), headT = Number(head.timestamp);
 const back = await rpcAny(chain, 'eth_getBlockByNumber', [hex(Math.max(0, headN - 100_000)), false]);
 const spb = (headT - Number(back.timestamp)) / (headN - Number(back.number)) || 1;
 let guess = Math.max(0, Math.min(headN, Math.round(headN - (headT - ts) / spb)));
 let lo = Math.max(0, guess - Math.ceil(600 / spb)), hi = Math.min(headN, guess + Math.ceil(600 / spb));
 const at = async n => Number((await rpcAny(chain, 'eth_getBlockByNumber', [hex(n), false])).timestamp);
 if (await at(lo) > ts) lo = 0;
 if (await at(hi) < ts) hi = headN;
 while (hi - lo > 64) { const mid = Math.floor((lo + hi) / 2); if (await at(mid) < ts) lo = mid; else hi = mid; }
 return hi;
}
async function initLogs(chain, filter) {
 const params = [{address: POOL_MANAGER[chain], topics: [INITIALIZE, ...filter.topics], fromBlock: hex(filter.from), toBlock: hex(filter.to)}];
 let last;
 for (const url of LOG_RPC[chain] || [rpcUrl(chain)]) { try { return await rpc(chain, 'eth_getLogs', params, url); } catch (e) { last = e; } }
 throw last;
}
/** Candidate V4 pool keys of `token` against the native coin or wrapped native, best first. */
async function v4Pools(chain, token) {
 const ck = chain + ':' + token;
 const hit = poolCache.get(ck);
 if (hit && Date.now() - hit.at < 10 * 60_000) return hit.keys;
 const wrapped = EVM_CHAINS[chain].wrapped.toLowerCase();
 const pairable = k => [k.currency0, k.currency1].some(c => c === ZERO || c === wrapped) && [k.currency0, k.currency1].includes(token);
 const keys = [];
 let dexKnown = false;
 // 1) Pons graduates: the factory knows the pool.
 const launch = await ponsLaunch(chain, token);
 if (launch && launch.pairToken === ZERO) {
  const hook = await tryRead(chain, PONS_FACTORIES[chain], PONS_ABI, 'memeHook');
  if (hook) keys.push({currency0: ZERO, currency1: token, fee: Number(launch.poolFee), tickSpacing: Number(launch.tickSpacing), hooks: hook.toLowerCase()});
 }
 // 2) DexScreener knows the pool id + creation time -> one narrow log read.
 if (!keys.length) try {
  const r = await fetch(`https://api.dexscreener.com/token-pairs/v1/${EVM_CHAINS[chain].dexscreener}/${token}`, {signal: AbortSignal.timeout(8000)});
  const pairs = r.ok ? await r.json() : [];
  dexKnown = Array.isArray(pairs) && pairs.length > 0;
  const v4 = (Array.isArray(pairs) ? pairs : []).filter(p => /^0x[0-9a-f]{64}$/i.test(p.pairAddress) && p.pairCreatedAt).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0)).slice(0, 2);
  for (const p of v4) {
   // DexScreener's pairCreatedAt is often the first trade, not the pool's Initialize: look around it first, then walk
   // back up to ~2 days in log-sized steps (the pool id topic keeps every read tiny).
   const block = await blockAt(chain, Math.floor(p.pairCreatedAt / 1000));
   const fastLogs = chain === '4663' || chain === '99901'; // Kinetiq / Robinhood RPCs answer 100k-block log ranges
   const step = fastLogs ? 100_000 : 9_000, back = fastLogs ? 400_000 : chain === '1' ? 18_000 : 90_000;
   let found = await initLogs(chain, {topics: [p.pairAddress.toLowerCase()], from: Math.max(0, block - 400), to: block + 400}).catch(() => []);
   for (let to = block - 401; !found.length && to > block - back; to -= step)
    found = await initLogs(chain, {topics: [p.pairAddress.toLowerCase()], from: Math.max(0, to - step + 1), to}).catch(() => []);
   for (const l of found) keys.push(keyFromLog(l));
  }
 } catch { /* fall through to the recent-block scan */ }
 // 3) Not found yet (DexScreener hasn't indexed it, or its time lookup failed): scan recent Initialize logs for the token.
 if (!keys.length) {
  const head = Number(await rpc(chain, 'eth_blockNumber', []));
  const fastLogs = chain === '4663' || chain === '99901';
  const span = fastLogs ? 600_000 : chain === '1' ? 54_000 : dexKnown ? 180_000 : 60_000, step = fastLogs ? 100_000 : 9_000;
  const topic = '0x' + token.slice(2).padStart(64, '0');
  for (let to = head; to > head - span && !keys.length; to -= step) {
   const from = Math.max(0, to - step + 1);
   const [a, b] = await Promise.all([initLogs(chain, {topics: [null, null, topic], from, to}).catch(() => []), initLogs(chain, {topics: [null, topic], from, to}).catch(() => [])]);
   for (const l of [...a, ...b]) keys.push(keyFromLog(l));
  }
 }
 const seen = new Set();
 const out = keys.map(k => ({...k, currency0: k.currency0.toLowerCase(), currency1: k.currency1.toLowerCase(), hooks: k.hooks.toLowerCase()}))
  .filter(k => pairable(k) && !seen.has(JSON.stringify(k)) && seen.add(JSON.stringify(k))).slice(0, 3);
 poolCache.set(ck, {at: out.length ? Date.now() : Date.now() - 9 * 60_000, keys: out}); // misses expire after 1 min
 return out;
}
const ACT = {SWAP_EXACT_IN_SINGLE: 0x06, SETTLE: 0x0b, SETTLE_ALL: 0x0c, TAKE: 0x0e, TAKE_ALL: 0x0f};
const CMD = {SWEEP: 0x04, TRANSFER: 0x05, PAY_PORTION: 0x06, WRAP_ETH: 0x0b, UNWRAP_WETH: 0x0c, V4_SWAP: 0x10};
const MSG_SENDER = '0x0000000000000000000000000000000000000001', ADDRESS_THIS = '0x0000000000000000000000000000000000000002';
const KEY_TYPE = {type: 'tuple', components: [{name: 'currency0', type: 'address'}, {name: 'currency1', type: 'address'}, {name: 'fee', type: 'uint24'}, {name: 'tickSpacing', type: 'int24'}, {name: 'hooks', type: 'address'}]};
const SINGLE_TYPE = {type: 'tuple', components: [{name: 'poolKey', ...KEY_TYPE}, {name: 'zeroForOne', type: 'bool'}, {name: 'amountIn', type: 'uint128'}, {name: 'amountOutMinimum', type: 'uint128'}, {name: 'hookData', type: 'bytes'}]};
const enc = (types, values) => encodeAbiParameters(types.map(type => typeof type === 'string' ? {type} : type), values);
function v4Swap(key, zeroForOne, amountIn, settle, take) {
 const actions = toHex(new Uint8Array([ACT.SWAP_EXACT_IN_SINGLE, settle.action, take.action]));
 const params = [enc([SINGLE_TYPE], [{poolKey: key, zeroForOne, amountIn, amountOutMinimum: 0n, hookData: '0x'}]), settle.param, take.param];
 return enc(['bytes', 'bytes[]'], [actions, params]);
}
function urExecute(chain, commands, inputs, value) {
 const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
 return {to: UNIVERSAL_ROUTER[chain], value, data: encodeFunctionData({abi: UR_ABI, functionName: 'execute', args: [toHex(new Uint8Array(commands)), inputs, deadline]})};
}
function v4RouteFor(chain, token, key) {
 const wrapped = EVM_CHAINS[chain].wrapped.toLowerCase();
 const other = key.currency0 === token ? key.currency1 : key.currency0;
 const weth = other === wrapped, tokenIs0 = key.currency0 === token;
 return {
  name: 'Uniswap V4', venue: 'Uniswap V4', key,
  buy: ({amount, fee, recipient}) => {
   const swapIn = amount - fee;
   const make = min => {
    const commands = [CMD.TRANSFER], inputs = [enc(['address', 'address', 'uint256'], [ZERO, recipient, fee])];
    if (weth) { commands.push(CMD.WRAP_ETH); inputs.push(enc(['address', 'uint256'], [ADDRESS_THIS, swapIn])); }
    commands.push(CMD.V4_SWAP);
    inputs.push(v4Swap(key, !tokenIs0, swapIn,
     {action: ACT.SETTLE, param: enc(['address', 'uint256', 'bool'], [other, 0n, false])},
     {action: ACT.TAKE_ALL, param: enc(['address', 'uint256'], [token, min])}));
    return urExecute(chain, commands, inputs, amount);
   };
   return {tx: make(0n), feeInline: true, withMin: make};
  },
  sell: ({amount, bps, recipient}) => {
   const make = min => {
    const commands = [CMD.V4_SWAP], inputs = [v4Swap(key, tokenIs0, amount,
     {action: ACT.SETTLE_ALL, param: enc(['address', 'uint256'], [token, amount])},
     {action: ACT.TAKE, param: enc(['address', 'address', 'uint256'], [other, ADDRESS_THIS, 0n])})];
    if (weth) { commands.push(CMD.UNWRAP_WETH); inputs.push(enc(['address', 'uint256'], [ADDRESS_THIS, 0n])); }
    commands.push(CMD.PAY_PORTION, CMD.SWEEP);
    inputs.push(enc(['address', 'address', 'uint256'], [ZERO, recipient, BigInt(bps)]), enc(['address', 'address', 'uint256'], [ZERO, MSG_SENDER, min]));
    return urExecute(chain, commands, inputs, 0n);
   };
   return {spender: 'permit2', tx: make(0n), feeInline: true, withMin: make};
  },
 };
}

// ---- Quote --------------------------------------------------------------------------------------------------
async function approvalsFor(chain, token, wallet, spender, amount) {
 if (spender !== 'permit2') return (await needsApproval(chain, token, wallet, spender, amount)) ? [approveTx(token, spender)] : [];
 const list = [];
 if (await needsApproval(chain, token, wallet, PERMIT2, amount)) list.push(approveTx(token, PERMIT2, 'Approval'));
 const p = await tryRead(chain, PERMIT2, PERMIT2_ABI, 'allowance', [wallet, token, UNIVERSAL_ROUTER[chain]]);
 const now = Math.floor(Date.now() / 1000);
 if (!p || p[0] < amount || Number(p[1]) < now + 600) list.push({to: PERMIT2, label: 'Router approval', data: encodeFunctionData({abi: PERMIT2_ABI, functionName: 'approve', args: [token, UNIVERSAL_ROUTER[chain], 2n ** 160n - 1n, 2 ** 48 - 1]})});
 return list;
}
/** Candidate routes for a token, curve venues first (they are where a curve token actually trades). */
async function routesFor(chain, token) {
 const curve = (await Promise.all([fourRoute(chain, token).catch(() => null), flapRoute(chain, token).catch(() => null), ponsRoute(chain, token).catch(() => null)])).filter(Boolean);
 if (curve.length) return curve;
 if (!UNIVERSAL_ROUTER[chain]) return [];
 const keys = await v4Pools(chain, token).catch(() => []);
 return keys.map(k => v4RouteFor(chain, token, k));
}

/**
 * Build a ready-to-sign native route quote. `amount` is in base units (wei / token units). Returns null when no
 * native route applies (the caller tries aggregators). Throws with a clear message when a route exists but fails.
 */
export async function buildCurveQuote({chain, from, to, amount, wallet, slippage, feeBps, recipient}) {
 chain = String(chain);
 if (!EVM_CHAINS[chain]) return null;
 const side = isNative(chain, from) ? 'buy' : isNative(chain, to) ? 'sell' : null;
 if (!side) return null; // token <-> token is left to aggregators
 const token = (side === 'buy' ? to : from).toLowerCase();
 const amountIn = BigInt(amount);
 const routes = await routesFor(chain, token);
 if (!routes.length) return null;
 const slip = slippage === 'auto' ? 15 : Number(slippage);
 const errors = [];
 let best = null;
 for (const route of routes) {
  try {
   const fee = feeOf(amountIn, feeBps);
   const built = side === 'buy' ? route.buy({amount: amountIn, fee, wallet, recipient, bps: feeBps}) : route.sell({amount: amountIn, wallet, recipient, bps: feeBps});
   const approvals = side === 'sell' ? await approvalsFor(chain, token, wallet, built.spender, amountIn) : [];
   const sim = await simulate(chain, wallet, [...approvals, {...built.tx, label: 'Trade'}], side === 'buy' ? token : 'native');
   let out = sim.gained;
   if (out <= 0n) throw Error('Trade simulation returned no output');
   let feeTransfer = null;
   if (!built.feeInline) {
    const feeValue = side === 'buy' ? fee : feeOf(out, feeBps);
    if (feeValue > 0n) feeTransfer = nativeTransfer(recipient, feeValue);
    if (side === 'sell') out -= feeValue;
   }
   if (!best || out > best.out) best = {route, built, approvals, out, feeTransfer, gas: sim.gas[sim.gas.length - 1]};
  } catch (e) { errors.push(`${route.name}: ${e.message}`); }
 }
 if (!best) throw Error(errors[0] || 'Native route unavailable');
 // Floor: simulated output minus slippage (fee-on-transfer taxes are already inside the simulation).
 const grossOut = best.feeTransfer && side === 'sell' ? best.out + best.feeTransfer.value : best.out;
 const min = grossOut * BigInt(Math.round((100 - slip) * 100)) / 10000n;
 const tx = best.built.withMin(min);
 // Re-check the final calldata (with the floor) so what the user signs is exactly what was simulated.
 await simulate(chain, wallet, [...best.approvals, {...tx, label: 'Trade'}], side === 'buy' ? token : 'native');
 return {
  route: best.route.name, venue: best.route.venue, side,
  approvals: best.approvals.map(a => ({to: a.to, data: a.data, label: a.label})),
  transaction: {from: wallet, to: tx.to, data: tx.data, value: String(tx.value || 0n), gas: String(best.gas * 13n / 10n + 30_000n)},
  feeTransfer: best.feeTransfer ? {to: best.feeTransfer.to, value: String(best.feeTransfer.value)} : null,
  feeInline: !best.feeTransfer,
  amountOut: String(best.out), minOut: String(min), resolvedSlippage: slip,
 };
}
