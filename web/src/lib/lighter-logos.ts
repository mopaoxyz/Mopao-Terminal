import type { Market } from "./lighter";

/** Private or non-US companies without a usable ticker logo: use the company's own site icon. */
const DOMAINS: Record<string, string> = { OPENAI: "openai.com", ANT: "anthropic.com", SHEIN: "shein.com", SAMSUNGUSD: "samsung.com" };

/** For pictures saved from a canvas: only hosts that allow cross-origin use. */
export function cardLogoSources({ symbol, category }: Pick<Market, "symbol" | "category">): string[] {
  if (category === "Commodities") return [];
  const ticker = symbol.replace(/^1000/, "");
  if (category === "Stocks") return [`https://financialmodelingprep.com/image-stock/${ticker}.png`, `https://cdn.jsdelivr.net/gh/nvstly/icons@main/ticker_icons/${ticker}.png`];
  return [`https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${ticker.toLowerCase()}.png`];
}

/** Logo addresses to try in order. The caller moves to the next one when an image fails to load. */
export function logoSources(market: Pick<Market, "symbol" | "category">): string[] {
  const { symbol, category } = market;
  if (category === "Commodities") return [];
  const domain = DOMAINS[symbol];
  if (domain) return [`https://www.google.com/s2/favicons?domain=${domain}&sz=128`, `https://icons.duckduckgo.com/ip3/${domain}.ico`];
  // SK Hynix's own site only has a tiny icon.
  if (symbol === "SKHY" || symbol === "SKHYNIXUSD") return ["https://financialmodelingprep.com/image-stock/SKHY.png"];
  const ticker = symbol.replace(/^1000/, "");
  if (category === "Stocks") {
    const parqet = `https://assets.parqet.com/logos/symbol/${ticker}?format=png&size=128`;
    const fmp = `https://financialmodelingprep.com/image-stock/${ticker}.png`;
    // The first source has the wrong mark for SpaceX and none for Circle.
    return symbol === "SPCX" || symbol === "CRCL" ? [fmp, parqet] : [parqet, fmp];
  }
  const coins = `https://app.hyperliquid.xyz/coins/${symbol.startsWith("1000") ? `k${ticker}` : ticker}.svg`;
  return [coins, `https://assets.parqet.com/logos/crypto/${ticker}?format=png&size=128`, `https://assets.coincap.io/assets/icons/${ticker.toLowerCase()}@2x.png`];
}
