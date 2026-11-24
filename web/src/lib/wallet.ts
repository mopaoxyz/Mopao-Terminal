import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { bsc } from "viem/chains";
import type { Chain } from "viem";

const robinhoodRpc = "https://rpc.mainnet.chain.robinhood.com/";

export const robinhoodChain = {
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [robinhoodRpc] } },
  blockExplorers: { default: { name: "Robinhood Chain Explorer", url: "https://robinhoodchain.blockscout.com" } },
} as const satisfies Chain;

export const walletConfig = createConfig({
  multiInjectedProviderDiscovery: true,
  chains: [robinhoodChain, bsc],
  connectors: [injected({ shimDisconnect: true })],
  transports: { [robinhoodChain.id]: http(robinhoodRpc), [bsc.id]: http() },
});

declare module "wagmi" {
  interface Register { config: typeof walletConfig }
}
