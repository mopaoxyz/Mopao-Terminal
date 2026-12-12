/** Perps market read for Mopao AI: Lighter candles on Robinhood Chain turned into indicators and a conditional long/short setup. */
const API = "https://api.rh.lighter.xyz/api/v1";
const SECONDS = { "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 } as const;
export type PerpsBar = keyof typeof SECONDS;

type Raw = Record<string, string | number>;
type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

async function get<T>(path: string): Promise<T> {
  const response = await fetch(API + path, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Perps market data is unavailable");
  return response.json() as Promise<T>;
}

const ema = (values: number[], period: number) => {
  const k = 2 / (period + 1);
  return values.reduce<number[]>((out, value, i) => (out.push(i === 0 ? value : value * k + out[i - 1] * (1 - k)), out), []);
};

function rsi(closes: number[], period = 14) {
  if (closes.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) gain += d; else loss -= d; }
  gain /= period; loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

function atr(bars: Bar[], period = 14) {
  if (bars.length <= period) return null;
  const ranges = bars.slice(1).map((b, i) => Math.max(b.h - b.l, Math.abs(b.h - bars[i].c), Math.abs(b.l - bars[i].c)));
  let value = ranges.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const r of ranges.slice(period)) value = (value * (period - 1) + r) / period;
  return value;
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));

export interface PerpsAction { symbol: string; side: "long" | "short"; entry: [number, number]; stop: number; tp1: number; tp2: number; maxLeverage: number; interval: PerpsBar }

/** The order card for a LONG or SHORT result. WAIT, odd numbers or a stop on the wrong side give no card. */
export function perpsAction(result: unknown): PerpsAction | null {
  const r = result as { market?: unknown; interval?: unknown; signal?: unknown; trade?: Record<string, unknown> | null } | null;
  const t = r?.trade;
  if (!r || !t || (r.signal !== "LONG" && r.signal !== "SHORT") || typeof r.market !== "string" || !/^[A-Z0-9]{1,20}$/.test(r.market)) return null;
  const entry = t.entryZone, stop = Number(t.stopLoss), tp1 = Number(t.takeProfit1), tp2 = Number(t.takeProfit2), lev = Number(t.suggestedMaxLeverage);
  if (!Array.isArray(entry) || entry.length !== 2 || ![...entry, stop, tp1, tp2, lev].every((n) => Number.isFinite(Number(n)) && Number(n) > 0)) return null;
  const [low, high] = [Number(entry[0]), Number(entry[1])];
  const long = r.signal === "LONG";
  if (long ? !(stop < low && tp1 > high && tp2 > tp1) : !(stop > high && tp1 < low && tp2 < tp1)) return null;
  return { symbol: r.market, side: long ? "long" : "short", entry: [low, high], stop, tp1, tp2, maxLeverage: Math.max(1, Math.min(10, Math.floor(lev))), interval: typeof r.interval === "string" && Object.hasOwn(SECONDS, r.interval) ? r.interval as PerpsBar : "1h" };
}

export async function perpsAnalysisData(symbolInput: string, interval: PerpsBar) {
  const symbol = symbolInput.trim().toUpperCase();
  const details = await get<{ order_book_details: Raw[] }>("/orderBookDetails");
  const market = details.order_book_details.find((m) => m.status === "active" && String(m.symbol).toUpperCase() === symbol);
  if (!market) throw new Error(`No active Perps market named ${symbol}.`);
  const id = Number(market.market_id);
  const end = Date.now();
  const [candles, funding, book] = await Promise.all([
    get<{ c?: Bar[] }>(`/candles?market_id=${id}&resolution=${interval}&start_timestamp=${end - SECONDS[interval] * 300_000}&end_timestamp=${end}&count_back=200`),
    get<{ funding_rates: { market_id: number; exchange: string; rate: number }[] }>("/funding-rates").catch(() => null),
    get<{ asks: { price: string; remaining_base_amount: string }[]; bids: { price: string; remaining_base_amount: string }[] }>(`/orderBookOrders?market_id=${id}&limit=100`).catch(() => null),
  ]);
  const bars = (candles.c ?? []).filter((b) => [b.o, b.h, b.l, b.c].every((n) => Number.isFinite(n) && n > 0)).sort((a, b) => a.t - b.t);
  const price = Number(market.last_trade_price);
  const margin = Number(market.min_initial_margin_fraction);
  const maxLeverage = margin > 0 ? Math.floor(10_000 / margin) : 1;
  const base = {
    source: "Mopao Terminal Perps",
    network: "robinhood",
    market: symbol,
    interval,
    price,
    change24hPct: Number(market.daily_price_change),
    high24h: Number(market.daily_price_high),
    low24h: Number(market.daily_price_low),
    volume24hUsd: Number(market.daily_quote_token_volume),
    openInterestUsd: Number(market.open_interest_usd),
    maxLeverage,
  };
  if (bars.length < 55) return { ...base, signal: "WAIT", reason: "Not enough candle history to read a trend.", trade: null };

  // The last candle is still open: indicators use closed candles only.
  const closed = bars.slice(0, -1);
  const closes = closed.map((b) => b.c);
  const last = closes[closes.length - 1];
  const e20 = ema(closes, 20), e50 = ema(closes, 50);
  const ema20 = e20[e20.length - 1], ema50 = e50[e50.length - 1];
  const rsi14 = rsi(closes);
  const atr14 = atr(closed);
  if (rsi14 == null || atr14 == null) return { ...base, signal: "WAIT", reason: "Indicators could not be computed.", trade: null };

  const recent = closed.slice(-20);
  const swingHigh = Math.max(...recent.map((b) => b.h));
  const swingLow = Math.min(...recent.map((b) => b.l));
  const trend = ema20 > ema50 && last > ema50 ? "up" : ema20 < ema50 && last < ema50 ? "down" : "sideways";
  const slope = (e20[e20.length - 1] / e20[e20.length - 6] - 1) * 100;
  const avgVol = closed.slice(-21, -1).reduce((a, b) => a + b.v, 0) / 20;
  const volumeRatio = avgVol > 0 ? closed[closed.length - 1].v / avgVol : null;
  const rate = funding?.funding_rates.find((r) => r.market_id === id && r.exchange === "lighter")?.rate ?? null;
  let bookImbalance: number | null = null;
  if (book) {
    const near = (orders: typeof book.bids) => orders.filter((o) => Math.abs(Number(o.price) / price - 1) <= 0.005).reduce((s, o) => s + Number(o.remaining_base_amount) * Number(o.price), 0);
    const bid = near(book.bids), ask = near(book.asks);
    if (bid + ask > 0) bookImbalance = (bid - ask) / (bid + ask);
  }

  let signal: "LONG" | "SHORT" | "WAIT" = "WAIT";
  let reason = "Trend is sideways, so there is no clean edge. Wait for a break of the range.";
  if (trend === "up" && rsi14 < 72) { signal = "LONG"; reason = rsi14 > 62 ? "Uptrend, but momentum is stretched: only a pullback entry makes sense." : "Uptrend with room left: EMA20 above EMA50 and price above EMA50."; }
  else if (trend === "down" && rsi14 > 28) { signal = "SHORT"; reason = rsi14 < 38 ? "Downtrend, but already weak: only a bounce entry makes sense." : "Downtrend with room left: EMA20 below EMA50 and price below EMA50."; }
  else if (trend === "up") reason = "Uptrend, but RSI is overbought. Chasing here is poor risk, wait for a reset.";
  else if (trend === "down") reason = "Downtrend, but RSI is oversold. Shorting here risks a sharp bounce, wait for a reset.";

  let trade: Record<string, unknown> | null = null;
  if (signal !== "WAIT") {
    const long = signal === "LONG";
    const near = long ? Math.min(last, ema20 + 0.25 * atr14) : Math.max(last, ema20 - 0.25 * atr14);
    const entryA = near, entryB = long ? near - 0.5 * atr14 : near + 0.5 * atr14;
    const entryLow = Math.min(entryA, entryB), entryHigh = Math.max(entryA, entryB);
    const mid = (entryLow + entryHigh) / 2;
    // Stop sits one ATR beyond the zone, moved out to the recent swing when that swing is within 2.5 ATR.
    const swingStop = long ? swingLow - 0.25 * atr14 : swingHigh + 0.25 * atr14;
    const atrStop = long ? entryLow - atr14 : entryHigh + atr14;
    const swingUsable = Math.abs(swingStop - (long ? entryLow : entryHigh)) <= 2.5 * atr14;
    const stop = long ? Math.min(atrStop, swingUsable ? swingStop : atrStop) : Math.max(atrStop, swingUsable ? swingStop : atrStop);
    const risk = Math.abs(mid - stop);
    const stopPct = risk / mid;
    const leverage = Math.max(1, Math.min(maxLeverage, 10, Math.floor(0.5 / stopPct)));
    const digits = Math.max(0, Number(market.price_decimals));
    const tp = (r: number) => round(long ? mid + risk * r : mid - risk * r, digits);
    trade = {
      side: signal,
      entryZone: [round(entryLow, digits), round(entryHigh, digits)],
      stopLoss: round(stop, digits),
      stopDistancePct: round(stopPct * 100, 2),
      takeProfit1: tp(1.5),
      takeProfit2: tp(3),
      riskReward: "1:1.5 and 1:3 measured from the middle of the entry zone",
      suggestedMaxLeverage: leverage,
      leverageNote: "Sized so a stop-out costs about half the distance to liquidation. Lower is safer.",
      observedReference: { swingHigh20: round(swingHigh, digits), swingLow20: round(swingLow, digits) },
      triggerNote: long ? "Valid only while price holds above the stop. Skip if price closes below EMA50 first." : "Valid only while price stays below the stop. Skip if price closes above EMA50 first.",
    };
  }
  return {
    ...base,
    signal,
    reason,
    openInPerps: signal === "WAIT" ? null : `/perps?market=${encodeURIComponent(symbol)}&side=${signal.toLowerCase()}`,
    indicators: {
      trend, ema20: round(ema20, 6), ema50: round(ema50, 6), ema20SlopePct5Candles: round(slope, 3),
      rsi14: round(rsi14, 1), atr14: round(atr14, 6), atrPct: round((atr14 / last) * 100, 2),
      lastClose: last, lastCloseAt: new Date(closed[closed.length - 1].t).toISOString(),
      volumeVsAvg20: volumeRatio == null ? null : round(volumeRatio, 2),
    },
    fundingRatePerHour: rate,
    orderBookImbalanceWithin0_5pct: bookImbalance == null ? null : round(bookImbalance, 2),
    trade,
    context: "Indicators use closed candles only. Levels are conditional and mechanical (EMA, RSI, ATR), not a guarantee. Funding is paid or received every hour on open positions. Order book imbalance is positive when bids are heavier.",
  };
}

/** Any bar size a person might type ("15", "30m", "2h", "1w", "4 hours") becomes the nearest one the Perps feed has. */
export function normalizeBar(input: string | undefined): PerpsBar {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)?\s*$/i.exec(input ?? "");
  if (!match) return "1h";
  const unit = (match[2] ?? "m").toLowerCase()[0];
  const minutes = Number(match[1]) * (unit === "h" ? 60 : unit === "d" ? 1440 : unit === "w" ? 10080 : 1);
  if (!(minutes > 0)) return "1h";
  let best: PerpsBar = "1h", gap = Infinity;
  for (const [bar, seconds] of Object.entries(SECONDS)) {
    const distance = Math.abs(Math.log(minutes / (seconds / 60)));
    if (distance < gap) { gap = distance; best = bar as PerpsBar; }
  }
  return best;
}

/** True when the question is about leveraged Perps trading, or asks for a chart read of a market that Perps lists (stocks, crypto, gold). */
export function isPerpsQuestion(text: string) {
  if (/\bperps?\b|perpetual|futures?\b|leverage|\blev\b|\blong\b|\bshort\b|\bx\d{1,3}\b|\bliquidat/i.test(text)) return true;
  // A contract address means a token scan, not a Perps market.
  if (/0x[a-fA-F0-9]{40}|\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/.test(text)) return false;
  const wantsRead = /\b(analy[sz]e|analisa|analisis|setup|entry|stop ?loss|take ?profit|targets?|support|resistance|trend|chart|candles?|ohlcv|timeframe|tf)\b/i.test(text);
  const hasBar = /\b\d{1,2}\s?(m|min|h|hr|hour|d|day|w)\b|\b(1h|4h|15m|5m|1d)\b|\b(hourly|daily|weekly)\b/i.test(text);
  return wantsRead && (hasBar || /\bchart\b|candles?/i.test(text));
}

/** Off in production until the Perps AI is announced; on in local preview. Set PERPS_AI=1 to turn it on. */
export const perpsAiEnabled = () => process.env.NODE_ENV !== "production" || process.env.PERPS_AI === "1";
