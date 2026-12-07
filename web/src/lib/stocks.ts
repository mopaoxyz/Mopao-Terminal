import registry from '../../../shared/stock-registry.json';

export type StockToken = { chain: string; address: string; issuer: string; symbol: string };
export type Stock = { ticker: string; name: string; logo?: string; etf?: boolean; tokens: StockToken[] };
export type Quote = { price: number; change: number | null; liquidity: number; volume: number };
export type Venue = StockToken & Quote & { gap: number; thin: boolean };
export type StockRow = Stock & { venues: Venue[]; price: number | null; change: number | null; liquidity: number; volume: number };

export const STOCKS = registry as Stock[];
export const STOCK_CHAINS = [...new Set(STOCKS.flatMap(stock => stock.tokens.map(token => token.chain)))];

/** The stock behind a contract, when it is one of the issuers' own. */
export function findStock(chain: string, address: string) {
  for (const stock of STOCKS) {
    const token = stock.tokens.find(item => item.chain === chain && quoteKey(chain, item.address) === quoteKey(chain, address));
    if (token) return { stock, token };
  }
  return null;
}

// Below this a pool cannot fill even a small order, so it is not offered.
const MIN_LIQUIDITY = 500;
const THIN_LIQUIDITY = 20000;
// Further than this from the other markets means another share multiple or a broken pool: not offered.
const MAX_GAP = 20;

export const quoteKey = (chain: string, address: string) => `${chain}:${chain === '501' ? address : address.toLowerCase()}`;

type ServerQuote = { price: number; change: number | null; liquidity: number | null; volume: number | null; stale?: boolean };
export type StockQuotes = { quotes: Record<string, Quote>; chains: Record<string, 'live' | 'stale' | 'down'>; stale: boolean };

/** Every stock token's quote, fetched and cached by the data service (DexScreener, then GeckoTerminal, then the last
 *  value either gave), so visitors never call the market APIs themselves. */
export async function fetchStockQuotes(signal: AbortSignal): Promise<StockQuotes> {
  const response = await fetch('/api/markets/stock-quotes', { signal });
  if (!response.ok) throw new Error('Stock prices are unavailable right now.');
  const body = await response.json() as { quotes: Record<string, ServerQuote>; chains: StockQuotes['chains'] };
  const quotes: Record<string, Quote> = {};
  let stale = false;
  for (const [key, quote] of Object.entries(body.quotes ?? {})) {
    quotes[key] = { price: quote.price, change: quote.change, liquidity: quote.liquidity ?? 0, volume: quote.volume ?? 0 };
    if (quote.stale) stale = true;
  }
  return { quotes, chains: body.chains ?? {}, stale };
}

/** The price most markets agree on; between equal camps, the deeper market wins. `quotes` come deepest first. */
function agreedPrice(quotes: Quote[]) {
  const support = (price: number) => quotes.filter(quote => Math.abs(quote.price / price - 1) < 0.1).length;
  return quotes.reduce((best, quote) => (support(quote.price) > support(best) ? quote.price : best), quotes[0].price);
}

// A new pool reports its 24h change from its first, near-zero trade (one showed +2,565,704%). Every market of a stock
// tracks the same share, so the price each one implies for 24 h ago must agree; a change that does not is dropped.
const OPEN_GAP = 15;
// With no other market to compare, a change past these bounds is taken for a new or broken pool.
const LONE_CHANGE = [-90, 500];
const implied = (quote: Quote) => (quote.change == null || quote.change <= -100 ? null : quote.price / (1 + quote.change / 100));

const plausible = (change: number) => change > LONE_CHANGE[0] && change < LONE_CHANGE[1];

/** The price 24 h ago that most markets imply; a tie goes to a plausible change, then the deeper market.
 *  Null with fewer than two markets to compare. `quotes` come deepest first. */
function openingPrice(quotes: Quote[]) {
  const known = quotes.filter(quote => implied(quote) != null);
  if (known.length < 2) return null;
  const score = (quote: Quote) => known.filter(other => Math.abs(implied(other)! / implied(quote)! - 1) * 100 <= OPEN_GAP).length + (plausible(quote.change!) ? 0.5 : 0);
  return implied(known.reduce((best, quote) => (score(quote) > score(best) ? quote : best), known[0]));
}

function believable(quote: Quote, opened: number | null) {
  const before = implied(quote);
  if (before == null) return null;
  if (opened == null) return plausible(quote.change!) ? quote.change : null;
  return Math.abs(before / opened - 1) * 100 <= OPEN_GAP ? quote.change : null;
}

/** One row per company, venues ordered by liquidity. The deepest agreeing venue sets the headline price. */
export function stockRows(quotes: Record<string, Quote>, chains: string[]): StockRow[] {
  return STOCKS.map(stock => {
    const priced = stock.tokens
      .map(token => ({ token, quote: quotes[quoteKey(token.chain, token.address)] }))
      .filter(entry => entry.quote && entry.quote.liquidity >= MIN_LIQUIDITY)
      .sort((a, b) => b.quote.liquidity - a.quote.liquidity);
    const reference = priced.length ? agreedPrice(priced.map(entry => entry.quote)) : 0;
    const agreeing = priced.filter(entry => Math.abs(entry.quote.price / reference - 1) * 100 <= MAX_GAP);
    const opened = openingPrice(agreeing.map(entry => entry.quote));
    const venues = agreeing
      .filter(entry => !chains.length || chains.includes(entry.token.chain))
      .map(({ token, quote }) => ({ ...token, ...quote, change: believable(quote, opened), gap: (quote.price / reference - 1) * 100, thin: quote.liquidity < THIN_LIQUIDITY }));
    return {
      ...stock,
      venues,
      price: venues[0]?.price ?? null,
      change: venues.find(venue => venue.change != null)?.change ?? null,
      liquidity: venues.reduce((sum, venue) => sum + venue.liquidity, 0),
      volume: venues.reduce((sum, venue) => sum + venue.volume, 0),
    };
  });
}
