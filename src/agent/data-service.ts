/** Market data lives in the data service in production (DATA_ORIGIN) and in two local processes in development. */
export function dataServiceFetch(path: string, localPort: 3102 | 3104, timeout = 18000) {
  const origin = process.env.DATA_ORIGIN?.trim();
  return fetch(new URL(path, origin || `http://127.0.0.1:${localPort}`).toString(), {
    headers: origin ? { "x-mopao-proxy": process.env.MOPAO_PROXY_TOKEN || "", "x-mopao-client": "mopao-ai" } : {},
    signal: AbortSignal.timeout(timeout),
  });
}
export const AI_CHAINS = { bsc: "56", sol: "501", base: "8453", eth: "1", robinhood: "4663" } as const;
export type AiChain = keyof typeof AI_CHAINS;
