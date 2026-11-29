import {createPublicClient, defineChain, http} from 'viem';
import {mainnet, base, bsc, robinhood} from 'viem/chains';
import {useQuery} from '@tanstack/react-query';
import type {Address, PublicClient} from 'viem';

// Execution/withdrawal networks are deliberately smaller than generic address analytics.
export const portfolioEvmChains = [mainnet, base, bsc, robinhood];
// 300ms receipt polling: viem's default derives from block time (Base 1s, Ethereum 4s), which delays the confirmed toast.
// Typed as a plain PublicClient: a union of per-chain clients makes viem demand chain-specific fields (e.g. Robinhood's authorizationList).
const clients = new Map<string, PublicClient>(portfolioEvmChains.map(chain => [String(chain.id), createPublicClient({chain, transport: http(), pollingInterval: 300}) as PublicClient]));
// Elysium (Kinetiq L2 on Hyperliquid, HYPE gas): trade chain (Spot / Trenches) and Portfolio network; viem has no preset for it.
export const elysium = defineChain({id: 99901, name: 'Elysium', nativeCurrency: {name: 'HYPE', symbol: 'HYPE', decimals: 18}, rpcUrls: {default: {http: ['https://rpc.elysium.kinetiq.xyz']}}, blockExplorers: {default: {name: 'Elysium Explorer', url: 'https://elysium.kinetiq.xyz'}}});
clients.set(String(elysium.id), createPublicClient({chain: elysium, transport: http(), pollingInterval: 300}) as unknown as ReturnType<typeof clients.get> & object);
/** Chains the embedded EVM wallet may sign on: Portfolio chains plus Elysium. */
export const walletEvmChains = [...portfolioEvmChains, elysium];
export const portfolioPublicClient = (chain: string) => clients.get(chain);
export function useNativePortfolioBalance(chain: string, wallet?: string) {
  return useQuery({queryKey: ['payment-balance', chain, wallet, 'native'], enabled: Boolean(wallet), staleTime: 5000, refetchInterval: 15000, retry: 1,
    queryFn: async ({signal}) => {
      if (chain === '501') {
        const response = await fetch('/api/trenches/balance?' + new URLSearchParams({wallet: wallet!, address: 'So11111111111111111111111111111111111111112'}), {signal});
        if (!response.ok) throw new Error('Native balance unavailable.');
        return String((await response.json()).nativeAmount);
      }
      const client = portfolioPublicClient(chain);
      if (!client) throw new Error('Network RPC unavailable.');
      return String(await client.getBalance({address: wallet as Address}));
    }});
}
