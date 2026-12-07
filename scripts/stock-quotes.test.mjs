import test from 'node:test';
import assert from 'node:assert/strict';
import { dexQuotes, quoteKey, refreshQuotes, tokensByChain } from './stock-quotes.mjs';

const address = i => '0x' + String(i).padStart(40, '0');
// 40 tokens on BSC: two batches (30 + 10).
const STOCKS = Array.from({ length: 40 }, (_, i) => ({ ticker: 'T' + i, tokens: [{ chain: '56', address: address(i) }] }));
const json = body => new Response(JSON.stringify(body), { status: 200 });
const down = () => new Response('{}', { status: 429 });

const dexPair = (addr, extra = {}) => ({ baseToken: { address: addr }, priceUsd: '10', priceChange: { h24: 1.5 }, liquidity: { usd: 50000 }, volume: { h24: 900 }, ...extra });
function dexUp(url) {
  const addresses = url.split('/').pop().split(',');
  return json(addresses.map(a => dexPair(a)));
}
function geckoUp(url) {
  const addresses = url.split('/').pop().split('?')[0].split(',');
  return json({
    data: addresses.map(a => ({ id: 'bsc_' + a, attributes: { address: a, price_usd: '11', total_reserve_in_usd: '40000', volume_usd: { h24: '800' } }, relationships: { top_pools: { data: [{ id: 'pool_' + a, type: 'pool' }, { id: 'quote_' + a, type: 'pool' }] } } })),
    included: addresses.flatMap(a => [
      { id: 'pool_' + a, type: 'pool', attributes: { reserve_in_usd: '40000', price_change_percentage: { h24: '-2.5' } }, relationships: { base_token: { data: { id: 'bsc_' + a } } } },
      // Deeper, but the stock is its quote token: its change is another asset's, so it must be ignored.
      { id: 'quote_' + a, type: 'pool', attributes: { reserve_in_usd: '90000', price_change_percentage: { h24: '33' } }, relationships: { base_token: { data: { id: 'bsc_other' } } } },
    ]),
  });
}
const route = ({ dex, gecko }) => async url => (url.includes('dexscreener') ? dex(url) : gecko(url));

test('DexScreener up: every token priced, GeckoTerminal not called', async () => {
  let gecko = 0;
  const result = await refreshQuotes({ stocks: STOCKS, get: route({ dex: dexUp, gecko: url => { gecko++; return geckoUp(url); } }) });
  assert.equal(Object.keys(result.quotes).length, 40);
  assert.equal(gecko, 0);
  assert.deepEqual({ ...result.quotes[quoteKey('56', address(3))], at: 0 }, { price: 10, change: 1.5, liquidity: 50000, volume: 900, at: 0 });
  assert.equal(result.chains['56'], 'live');
});

test('DexScreener down: GeckoTerminal fills price and 24h change from the pool the token is base of', async () => {
  const result = await refreshQuotes({ stocks: STOCKS, get: route({ dex: down, gecko: geckoUp }) });
  assert.equal(Object.keys(result.quotes).length, 40);
  const quote = result.quotes[quoteKey('56', address(35))];
  assert.equal(quote.price, 11);
  assert.equal(quote.change, -2.5);
  assert.equal(quote.stale, undefined);
  assert.equal(result.stats.gecko, 2);
});

test('GeckoTerminal down while DexScreener is up: nothing missing', async () => {
  const result = await refreshQuotes({ stocks: STOCKS, get: route({ dex: dexUp, gecko: down }) });
  assert.equal(Object.keys(result.quotes).length, 40);
  assert.ok(Object.values(result.quotes).every(quote => quote.change === 1.5));
});

test('both down: the last good values stay, flagged stale with their time', async () => {
  const first = await refreshQuotes({ stocks: STOCKS, get: route({ dex: dexUp, gecko: geckoUp }), now: 1_000 });
  const later = await refreshQuotes({ stocks: STOCKS, get: route({ dex: down, gecko: down }), previous: first, now: 61_000 });
  assert.equal(Object.keys(later.quotes).length, 40);
  const quote = later.quotes[quoteKey('56', address(0))];
  assert.equal(quote.price, 10);
  assert.equal(quote.change, 1.5);
  assert.equal(quote.stale, true);
  assert.equal(quote.times.price, 1_000);
  assert.equal(later.chains['56'], 'stale');
  // Still stale a refresh later: the time stays the original one, not the refresh time.
  const again = await refreshQuotes({ stocks: STOCKS, get: route({ dex: down, gecko: down }), previous: later, now: 121_000 });
  assert.equal(again.quotes[quoteKey('56', address(0))].times.price, 1_000);
});

test('both down with nothing older than 12 h: no invented numbers', async () => {
  const first = await refreshQuotes({ stocks: STOCKS, get: route({ dex: dexUp, gecko: geckoUp }), now: 0 });
  const later = await refreshQuotes({ stocks: STOCKS, get: route({ dex: down, gecko: down }), previous: first, now: 13 * 3_600_000 });
  assert.equal(Object.keys(later.quotes).length, 0);
  assert.equal(later.chains['56'], 'down');
});

test('a field DexScreener lacks comes from GeckoTerminal, only for those tokens', async () => {
  const asked = [];
  const dex = url => json(url.split('/').pop().split(',').map(a => dexPair(a, a === address(7) ? { priceChange: {} } : {})));
  const gecko = url => { asked.push(...url.split('/').pop().split('?')[0].split(',')); return geckoUp(url); };
  const result = await refreshQuotes({ stocks: STOCKS, get: route({ dex, gecko }) });
  assert.deepEqual(asked, [address(7)]);
  const quote = result.quotes[quoteKey('56', address(7))];
  assert.equal(quote.price, 10); // DexScreener's price still wins
  assert.equal(quote.change, -2.5);
});

test('a token GeckoTerminal has nothing for is not asked again for 6 h', async () => {
  let asked = 0;
  const dex = url => json(url.split('/').pop().split(',').filter(a => a !== address(1)).map(a => dexPair(a)));
  const gecko = () => { asked++; return json({ data: [], included: [] }); };
  const first = await refreshQuotes({ stocks: STOCKS, get: route({ dex, gecko }), now: 0 });
  await refreshQuotes({ stocks: STOCKS, get: route({ dex, gecko }), previous: first, now: 60_000 });
  assert.equal(asked, 1);
});

test('DexScreener down for many tokens: at most 3 GeckoTerminal calls a refresh, the rest keep their last value', async () => {
  const big = Array.from({ length: 200 }, (_, i) => ({ ticker: 'B' + i, tokens: [{ chain: '56', address: address(i) }] }));
  const first = await refreshQuotes({ stocks: big, get: route({ dex: dexUp, gecko: geckoUp }), now: 0 });
  let gecko = 0;
  const later = await refreshQuotes({ stocks: big, get: route({ dex: down, gecko: url => { gecko++; return geckoUp(url); } }), previous: first, now: 60_000 });
  assert.equal(gecko, 3);
  assert.equal(Object.keys(later.quotes).length, 200);
  assert.equal(Object.values(later.quotes).filter(quote => !quote.stale).length, 90);
});

test('a capped DexScreener answer is asked again in halves so the deepest pair is kept', async () => {
  const many = Array.from({ length: 30 }, (_, i) => address(i));
  const stats = { dex: 0 };
  // Each token has a shallow and a deep pair; the full answer stops at 30 pairs, all shallow.
  const get = async url => {
    const asked = url.split('/').pop().split(',');
    const pairs = asked.flatMap(a => [dexPair(a, { liquidity: { usd: 1000 } }), dexPair(a, { priceUsd: '12', liquidity: { usd: 99000 } })]);
    return json(pairs.length > 30 ? pairs.filter(p => p.liquidity.usd === 1000).slice(0, 30) : pairs);
  };
  const quotes = await dexQuotes('56', many, get, stats);
  assert.ok(many.every(a => quotes[quoteKey('56', a)].liquidity === 99000));
  assert.ok(stats.dex <= 31, `calls ${stats.dex}`);
});

test('registry: calls per refresh stay well under the DexScreener budget when no answer is capped', () => {
  const chains = tokensByChain();
  const calls = Object.values(chains).reduce((sum, list) => sum + Math.ceil(list.length / 30), 0);
  assert.ok(calls <= 40, `calls ${calls}`);
});
