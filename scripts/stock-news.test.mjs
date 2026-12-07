import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, pickNews, stockNews } from './stock-news.mjs';

const item = (title, date, link = 'https://example.com/a', source = '') =>
  `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate>${source ? `<source url="https://example.com">${source}</source>` : ''}</item>`;

test('parses publisher, strips its suffix and drops unsafe links', () => {
  const xml = item('NVIDIA &amp; friends - Reuters', 'Mon, 30 Nov 2026 10:00:00 GMT', 'https://example.com/a', 'Reuters')
    + item('NVIDIA bad link', 'Mon, 30 Nov 2026 10:00:00 GMT', 'javascript:alert(1)');
  assert.deepEqual(parseFeed(xml, 'Feed').map(n => [n.title, n.source]), [['NVIDIA & friends', 'Reuters']]);
});

test('keeps recent headlines that name the stock, once each', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const news = (title, days) => ({ title, source: 's', url: 'https://example.com', time: now - days * 86400000 });
  const picked = pickNews([news('Nvidia rises', 2), news('NVIDIA rises!', 1), news('Oil falls', 1), news('NVDA old story', 45)], { ticker: 'NVDA', name: 'NVIDIA' }, now);
  assert.deepEqual(picked.map(n => n.title), ['NVIDIA rises!']);
});

test('only registry tickers are looked up', async () => {
  assert.equal(await stockNews('NOTASTOCK', () => assert.fail('must not fetch')), null);
});
