// Headlines about one registry stock, from public RSS feeds. Only the headline, publisher, time and link are passed on.
import stockRegistry from '../shared/stock-registry.json' with { type: 'json' };

const STOCKS = new Map(stockRegistry.map(stock => [stock.ticker, stock]));
const TTL = 10 * 60 * 1000;
const MAX_AGE = 30 * 86400000;
const LIMIT = 10;
const cache = new Map();

const feeds = stock => [
  ['Yahoo Finance', `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(stock.ticker)}&region=US&lang=en-US`],
  ['Google News', `https://news.google.com/rss/search?q=${encodeURIComponent(`"${stock.name}" OR ${stock.ticker} stock when:7d`)}&hl=en-US&gl=US&ceid=US:en`],
  ['Nasdaq', `https://www.nasdaq.com/feed/rssoutbound?symbol=${encodeURIComponent(stock.ticker)}`],
];

const decode = value => value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
const tag = (item, name) => decode(item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Items of one RSS document. `fallback` names the publisher when the feed does not. */
export function parseFeed(xml, fallback) {
  return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/g)].map(([item]) => {
    const source = tag(item, 'source') || fallback;
    let title = tag(item, 'title');
    if (title.endsWith(` - ${source}`)) title = title.slice(0, -source.length - 3);
    return { title, source, url: tag(item, 'link'), time: Date.parse(tag(item, 'pubDate')) };
  }).filter(news => news.title && news.url.startsWith('https://') && Number.isFinite(news.time));
}

/** Recent headlines that really name the company, newest first, one per story. */
export function pickNews(items, stock, now = Date.now()) {
  const first = stock.name.split(/\s+/)[0];
  const about = new RegExp(`\\b(${escape(stock.ticker)}${first.length > 2 ? `|${escape(first)}` : ''})\\b`, 'i');
  const seen = new Set();
  // Quote and option-chain pages come through the search feeds but are not news.
  return items.filter(news => now - news.time < MAX_AGE && about.test(news.title) && !/Stock Price, News|Quote & History/i.test(news.title))
    .sort((a, b) => b.time - a.time)
    .filter(news => { const key = news.title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 60); return !seen.has(key) && seen.add(key); })
    .slice(0, LIMIT);
}

/** Null for a ticker that is not in the registry, so this can never be used to fetch arbitrary searches. */
export async function stockNews(ticker, get = fetch) {
  const stock = STOCKS.get(String(ticker ?? '').toUpperCase());
  if (!stock) return null;
  const hit = cache.get(stock.ticker);
  if (hit && Date.now() - hit.at < TTL) return hit.items;
  const results = await Promise.allSettled(feeds(stock).map(async ([source, url]) => {
    const response = await get(url, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; news-reader)' } });
    if (!response.ok) throw new Error(`${source} ${response.status}`);
    return parseFeed(await response.text(), source);
  }));
  const found = results.flatMap(result => (result.status === 'fulfilled' ? result.value : []));
  if (results.every(result => result.status === 'rejected')) {
    if (hit) return hit.items;
    throw new Error('News is unavailable right now.');
  }
  const items = pickNews(found, stock);
  cache.set(stock.ticker, { at: Date.now(), items });
  return items;
}
