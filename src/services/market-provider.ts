/** Auth stays in server headers, never URLs or browser configuration. */
export function marketProviderRequest(path: string, demoKey = process.env.COINGECKO_DEMO_API_KEY?.trim()) {
  if (!path.startsWith("/networks/robinhood/")) throw new Error("Unsupported market provider path");
  return demoKey
    ? { url: `https://api.coingecko.com/api/v3/onchain${path}`, headers: { accept: "application/json", "x-cg-demo-api-key": demoKey } as Record<string,string> }
    : { url: `https://api.geckoterminal.com/api/v2${path}`, headers: { accept: "application/json;version=20230302" } as Record<string,string> };
}
