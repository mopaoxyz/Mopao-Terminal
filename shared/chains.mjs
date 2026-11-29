// Shared network catalog for Spot, Trenches and the trade routers.
// Solana (501) is the only non-EVM chain; every EVM chain shares the same address rules and router logic.
export const SOLANA = '501';
export const EVM_NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const EVM_CHAINS = {
 '56': {key: 'bsc', name: 'BNB Chain', native: 'BNB', wrapped: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', gecko: 'bsc', dexscreener: 'bsc', goplus: '56', rpc: env => env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org/'},
 '1': {key: 'ethereum', name: 'Ethereum', native: 'ETH', wrapped: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', gecko: 'eth', dexscreener: 'ethereum', goplus: '1', rpc: env => env.ETHEREUM_RPC_URL || 'https://ethereum-rpc.publicnode.com'},
 '8453': {key: 'base', name: 'Base', native: 'ETH', wrapped: '0x4200000000000000000000000000000000000006', gecko: 'base', dexscreener: 'base', goplus: '8453', rpc: env => env.BASE_RPC_URL || 'https://mainnet.base.org'},
 '4663': {key: 'robinhood', name: 'Robinhood Chain', native: 'ETH', wrapped: '0x0bd7d308f8e1639fab988df18a8011f41eacad73', gecko: 'robinhood', dexscreener: 'robinhood', goplus: '4663', rpc: env => env.ROBINHOOD_RPC_URL || 'https://rpc.mainnet.chain.robinhood.com/'},
 // Elysium (Kinetiq L2 on Hyperliquid, HYPE gas). WHYPE / USDC from elysium.kinetiq.xyz/docs/contract-addresses. 0x has no Elysium route (OKX + KyberSwap do); GoPlus has no Elysium yet.
 '99901': {key: 'elysium', name: 'Elysium', native: 'HYPE', wrapped: '0xba876237b0f021a6c6d852d6c26e107997cc5e81', gecko: 'elysium', dexscreener: 'elysium', goplus: null, zeroX: false, rpc: env => env.ELYSIUM_RPC_URL || 'https://rpc.elysium.kinetiq.xyz'},
};
// Order used by "All networks" views.
export const TRADE_CHAINS = ['56', SOLANA, '8453', '1', '4663', '99901'];
export const isEvm = chain => Object.hasOwn(EVM_CHAINS, String(chain));
export const isTradeChain = chain => TRADE_CHAINS.includes(String(chain));
export const validAddress = (chain, value) => typeof value === 'string' && (isEvm(chain) ? /^0x[0-9a-fA-F]{40}$/ : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(value);
export const addressKey = (chain, value) => isEvm(chain) ? String(value).toLowerCase() : String(value);
export const sameAddress = (chain, a, b) => addressKey(chain, a) === addressKey(chain, b);
export const dexscreenerNetwork = chain => isEvm(chain) ? EVM_CHAINS[chain].dexscreener : 'solana';
export const geckoNetwork = chain => isEvm(chain) ? EVM_CHAINS[chain].gecko : 'solana';
// Fee recipient: one EVM address serves every EVM chain (same as the bridge app fee).
export const feeRecipientKey = chain => isEvm(chain) ? 'bsc' : 'solana';
