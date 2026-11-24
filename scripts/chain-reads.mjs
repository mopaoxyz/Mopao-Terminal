// Minimal on-chain reads shared by the portfolio fallback and the trade ledger (no indexer, no OKX).
import {EVM_CHAINS, SOLANA} from '../shared/chains.mjs';

const EXTRA_RPC = {'99901': 'https://rpc.elysium.kinetiq.xyz'};
export const evmRpcUrl = chain => EVM_CHAINS[chain]?.rpc(process.env) || EXTRA_RPC[chain] || null;
export const solanaRpcUrl = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
// Owner-wide token scans are refused by some public RPCs (PublicNode); SOLANA_SCAN_RPC can point elsewhere.
export const solanaScanRpcUrl = () => process.env.SOLANA_SCAN_RPC || 'https://api.mainnet-beta.solana.com';

let rpcId = 0;
export async function rpc(url, method, params, timeout = 12000) {
 if (!url) throw Error('Network RPC unavailable');
 const response = await fetch(url, {method: 'POST', signal: AbortSignal.timeout(timeout), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: ++rpcId, method, params})});
 const body = await response.json();
 if (!response.ok || body.error) throw Error(body.error?.message || `RPC ${method} failed (${response.status})`);
 return body.result;
}
export const evm = (chain, method, params) => rpc(evmRpcUrl(chain), method, params);
export const sol = (method, params, scan = false) => rpc(scan ? solanaScanRpcUrl() : solanaRpcUrl(), method, params, 15000);

const pad = address => address.toLowerCase().replace(/^0x/, '').padStart(64, '0');
export async function erc20Balance(chain, token, wallet) {
 return BigInt(await evm(chain, 'eth_call', [{to: token, data: '0x70a08231' + pad(wallet)}, 'latest']) || '0x0');
}
const metaCache = new Map();
/** decimals() + symbol() (string or bytes32). Cached forever per token. */
export async function erc20Meta(chain, token) {
 const key = chain + ':' + token.toLowerCase();
 if (metaCache.has(key)) return metaCache.get(key);
 const task = (async () => {
  const [d, s] = await Promise.all([evm(chain, 'eth_call', [{to: token, data: '0x313ce567'}, 'latest']), evm(chain, 'eth_call', [{to: token, data: '0x95d89b41'}, 'latest']).catch(() => '0x')]);
  const decimals = Number(BigInt(d || '0x0'));
  if (!Number.isInteger(decimals) || decimals > 36 || d === '0x') throw Error('Not an ERC-20 token');
  return {decimals, symbol: decodeString(s) || 'Token'};
 })();
 metaCache.set(key, task); task.catch(() => metaCache.delete(key));
 return task;
}
function decodeString(hex) {
 const raw = String(hex || '').replace(/^0x/, '');
 if (raw.length < 64) return '';
 const bytes = h => Buffer.from(h, 'hex').toString('utf8').replace(/\0+$/g, '').replace(/[^\x20-\x7e -￿]/g, '').trim();
 if (raw.length === 64) return bytes(raw); // bytes32 symbol
 const length = Number(BigInt('0x' + raw.slice(64, 128)));
 return length > 0 && length < 100 ? bytes(raw.slice(128, 128 + length * 2)) : '';
}
/** Raw integer amount -> decimal number (display/PnL precision; balances keep the exact string). */
export const units = (raw, decimals) => {
 const value = BigInt(raw), negative = value < 0n, abs = negative ? -value : value, base = 10n ** BigInt(decimals);
 if (!decimals) return value.toString();
 const text =`${abs / base}.${(abs % base).toString().padStart(decimals, '0')}`.replace(/\.?0+$/, '') || '0';
 return negative ? '-' + text : text;
};
export const SOLANA_ID = SOLANA;
