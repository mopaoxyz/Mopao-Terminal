import { createConfig, fallback, http } from "wagmi";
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
  // Lets many contract reads travel as one request.
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
} as const satisfies Chain;

/** Some internet providers block the official address and every public one has limits, so reads try several in turn; our own server is last. */
const rpcUrls = [
  robinhoodRpc,
  "https://robinhood-rpc.publicnode.com",
  "https://robinhood.drpc.org",
  ...(typeof window === "undefined" ? [] : [`${window.location.origin}/api/rpc/4663`]),
];
export const robinhoodTransport = fallback(rpcUrls.map((url) => http(url, { timeout: 5_000, retryCount: 0 })), { retryCount: 1 });

export const walletConfig = createConfig({
  multiInjectedProviderDiscovery: true,
  chains: [robinhoodChain, bsc],
  connectors: [injected({ shimDisconnect: true })],
  transports: { [robinhoodChain.id]: robinhoodTransport, [bsc.id]: http() },
});

declare module "wagmi" {
  interface Register { config: typeof walletConfig }
}
