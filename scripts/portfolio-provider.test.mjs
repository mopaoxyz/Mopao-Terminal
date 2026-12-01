import test from 'node:test';
import assert from 'node:assert/strict';
import {aggregateDailyPnl, normalizePosition, validatePortfolioWallet, portfolioSnapshot, portfolioHistory} from './portfolio-provider.mjs';

test('partial sells preserve remaining unrealized profit; a closed position has none', () => {
  const partial = normalizePosition({tokenBalanceAmount: '50', buyTxVolume: '100', sellTxVolume: '70', realizedPnlUsd: '20', unrealizedPnlUsd: '-5', totalPnlUsd: '15', sellTxCount: '1'}, '501');
  assert.equal(partial.closed, false); assert.equal(partial.realized, 20); assert.equal(partial.unrealized, -5);
  const closed = normalizePosition({tokenBalanceAmount: '0', sellTxCount: '2', unrealizedPnlUsd: 'SELL_ALL', realizedPnlUsd: '-12'}, '56');
  assert.equal(closed.closed, true); assert.equal(closed.unrealized, 0); assert.equal(closed.realized, -12);
  assert.equal(normalizePosition({}, '501').unrealized, null);
});
test('daily PnL counts sells only, with local day boundaries and negative days', () => {
  const begin = Date.parse('2026-11-01T00:00:00+07:00'), end = Date.parse('2026-12-01T00:00:00+07:00');
  const rows = [
    {type: '1', pnlUsd: '1000', time: String(begin + 1000)}, // buying is not realized income
    {type: '3', pnlUsd: '5000', time: String(begin + 2000)}, // deposit is not profit
    {type: '2', pnlUsd: '15', time: String(Date.parse('2026-11-01T18:30:00Z'))},
    {type: '2', pnlUsd: '-4', time: String(Date.parse('2026-11-02T01:00:00Z'))},
  ];
  const result = aggregateDailyPnl(rows, begin, end, 'Asia/Jakarta', true, Date.parse('2026-11-03T12:00:00Z'));
  assert.equal(result.realized, 11);
  assert.deepEqual(result.daily.map(d => d.pnl), [0, 11, 0]);
  assert.equal(result.daily[1].date, '2026-11-02');
});
test('missing sell cost basis and truncated pagination never produce a zero-profit total', () => {
  const begin = Date.parse('2026-11-01T00:00:00Z'), end = begin + 86400000;
  const unknown = aggregateDailyPnl([{type: '2', pnlUsd: '', time: String(begin + 1000)}], begin, end, 'UTC', true, end);
  assert.equal(unknown.complete, false); assert.equal(unknown.realized, null); assert.equal(unknown.daily[0].pnl, null);
  const partial = aggregateDailyPnl([{type: '2', pnlUsd: '20', time: String(begin + 1000)}], begin, end, 'UTC', false, end);
  assert.equal(partial.realized, null); assert.equal(partial.daily[0].pnl, null);
});
test('wallet and network validation rejects accidental cross-chain identity', () => {
  const evm = '0x' + '1'.repeat(40), sol = '38ZvtEVrcG7Wbmm1g7N1Nnn4xDrjFRLdZZbwNegNcZqB';
  assert.doesNotThrow(() => validatePortfolioWallet('56', evm));
  assert.doesNotThrow(() => validatePortfolioWallet('501', sol));
  assert.throws(() => validatePortfolioWallet('501', evm));
  assert.doesNotThrow(() => validatePortfolioWallet('1', evm));
  assert.doesNotThrow(() => validatePortfolioWallet('8453', evm));
  assert.doesNotThrow(() => validatePortfolioWallet('4663', evm));
  assert.throws(() => validatePortfolioWallet('0', evm));
});
test('snapshot paginates, sums actual PnL, values all assets, and does not cache across wallets', async () => {
  const original = globalThis.fetch;
  const originalSecret = process.env.OKX_SECRET_KEY;
  process.env.OKX_SECRET_KEY = 'test-only';
  let requests = 0;
  globalThis.fetch = async url => {
    requests++;
    const u = new URL(url);
    let data;
    if (u.pathname.endsWith('/supported/chain')) data = [{chainIndex: '56'}];
    else if (u.pathname.includes('/balance/')) data = [{tokenAssets: [{chainIndex: '56', tokenContractAddress: '0x' + 'a'.repeat(40), symbol: 'TOKEN', balance: '2', tokenPrice: '3'}]}];
    else data = u.searchParams.has('cursor') ? {cursor: '', pnlList: [{tokenContractAddress: 'B', tokenBalanceAmount: '0', unrealizedPnlUsd: 'SELL_ALL', realizedPnlUsd: '-5', buyTxCount: '1', sellTxCount: '1'}]} : {cursor: 'page2', pnlList: [{tokenContractAddress: 'A', tokenBalanceAmount: '2', unrealizedPnlUsd: '6', realizedPnlUsd: '10', buyTxCount: '1', sellTxCount: '1'}]};
    return new Response(JSON.stringify({code: '0', data}), {status: 200});
  };
  try {
    const wallet = '0x' + '2'.repeat(40), result = await portfolioSnapshot('56', wallet);
    assert.equal(result.totalValue, 6); assert.equal(result.positions.length, 2);
    assert.equal(result.summary.realized, 5); assert.equal(result.summary.unrealized, 6);
    assert.equal(result.summary.transactions, 4); assert.equal(result.summary.winRate, 0);
    const count = requests; await portfolioSnapshot('56', wallet); assert.equal(requests, count);
    await portfolioSnapshot('56', '0x' + '3'.repeat(40)); assert.ok(requests > count);
    globalThis.fetch = async () => new Response(JSON.stringify({code: '50011'}), {status: 429});
    const unavailable = await portfolioSnapshot('56', '0x' + '4'.repeat(40));
    // OKX and every on-chain fallback down: balances stay unknown (never zero); PnL falls back to the
    // Mopao trade ledger, which is empty for this wallet (no invented positions).
    assert.equal(unavailable.assets, null); assert.deepEqual(unavailable.positions, []); assert.equal(unavailable.sources.positions, 'mopao');
    assert.equal(unavailable.totalValue, null); assert.deepEqual(unavailable.errors, ['Asset balances are temporarily unavailable.']);
    await assert.rejects(portfolioHistory('56', wallet, 0, 100 * 86400000, 'UTC'));
  } finally {globalThis.fetch = original; if (originalSecret === undefined) delete process.env.OKX_SECRET_KEY; else process.env.OKX_SECRET_KEY = originalSecret;}
});

test('a slow PnL load is abandoned for this response but keeps running',async()=>{
 const {within}=await import('./portfolio-provider.mjs');
 let finished=false;const slow=new Promise(resolve=>setTimeout(()=>{finished=true;resolve('rows');},60));
 await assert.rejects(within(slow,10,'PnL'),/still loading/);
 assert.equal(await slow,'rows');assert.equal(finished,true);
 assert.equal(await within(Promise.resolve('fast'),10,'PnL'),'fast');
});
