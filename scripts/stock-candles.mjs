// Share-price candles for one registry stock, from Yahoo Finance's public chart feed, cached here so visitors never call it.
// Pre-market and after-hours trades are included, because Mopao's tokens trade around the clock.
import stockRegistry from '../shared/stock-registry.json' with { type: 'json' };

const STOCKS = new Set(stockRegistry.map(stock => stock.ticker));
// The chart's bar size -> Yahoo interval and range. Yahoo has no 4 hour bars, the page merges hourly ones.
const SHAPES = { '15m': ['15m', '1d'], '1H': ['60m', '5d'], '4H': ['60m', '1mo'], '1D': ['1d', '3mo'] };
const TTL = 60 * 1000;
const cache = new Map();

/** Rows in the shape the chart already reads: time, open, high, low, close, (unused), volume. Bars with a gap are dropped. */
export function parseChart(body) {
  const result = body?.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) return [];
  return result.timestamp.map((seconds, i) => [String(seconds * 1000), quote.open?.[i], quote.high?.[i], quote.low?.[i], quote.close?.[i], 0, quote.volume?.[i] ?? 0])
    .filter(row => [row[1], row[2], row[3], row[4]].every(value => Number.isFinite(value) && value > 0))
    .map(row => row.map(String));
}

export async function stockCandles(ticker, bar, get = globalThis.fetch, now = Date.now()) {
  if (!STOCKS.has(ticker) || !SHAPES[bar]) return null;
  const key = `${ticker}:${bar}`, hit = cache.get(key);
  if (hit && now - hit.at < TTL) return hit.rows;
  const [interval, range] = SHAPES[bar];
  const response = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker.replace('.', '-'))}?interval=${interval}&range=${range}&includePrePost=true`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Yahoo chart ${response.status}`);
  const rows = parseChart(await response.json());
  if (rows.length) cache.set(key, { at: now, rows });
  return rows;
}
