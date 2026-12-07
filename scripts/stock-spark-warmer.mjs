// Keeps the list's little charts warm. Each stock's hourly candles come from rate-limited free sources, so a first
// visit to the list used to wait on them one by one. This asks for them in the background, one at a time, through
// the feed's own candle route, so the answers are already cached when someone opens the page.
import registry from '../shared/stock-registry.json' with { type: 'json' };

const EVERY = 30 * 60_000;
// A first start waits so the feed has loaded its own data before the warm-up begins.
const FIRST_DELAY = 90_000;
// Slow on purpose: chart providers allow about 15 calls a minute and an open token page needs them first.
const GAP = 10_000;
const MIN_LIQUIDITY = 500;
// The explorer service already holds every stock quote. Asking the market API again from here got nothing on the
// hosted server, so no chart was ever warmed there.
const QUOTES = 'http://127.0.0.1:3104/api/markets/stock-quotes';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The deepest market of every stock: the one its list tile draws. */
export function deepestMarkets(quotes, stocks = registry) {
  const best = new Map();
  for (const stock of stocks) {
    for (const { chain, address } of stock.tokens) {
      const key = `${chain}:${chain === '501' ? address : address.toLowerCase()}`;
      const liquidity = Number(quotes[key]?.liquidity) || 0;
      if (liquidity >= MIN_LIQUIDITY && liquidity > (best.get(stock.ticker)?.liquidity ?? 0)) best.set(stock.ticker, { chain, address, liquidity });
    }
  }
  return best;
}

export function startStockSparkWarmer(port) {
  const origin = `http://127.0.0.1:${port}`;
  async function round() {
    let warmed = 0;
    const answer = await fetch(QUOTES, { signal: AbortSignal.timeout(15000) });
    if (!answer.ok) throw new Error(`quotes ${answer.status}`);
    const markets = deepestMarkets((await answer.json()).quotes ?? {});
    for (const { chain, address } of markets.values()) {
      try {
        const response = await fetch(`${origin}/api/trenches/candles?chain=${chain}&address=${encodeURIComponent(address)}&bar=1H&warm=1`, { signal: AbortSignal.timeout(20000) });
        await response.arrayBuffer();
        if (response.ok) warmed++;
      } catch { /* the next round tries again */ }
      await sleep(GAP);
    }
    console.log(`[stock-sparks] warmed ${warmed} of ${markets.size}`);
  }
  const loop = async () => {
    try { await round(); } catch (error) { console.error('[stock-sparks]', error.message); }
    setTimeout(loop, EVERY).unref();
  };
  setTimeout(loop, FIRST_DELAY).unref();
}
