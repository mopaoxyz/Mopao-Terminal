import { useQuery } from '@tanstack/react-query';
import { erc20Abi, type Address } from 'viem';
import { portfolioPublicClient, useNativePortfolioBalance } from './portfolio-chain';

export type BridgeToken = { chain: string; address: string; symbol: string; name: string; decimals: number; logo: string | null; verified: boolean };

export const NETWORKS = [
  { id: '501', name: 'Solana', coin: 'SOL', coinName: 'Solana', decimals: 9, logo: '/networks/solana.png' },
  { id: '56', name: 'BNB Chain', coin: 'BNB', coinName: 'BNB', decimals: 18, logo: '/networks/bsc.svg' },
  { id: '1', name: 'Ethereum', coin: 'ETH', coinName: 'Ether', decimals: 18, logo: '/networks/ethereum.png' },
  { id: '8453', name: 'Base', coin: 'ETH', coinName: 'Ether', decimals: 18, logo: '/networks/base.png' },
  { id: '4663', name: 'Robinhood', coin: 'ETH', coinName: 'Ether', decimals: 18, logo: '/networks/robinhood.png' },
  { id: '99901', name: 'Elysium', coin: 'HYPE', coinName: 'HYPE', decimals: 18, logo: '/networks/elysium.png' },
] as const;

export const network = (id: string) => NETWORKS.find(n => n.id === id) ?? NETWORKS[0];

const SOL_COIN = '11111111111111111111111111111111';
const EVM_COIN = '0x0000000000000000000000000000000000000000';

export function nativeToken(chain: string): BridgeToken {
  const n = network(chain);
  return { chain: n.id, address: n.id === '501' ? SOL_COIN : EVM_COIN, symbol: n.coin, name: n.coinName, decimals: n.decimals, logo: n.logo, verified: true };
}

export const isNative = (token: BridgeToken) => token.address === (token.chain === '501' ? SOL_COIN : EVM_COIN);
export const tokenKey = (token: BridgeToken) => token.chain + ':' + (token.chain === '501' ? token.address : token.address.toLowerCase());

export const USDG: BridgeToken = { chain: '4663', address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', symbol: 'USDG', name: 'Global Dollar', decimals: 6, logo: '/usdg-logo.svg', verified: true };
export const MOPAO: BridgeToken = { chain: '4663', address: '0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096', symbol: 'MOPAO', name: 'Mopao', decimals: 18, logo: '/mopao-token-logo.png', verified: true };

/** Shown first on each network, before any search. */
export const FEATURED: Record<string, BridgeToken[]> = Object.fromEntries(NETWORKS.map(n => [n.id, n.id === '4663' ? [nativeToken(n.id), USDG, MOPAO] : [nativeToken(n.id)]]));

/** The wallet's balance of one token, in its smallest unit. */
export function useTokenBalance(token: BridgeToken, wallet?: string) {
  const native = isNative(token);
  const coin = useNativePortfolioBalance(token.chain, native ? wallet : undefined);
  const other = useQuery({
    queryKey: ['payment-balance', token.chain, wallet, token.address],
    enabled: Boolean(wallet) && !native, staleTime: 5000, refetchInterval: 15000, retry: 1,
    queryFn: async () => {
      if (token.chain === '501') {
        const { Connection, PublicKey } = await import('@solana/web3.js');
        const { SOLANA_RPC_HTTP } = await import('./solana-rpc');
        const rpc = new Connection(SOLANA_RPC_HTTP, 'confirmed');
        const { value } = await rpc.getParsedTokenAccountsByOwner(new PublicKey(wallet!), { mint: new PublicKey(token.address) });
        return String(value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n));
      }
      const client = portfolioPublicClient(token.chain);
      if (!client) throw new Error('Network RPC unavailable.');
      return String(await client.readContract({ address: token.address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [wallet as Address] }));
    },
  });
  return native ? coin : other;
}
