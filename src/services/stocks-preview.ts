const SYMBOLS = ["NVDA", "AAPL", "MSFT", "AMZN", "TSLA", "GOOGL", "META", "AMD", "NFLX", "COIN"];
const LOGOS: Record<string, string> = { NVDA: "nvidia", AAPL: "apple", MSFT: "microsoft", AMZN: "amazon", TSLA: "tesla" };
const NAMES: Record<string, string> = { GOOGL: "Google", META: "Meta", COIN: "Coinbase", NFLX: "Netflix", AMD: "AMD" };
let cached: { expires: number; value: unknown } | undefined;
let pending: Promise<unknown> | undefined;
async function read(path: string) {
  const response = await fetch(`https://api.robinhood.com/rhj/${path}`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Stock data unavailable (${response.status})`);
  return response.json() as Promise<any>;
}
export function stockPreview() {
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.value);
  if (pending) return pending;
  pending = (async () => {
    const [registry, prices] = await Promise.all([read("assets"),read("prices")]);
    const stocks = await Promise.all(SYMBOLS.map(async symbol => {
      const asset = registry.assets?.find((item: any) => item.tokenSymbol === symbol && item.status === "ASSET_STATUS_ACTIVE");
      const deployment = asset?.deployments?.find((item: any) => item.chainId === 4663);
      if (!deployment) throw new Error(`Official contract not found: ${symbol}`);
      const quote = prices.quotes?.find((item: any) => item.tokenSymbol === symbol);
      if (!quote) throw new Error(`Quote not found: ${symbol}`);
      const multiplier = Number(asset.currentMultiplier);
      const numeric = (value: unknown) => value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
      return { symbol, name: NAMES[symbol] ?? asset.tokenName.replace(/\s*•.*$/, ""), address: deployment.contractAddress, logo: symbol === "GOOGL" ? "/stock-logos/google-brand.png" : symbol === "COIN" ? "/stock-logos/coinbase-brand.ico" : LOGOS[symbol] ? `/stock-logos/${LOGOS[symbol]}.svg` : `/stock-logos/${symbol.toLowerCase()}.svg`,
        bid: numeric(quote.tokenBid) ?? (numeric(quote.bid) == null ? null : Number(quote.bid) * multiplier),
        ask: numeric(quote.tokenAsk) ?? (numeric(quote.ask) == null ? null : Number(quote.ask) * multiplier),
        underlyingHigh: numeric(quote.dailyHigh), underlyingLow: numeric(quote.dailyLow), underlyingVolume: numeric(quote.dailyTradingVolume),
        generatedAt: quote.generatedAt, halted: quote.isTradingHalt === true, multiplier };
    }));
    const value = { stocks, checkedAt: new Date().toISOString(), tradingEnabled: false };
    cached = { value, expires: Date.now() + 15000 };
    return value;
  })().finally(() => { pending = undefined; });
  return pending;
}

const histories = new Map<string, { at: number; value: unknown }>();
const historyPending = new Map<string, Promise<unknown>>();
async function onchain(path: string) {
  const key = process.env.COINGECKO_DEMO_API_KEY?.trim();
  if (!key) throw new Error("Stock chart data key is not configured on the service.");
  const response = await fetch(`https://api.coingecko.com/api/v3/onchain/networks/robinhood/${path}`, { headers: { "x-cg-demo-api-key": key }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Stock chart source unavailable (${response.status})`);
  return response.json() as Promise<any>;
}
export function stockHistory(symbol: string, interval: string) {
  if (!SYMBOLS.includes(symbol) || !["15m", "1h", "4h", "1d"].includes(interval)) throw new Error("Invalid stock or chart interval.");
  const key = `${symbol}:${interval}`;
  const hit = histories.get(key); if (hit && Date.now() - hit.at < 60000) return Promise.resolve(hit.value);
  const running = historyPending.get(key); if (running) return running;
  const task = (async () => {
    const preview = await stockPreview() as { stocks: Array<{ symbol: string; address: string }> };
    const token = preview.stocks.find(s => s.symbol === symbol)!;
    const page = await onchain(`tokens/${token.address}/pools`);
    const usdg = "robinhood_0x5fc5360d0400a0fd4f2af552add042d716f1d168";
    const tokenId = `robinhood_${token.address.toLowerCase()}`;
    const pools = (page.data ?? []).filter((p: any) => {
      const base = p.relationships?.base_token?.data?.id?.toLowerCase(); const quote = p.relationships?.quote_token?.data?.id?.toLowerCase();
      return (base === tokenId && quote === usdg) || (quote === tokenId && base === usdg);
    }).sort((a: any, b: any) => Number(b.attributes.volume_usd?.h24 ?? 0) - Number(a.attributes.volume_usd?.h24 ?? 0));
    const pool = pools[0]; if (!pool) throw new Error("No verified USDG pool found for this Stock Token.");
    const side = pool.relationships.base_token.data.id.toLowerCase() === tokenId ? "base" : "quote";
    const [frame, aggregate] = interval === "15m" ? ["minute", 15] : interval === "1h" ? ["hour", 1] : interval === "4h" ? ["hour", 4] : ["day", 1];
    const result = await onchain(`pools/${pool.attributes.address}/ohlcv/${frame}?aggregate=${aggregate}&limit=96&currency=usd&token=${side}`);
    const candles = (result.data?.attributes?.ohlcv_list ?? []).filter((c: unknown[]) => c.length >= 6 && c.slice(0, 6).every(v => typeof v === "number" && Number.isFinite(v))).map((c: number[]) => ({ time: c[0] * 1000, open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] })).sort((a: { time: number }, b: { time: number }) => a.time - b.time);
    if (!candles.length) throw new Error("No candles are available for this pool and interval.");
    const value = { symbol, interval, currency: "USD", poolAddress: pool.attributes.address, candles, updatedAt: new Date().toISOString() };
    histories.set(key, { at: Date.now(), value }); return value;
  })().finally(() => historyPending.delete(key));
  historyPending.set(key, task); return task;
}
