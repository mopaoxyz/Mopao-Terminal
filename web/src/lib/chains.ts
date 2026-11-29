// UI metadata for every network tradable in Spot, Trenches and the trade terminal.
// Address rules and the network list come from shared/chains.mjs (also used by the servers).
import {TRADE_CHAINS, isEvm, isTradeChain, EVM_NATIVE, sameAddress, addressKey} from '../../../shared/chains.mjs';
export {TRADE_CHAINS, isEvm, isTradeChain, EVM_NATIVE, sameAddress, addressKey};

export type ChainMeta = {
  id: string; name: string; short: string; slug: string; logo: string; native: string; decimals: number; explorer: string;
  /** Native left untouched for gas when sizing Quick Buy / max buttons. */
  reserve: number;
  /** Default quick amounts in native units. */
  presets: string[];
  /** Wrapped native contract, treated as the native asset in pairs. */
  wrapped: string;
};

export const CHAIN_META: Record<string, ChainMeta> = {
  '56': {id: '56', name: 'BNB Chain', short: 'BSC', slug: 'bsc', logo: '/networks/bsc.svg', native: 'BNB', decimals: 18, explorer: 'https://bscscan.com', reserve: 0.0003, presets: ['0.01', '0.05', '0.1', '0.5'], wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'},
  '501': {id: '501', name: 'Solana', short: 'Solana', slug: 'sol', logo: '/networks/solana.png', native: 'SOL', decimals: 9, explorer: 'https://solscan.io', reserve: 0.0025, presets: ['0.1', '0.5', '1', '2'], wrapped: 'So11111111111111111111111111111111111111112'},
  '8453': {id: '8453', name: 'Base', short: 'Base', slug: 'base', logo: '/networks/base.png', native: 'ETH', decimals: 18, explorer: 'https://basescan.org', reserve: 0.00005, presets: ['0.001', '0.005', '0.01', '0.05'], wrapped: '0x4200000000000000000000000000000000000006'},
  '1': {id: '1', name: 'Ethereum', short: 'Ethereum', slug: 'eth', logo: '/networks/ethereum.png', native: 'ETH', decimals: 18, explorer: 'https://etherscan.io', reserve: 0.0015, presets: ['0.005', '0.01', '0.05', '0.1'], wrapped: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'},
  '4663': {id: '4663', name: 'Robinhood Chain', short: 'Robinhood', slug: 'robinhood', logo: '/networks/robinhood.png', native: 'ETH', decimals: 18, explorer: 'https://robinhoodchain.blockscout.com', reserve: 0.00005, presets: ['0.001', '0.005', '0.01', '0.05'], wrapped: '0x0bd7d308f8e1639fab988df18a8011f41eacad73'},
  '99901': {id: '99901', name: 'Elysium', short: 'Elysium', slug: 'elysium', logo: '/networks/elysium.png', native: 'HYPE', decimals: 18, explorer: 'https://elysium.kinetiq.xyz', reserve: 0.002, presets: ['0.05', '0.1', '0.5', '2'], wrapped: '0xba876237b0f021a6c6d852d6c26e107997cc5e81'},
};

export const chainMeta = (chain: string): ChainMeta => CHAIN_META[chain] ?? CHAIN_META['56'];
export const nativeSymbol = (chain: string) => chainMeta(chain).native;
export const nativeDecimals = (chain: string) => chainMeta(chain).decimals;
/** URL slug ("bsc", "sol", "base"...) or numeric id → chain id; unknown → null. */
export const chainFromSlug = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const hit = Object.values(CHAIN_META).find(c => c.slug === value || c.id === value);
  return hit ? hit.id : null;
};
export const explorerTx = (chain: string, hash: string) => `${chainMeta(chain).explorer}/tx/${hash}`;
export const explorerAddress = (chain: string, address: string) => `${chainMeta(chain).explorer}/${chain === '501' ? 'account' : 'address'}/${address}`;
/** True for the native placeholder or the wrapped native of the chain. */
export const isNativeAsset = (chain: string, address: string) => {
  const a = String(address || '');
  if (chain === '501') return ['11111111111111111111111111111111', 'So11111111111111111111111111111111111111112', 'So11111111111111111111111111111111111111111'].includes(a);
  const lower = a.toLowerCase();
  return lower === EVM_NATIVE || lower === chainMeta(chain).wrapped || /^0x0{40}$/.test(lower);
};

/** Multi-network filter: "?chain=bsc,sol" <-> ['56','501']. Empty list = all networks (also when every network is picked). */
export function parseChainList(value: string | null | undefined): string[] {
  if (!value || value === 'all') return [];
  const picked = new Set(value.split(',').map(v => chainFromSlug(v.trim())).filter((v): v is string => Boolean(v)));
  const list = TRADE_CHAINS.filter(c => picked.has(c));
  return list.length === TRADE_CHAINS.length ? [] : list;
}
export const formatChainList = (ids: string[]) => TRADE_CHAINS.filter(c => ids.includes(c)).map(c => CHAIN_META[c].slug).join(',');
/** Click on a network chip: "all" clears, a network toggles in/out of the selection. */
export function toggleChainSelection(selected: string[], id: string): string[] {
  if (id === 'all') return [];
  return parseChainList(formatChainList(selected.includes(id) ? selected.filter(c => c !== id) : [...selected, id]));
}
/** Remembered selection per page, so a BSC-only trader doesn't re-pick every visit. */
export function readSavedChains(key: string): string[] { try { return parseChainList(localStorage.getItem(key)); } catch { return []; } }
export function saveChains(key: string, ids: string[]) { try { localStorage.setItem(key, formatChainList(ids) || 'all'); } catch { /* storage unavailable */ } }
