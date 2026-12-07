import { stockPreview, stockHistory } from "../services/stocks-preview.js";
import { poolPriceEvidence } from "./pool-analysis.js";

export const stockAnalysisEnabled = () => process.env.NODE_ENV !== "production" || process.env.STOCK_ENABLED === "1";
export function isStockQuestion(text: string) {
  return /\bCOIN\b/.test(text) || /\bstocks?\b|tokenized equit|saham|\bNVDA\b|\bAAPL\b|\bMSFT\b|\bAMZN\b|\bTSLA\b|\bGOOGL\b|\bMETA\b|\bAMD\b|\bNFLX\b|Alphabet|Google|Netflix|Coinbase|NVIDIA|Microsoft|Tesla/i.test(text);
}
export function stockCandleEvidence(candles: Array<{time:number;open:number;high:number;low:number;close:number;volume:number}>) {
  return poolPriceEvidence(candles.map(c=>({...c,time:new Date(c.time).toISOString()})), "USD");
}
export async function stockAnalysisData(symbol: string, interval: string) {
  if (!stockAnalysisEnabled()) throw new Error("Stock analysis is not enabled.");
  const directory = await stockPreview() as {stocks:Array<{symbol:string;address:string;bid:number|null;ask:number|null;generatedAt:string;underlyingVolume:number|null}>};
  const stock = directory.stocks.find(s=>s.symbol===symbol);
  if(!stock) throw new Error("Choose a verified Stock Token: NVDA, AAPL, MSFT, AMZN, TSLA, GOOGL, META, AMD, NFLX or COIN.");
  const spread = stock.bid!=null&&stock.ask!=null ? stock.ask-stock.bid : null;
  let history: unknown;
  try {
    const h = await stockHistory(symbol,interval) as {poolAddress:string;updatedAt:string;candles:Array<{time:number;open:number;high:number;low:number;close:number;volume:number}>};
    history={poolAddress:h.poolAddress, interval, retrievedAt:h.updatedAt, evidence:stockCandleEvidence(h.candles)};
  } catch { history={available:false,message:"Verified onchain candles are unavailable. Do not invent numeric entry, target or stop levels."}; }
  return {source:"MOPAO Stock Market",network:"robinhood",chainId:4663,stock,spreadUsd:spread,history,
    context:"Bid/ask are official Stock Token reference quotes, not executable swap quotes. underlyingVolume is underlying share volume, not onchain volume. Candle timestamps are observation times; retrievedAt is retrieval time. No current pool liquidity or trade-specific price impact is supplied. Token exposure is not direct share ownership. No news, earnings or fundamentals feed is supplied."};
}
