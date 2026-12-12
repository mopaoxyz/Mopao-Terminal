/** Public market data from Lighter's perpetuals exchange on Robinhood Chain. Read only: trading lives in lighter-account.ts. */
const API = "https://api.rh.lighter.xyz/api/v1";

export type Market = {
  id: number;
  symbol: string;
  category: Category;
  price: number;
  markPrice: number;
  indexPrice: number;
  change: number;
  high: number;
  low: number;
  volume: number;
  openInterest: number;
  priceDecimals: number;
  maxLeverage: number;
  sizeDecimals: number;
  minBase: number;
  minQuote: number;
  maintenance: number;
};
export type Category = "Crypto" | "Stocks" | "Commodities";
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Level = { price: number; size: number };
export const BARS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type Bar = (typeof BARS)[number];

const STOCKS = new Set("AAPL AMC AMD AMZN ANT ASTS BABA BE BMNR CLSK COIN CRCL CRWV GOOGL INTC IREN LUNR MCD META MSFT MSTR MU NVDA OPENAI ORCL PLTR QBTS QQQ RGTI SAMSUNGUSD SGOV SHEIN SKHY SKHYNIXUSD SMCI SNDK SOFI SOXL SPCX SPY TSLA TSM UBER USAR WULF".split(" "));
const COMMODITIES = new Set("XAU XAG SLV USO WTI BRENTOIL NATGAS".split(" "));

async function get<T>(path: string): Promise<T> {
  const response = await fetch(API + path, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Error("Market data is unavailable");
  return response.json() as Promise<T>;
}

export async function readMarkets(): Promise<Market[]> {
  const data = await get<{ order_book_details: Record<string, string | number>[] }>("/orderBookDetails");
  return data.order_book_details
    .filter((m) => m.status === "active")
    .map((m) => {
      const symbol = String(m.symbol);
      const margin = Number(m.min_initial_margin_fraction);
      return {
        id: Number(m.market_id),
        symbol,
        category: (STOCKS.has(symbol) ? "Stocks" : COMMODITIES.has(symbol) ? "Commodities" : "Crypto") as Category,
        price: Number(m.last_trade_price),
        markPrice: Number(m.mark_price),
        indexPrice: Number(m.index_price),
        change: Number(m.daily_price_change),
        high: Number(m.daily_price_high),
        low: Number(m.daily_price_low),
        volume: Number(m.daily_quote_token_volume),
        openInterest: Number(m.open_interest_usd),
        priceDecimals: Number(m.price_decimals),
        maxLeverage: margin > 0 ? Math.floor(10_000 / margin) : 1,
        sizeDecimals: Number(m.size_decimals),
        minBase: Number(m.min_base_amount),
        minQuote: Number(m.min_quote_amount),
        maintenance: Number(m.maintenance_margin_fraction) / 10_000,
      };
    })
    .sort((a, b) => b.volume - a.volume);
}

export const SECONDS: Record<Bar, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };

export async function readCandles(id: number, bar: Bar): Promise<Candle[]> {
  const end = Date.now();
  const data = await get<{ c?: Candle[] }>(`/candles?market_id=${id}&resolution=${bar}&start_timestamp=${end - SECONDS[bar] * 300_000}&end_timestamp=${end}&count_back=300`);
  return data.c ?? [];
}

const STREAM = "wss://api.rh.lighter.xyz/stream?readonly=true";

/** Calls back for every trade on a market as it happens, reconnecting if the stream drops. Returns a stop function. */
export function watchTrades(id: number, onTrade: (price: number, time: number) => void): () => void {
  let socket: WebSocket | null = null;
  let retry = 0;
  let stopped = false;
  const connect = () => {
    socket = new WebSocket(STREAM);
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data as string) as { type: string; trades?: { price: string; timestamp: number }[] };
      if (message.type === "connected") socket?.send(JSON.stringify({ type: "subscribe", channel: `trade/${id}` }));
      else if (message.type === "ping") socket?.send(JSON.stringify({ type: "pong" }));
      else if (message.type === "update/trade") for (const trade of message.trades ?? []) onTrade(Number(trade.price), trade.timestamp);
    };
    socket.onclose = () => {
      if (!stopped) retry = window.setTimeout(connect, 3_000);
    };
  };
  connect();
  return () => {
    stopped = true;
    window.clearTimeout(retry);
    socket?.close();
  };
}

/** Best prices on both sides, with orders at the same price added together. */
export async function readBook(id: number): Promise<{ asks: Level[]; bids: Level[] }> {
  type Order = { price: string; remaining_base_amount: string };
  const data = await get<{ asks: Order[]; bids: Order[] }>(`/orderBookOrders?market_id=${id}&limit=100`);
  const group = (orders: Order[]) => {
    const levels = new Map<number, number>();
    for (const order of orders) levels.set(Number(order.price), (levels.get(Number(order.price)) ?? 0) + Number(order.remaining_base_amount));
    return [...levels].map(([price, size]) => ({ price, size }));
  };
  return {
    asks: group(data.asks).sort((a, b) => a.price - b.price).slice(0, 24),
    bids: group(data.bids).sort((a, b) => b.price - a.price).slice(0, 24),
  };
}

export async function readFunding(): Promise<Map<number, number>> {
  const data = await get<{ funding_rates: { market_id: number; exchange: string; rate: number }[] }>("/funding-rates");
  return new Map(data.funding_rates.filter((r) => r.exchange === "lighter").map((r) => [r.market_id, r.rate]));
}

export type Trade = { id: string; price: number; size: number; time: number; buy: boolean };
export async function readTrades(id: number): Promise<Trade[]> {
  const data = await get<{ trades: { trade_id_str: string; price: string; size: string; timestamp: number; is_maker_ask: boolean }[] }>(`/recentTrades?market_id=${id}&limit=30`);
  // The taker bought when the resting order was a sell.
  return data.trades.map((t) => ({ id: t.trade_id_str, price: Number(t.price), size: Number(t.size), time: t.timestamp, buy: t.is_maker_ask }));
}
