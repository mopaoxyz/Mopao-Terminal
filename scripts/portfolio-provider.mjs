import {createHmac} from 'node:crypto';
import networks from '../web/src/lib/portfolio-networks.json' with {type: 'json'};
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {fallbackAssets} from './portfolio-fallback.mjs';
import {ledgerEntries, ledgerPositions, ledgerHistory} from './trade-ledger.mjs';

const cache = new Map();
const number = value => value === null || value === undefined || value === '' || typeof value === 'boolean' || !Number.isFinite(Number(value)) ? null : Number(value);
const keyFor = (chain, address) => chain !== '501' ? address.toLowerCase() : address;
export function validatePortfolioWallet(chain, wallet) {
  const network = networks.find(n => n.id === chain);
  if (!network || !(network.kind === 'evm' ? /^0x[a-fA-F0-9]{40}$/ : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(wallet)) throw new Error('Invalid portfolio wallet.');
}
export async function portfolioNetworks() {
  return cached('networks', 3600000, async () => {
    const results = await Promise.allSettled([
      okxPortfolioRequest('/api/v6/dex/balance/supported/chain', {}),
      okxPortfolioRequest('/api/v6/dex/market/portfolio/supported/chain', {}),
    ]);
    const balances = results[0].status === 'fulfilled' ? results[0].value : null;
    const pnl = results[1].status === 'fulfilled' ? results[1].value : null;
    return networks.map(network => {
      const balanceChain = balances?.find(n => String(n.chainIndex) === network.id);
      const pnlChain = pnl?.find(n => String(n.chainIndex) === network.id);
      return {...network, logo: network.logo || pnlChain?.chainLogo || balanceChain?.logoUrl || null, balanceSupported: balances ? Boolean(balanceChain) : null, pnlSupported: pnl ? Boolean(pnlChain) : null};
    });
  });
}
async function cached(key, ttl, load) {
  const existing = cache.get(key);
  if (existing && Date.now() - existing.time < ttl) return existing.promise;
  const entry = {time: Date.now(), promise: load()};
  cache.set(key, entry);
  if (cache.size > 250) cache.delete(cache.keys().next().value);
  entry.promise.catch(() => {if (cache.get(key) === entry) cache.delete(key);});
  return entry.promise;
}
const object = data => Array.isArray(data) ? data[0] || {} : data || {};

/** Gives up waiting, not working: the caller moves on while `promise` keeps running for the next request. */
export function within(promise, ms, label) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' is still loading.')), ms); })]).finally(() => clearTimeout(timer));
}
// PnL history pages can take a minute or more; balances must not wait for them.
const PNL_WAIT_MS = 4000, PNL_KEEP_MS = 180000;

/** A missing page never becomes a zero balance or a fabricated zero-profit history. */
async function pages(route, params, field) {
  const rows = [], seen = new Set();
  let cursor;
  for (let page = 0; page < 10; page++) {
    const data = object(await okxPortfolioRequest(route, {...params, limit: '100', ...(cursor ? {cursor} : {})}));
    if (!Array.isArray(data[field])) throw new Error('Unexpected portfolio response.');
    rows.push(...data[field]);
    const next = data.cursor;
    if (!next || next === '0' || data[field].length === 0) return {rows, complete: true};
    if (seen.has(next)) return {rows, complete: false};
    seen.add(next); cursor = next;
  }
  return {rows, complete: false};
}

export function normalizePosition(row, chain) {
  const balance = number(row.tokenBalanceAmount);
  const closed = row.unrealizedPnlUsd === 'SELL_ALL' || (balance === 0 && number(row.sellTxCount) > 0);
  return {
    address: String(row.tokenContractAddress || ''), symbol: String(row.tokenSymbol || 'Token'),
    chain, balance, value: number(row.tokenBalanceUsd),
    bought: number(row.buyTxVolume), sold: number(row.sellTxVolume),
    realized: number(row.realizedPnlUsd), unrealized: closed ? 0 : number(row.unrealizedPnlUsd),
    pnl: number(row.totalPnlUsd), pnlPercent: number(row.totalPnlPercent),
    buyCount: number(row.buyTxCount), sellCount: number(row.sellTxCount), closed,
    lastActive: number(row.lastActiveTimestamp),
  };
}
const sumKnown = (rows, field) => rows.every(r => r[field] !== null) ? rows.reduce((sum, r) => sum + r[field], 0) : null;

// lite = balances only: skips the quota-limited OKX PnL endpoint (Quick Buy only needs native price + balance).
// ---- Last good snapshot per wallet (disk): shown with its age when every source fails ----------
const LAST_FILE = join(process.cwd(), '.cache', 'portfolio-last.json');
let lastGood = {};
try { lastGood = JSON.parse(readFileSync(LAST_FILE, 'utf8')) || {}; } catch { /* first run */ }
let lastTimer = null;
function remember(snapshot) {
  const key = `${snapshot.chain}:${keyFor(snapshot.chain, snapshot.wallet)}`, old = lastGood[key];
  // Keep the richer snapshot: a balances-only result never overwrites stored positions.
  lastGood[key] = {...snapshot, positions: snapshot.positions ?? old?.positions ?? null, summary: snapshot.summary ?? old?.summary ?? null};
  const keys = Object.keys(lastGood);
  if (keys.length > 300) delete lastGood[keys[0]];
  clearTimeout(lastTimer);
  lastTimer = setTimeout(() => { try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(LAST_FILE + '.tmp', JSON.stringify(lastGood)); renameSync(LAST_FILE + '.tmp', LAST_FILE); } catch { /* next save retries */ } }, 1000);
}
const lastSnapshot = (chain, wallet) => lastGood[`${chain}:${keyFor(chain, wallet)}`] || null;

/** Balances: OKX first, else on-chain reads. Positions/PnL: OKX first, else the Mopao trade ledger.
 *  If nothing at all can be read, the last good snapshot is returned with stale=true (never an empty screen). */
export async function portfolioSnapshot(chain, wallet, {lite = false} = {}) {
  validatePortfolioWallet(chain, wallet);
  return cached(`snapshot:${chain}:${wallet}:${lite ? 'lite' : 'full'}`, 5000, async () => {
    const okx = await okxSnapshot(chain, wallet, lite).catch(() => ({chain, wallet, asOf: Date.now(), assets: null, positions: null, complete: false, errors: [], summary: null, totalValue: null}));
    const last = lastSnapshot(chain, wallet), sources = {assets: okx.assets ? 'okx' : null, positions: okx.positions ? 'okx' : null};
    let {assets, positions, complete, summary} = okx;
    const notes = [];
    // Tokens this wallet is known to hold: Mopao trades, what was seen before, positions, and MOPAO itself.
    const known = [...new Set([...ledgerEntries(chain, wallet).map(e => e.token), ...(last?.assets || []).filter(x => !x.native).map(x => x.address),
      ...[...(positions || []), ...(last?.positions || [])].map(p => p.address), ...(chain === '4663' ? ['0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096'] : [])].filter(Boolean))];
    if (!assets) {
      const result = await fallbackAssets(chain, wallet, known).catch(() => null);
      if (result) {
        assets = result.assets; sources.assets = 'rpc';
        if (!result.complete) notes.push('Balances read on-chain for tokens Mopao already knows in this wallet; other tokens may be missing.');
      }
    } else if (chain !== '501') {
      // The indexer sometimes answers with only part of the wallet, so ask the chain about every known token it left out.
      const listed = new Set(assets.map(x => keyFor(chain, x.address)));
      const missing = known.filter(address => !listed.has(keyFor(chain, address))).slice(0, 25);
      if (missing.length) {
        const wanted = new Set(missing.map(address => keyFor(chain, address)));
        const result = await fallbackAssets(chain, wallet, missing).catch(() => null);
        const found = (result?.assets || []).filter(x => !x.native && wanted.has(keyFor(chain, x.address)) && Number(x.balance) > 0);
        if (found.length) { assets = [...assets, ...found]; sources.assets = 'okx+rpc'; }
      }
    }
    // An indexer that answers with an empty or partial list must not hide trades made in Mopao.
    const indexed = new Set((positions || []).map(p => keyFor(chain, p.address)));
    const unlisted = !lite && positions && ledgerEntries(chain, wallet).some(e => !indexed.has(keyFor(chain, e.token)));
    if (!lite && (!positions || unlisted)) {
      const price = address => assets?.find(a => !a.native && keyFor(chain, a.address) === keyFor(chain, address))?.price ?? null;
      const balance = address => { const a = assets?.find(x => !x.native && keyFor(chain, x.address) === keyFor(chain, address)); return assets ? a ? Number(a.balance) : 0 : null; };
      const symbol = address => assets?.find(a => keyFor(chain, a.address) === keyFor(chain, address))?.symbol || last?.positions?.find(p => keyFor(chain, p.address) === keyFor(chain, address))?.symbol;
      const own = ledgerPositions(chain, wallet, price, balance, symbol).filter(p => !indexed.has(keyFor(chain, p.address)));
      sources.positions = positions ? 'okx+mopao' : 'mopao'; complete = positions ? complete : true;
      positions = [...(positions || []), ...own];
      const closed = positions.filter(p => p.closed);
      summary = {realized: sumKnown(positions, 'realized'), unrealized: sumKnown(positions, 'unrealized'), tokensTraded: positions.length,
        transactions: positions.every(p => p.buyCount !== null && p.sellCount !== null) ? positions.reduce((n, p) => n + p.buyCount + p.sellCount, 0) : null,
        winRate: closed.length && closed.every(p => p.realized !== null) ? closed.filter(p => p.realized > 0).length / closed.length * 100 : null};
      notes.push('PnL covers trades made in Mopao; tokens traded elsewhere show balance only.');
    }
    if (!assets && last) return {...last, stale: true, sources: {assets: 'cache', positions: last.positions ? 'cache' : null}, errors: ['Live balances are unavailable. Showing the last saved portfolio.']};
    const errors = assets ? (lite ? [] : okx.errors.filter(e => !/Asset balances|Position and PnL|PnL indexing/.test(e))) : ['Asset balances are temporarily unavailable.'];
    const snapshot = {chain, wallet, asOf: Date.now(), assets, positions: lite ? okx.positions : positions, complete, errors, notes, sources,
      summary: lite ? okx.summary : summary, totalValue: assets ? sumKnown(assets, 'value') : null};
    if (assets) remember(snapshot);
    return snapshot;
  });
}

async function okxSnapshot(chain, wallet, lite) {
  {
    const network = (await portfolioNetworks()).find(n => n.id === chain);
    const results = await Promise.allSettled([
      network.balanceSupported === false ? Promise.reject(new Error('Unsupported balances')) : okxPortfolioRequest('/api/v6/dex/balance/all-token-balances-by-address', {address: wallet, chains: chain}),
      lite ? Promise.resolve(null) : network.pnlSupported === false ? Promise.reject(new Error('Unsupported PnL')) : within(cached(`pnl:${chain}:${wallet}`, PNL_KEEP_MS, () => pages('/api/v6/dex/market/portfolio/recent-pnl', {chainIndex: chain, walletAddress: wallet}, 'pnlList')), PNL_WAIT_MS, 'PnL'),
    ]);
    const [assetResult, positionResult] = results;
    const errors = [];
    let assets = null, positions = null, complete = false;
    if (assetResult.status === 'fulfilled') {
      const data = assetResult.value;
      if (Array.isArray(data)) {
        assets = data.flatMap(group => group.tokenAssets || []).filter(row => String(row.chainIndex) === chain && number(row.balance) > 0).map(row => {
          const price = number(row.tokenPrice), balance = number(row.balance);
          const address = String(row.tokenContractAddress || '');
          const native = !address || /^0x(e{40}|0{40})$/i.test(address) || chain === '501' && (address === '11111111111111111111111111111111' || address === 'So11111111111111111111111111111111111111112' && row.symbol === 'SOL');
          return {address, chain, native, symbol: String(row.symbol || 'Token'), balance: String(row.balance), price, value: price === null ? null : price * balance, risk: row.isRiskToken === true};
        });
      } else errors.push('Asset balances are temporarily unavailable.');
    } else errors.push('Asset balances are temporarily unavailable.');
    if (positionResult.status === 'fulfilled' && positionResult.value) {
      const result = positionResult.value;
      const dedup = new Map(result.rows.map(row => [keyFor(chain, String(row.tokenContractAddress)), row]));
      positions = [...dedup.values()].map(row => normalizePosition(row, chain)); complete = result.complete;
    } else if (!lite) errors.push(network.pnlSupported === false ? 'PnL indexing is not available on this network yet.' : 'Position and PnL data are temporarily unavailable.');
    const closed = positions?.filter(p => p.closed) || [];
    return {
      chain, wallet, asOf: Date.now(), assets, positions, complete, errors,
      summary: positions && complete ? {
        realized: sumKnown(positions, 'realized'), unrealized: sumKnown(positions, 'unrealized'),
        tokensTraded: positions.length,
        transactions: positions.every(p => p.buyCount !== null && p.sellCount !== null) ? positions.reduce((n, p) => n + p.buyCount + p.sellCount, 0) : null,
        winRate: closed.length && closed.every(p => p.realized !== null) ? closed.filter(p => p.realized > 0).length / closed.length * 100 : null,
      } : null,
      totalValue: assets ? sumKnown(assets, 'value') : null,
    };
  }
}

export function aggregateDailyPnl(rows, begin, end, timeZone, complete, now = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'});
  const dateKey = time => {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(time)).map(p => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const daily = new Map();
  // Iterate at sub-day intervals to include every local date, including DST days.
  for (let time = begin; time < Math.min(end, now + 1); time += 6 * 3600000) daily.set(dateKey(time), complete ? 0 : null);
  const seen = new Set(); let unknown = false;
  for (const row of rows) {
    const time = number(row.time);
    if (String(row.type) !== '2' || time === null || time < begin || time >= end) continue;
    const identity = row.txHash ? `${row.txHash}:${row.tokenContractAddress}:${row.amount}` : null;
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    const day = dateKey(time), pnl = number(row.pnlUsd);
    if (pnl === null) {daily.set(day, null); unknown = true;}
    else if (daily.get(day) !== null) daily.set(day, (daily.get(day) || 0) + pnl);
  }
  const values = [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, pnl]) => ({date, pnl}));
  return {daily: values, complete: complete && !unknown, realized: complete && !unknown ? values.reduce((sum, day) => sum + (day.pnl || 0), 0) : null};
}

export async function portfolioHistory(chain, wallet, begin, end, timeZone) {
  validatePortfolioWallet(chain, wallet);
  if (!Number.isInteger(begin) || !Number.isInteger(end) || begin < 0 || end <= begin || end - begin > 94 * 86400000) throw new Error('Invalid history date range.');
  new Intl.DateTimeFormat('en-US', {timeZone});
  if (begin > Date.now()) return {chain, wallet, begin, end, timeZone, asOf: Date.now(), daily: [], complete: true, realized: null};
  return cached(`history:${chain}:${wallet}:${begin}:${end}:${timeZone}`, 10000, async () => {
    const okx = await okxHistory(chain, wallet, begin, end, timeZone).catch(() => null);
    // No realized value from the indexer on any day: Mopao's own sells are the better record.
    if (okx && (okx.daily.some(d => d.pnl) || !ledgerEntries(chain, wallet).length)) return okx;
    return {chain, wallet, begin, end, timeZone, asOf: Date.now(), ...ledgerHistory(chain, wallet, begin, end, timeZone)};
  });
}
async function okxHistory(chain, wallet, begin, end, timeZone) {
  {
    const {rows, complete} = await pages('/api/v6/dex/market/portfolio/dex-history', {chainIndex: chain, walletAddress: wallet, begin: String(begin), end: String(Math.min(end - 1, Date.now())), type: '1,2'}, 'transactionList');
    return {chain, wallet, begin, end, timeZone, asOf: Date.now(), ...aggregateDailyPnl(rows, begin, end, timeZone, complete), source: 'okx'};
  }
}

// Quota/outage (e.g. HTTP 402): skip OKX for a while so the on-chain fallback answers fast.
// Paused per endpoint: balances kept working while the PnL endpoints returned 402.
const okxPauses = new Map();
export async function okxPortfolioRequest(route, params) {
  const okxPause = okxPauses.get(route) || okxPauses.set(route, {until: 0, backoff: 0}).get(route);
  if (Date.now() < okxPause.until) throw Object.assign(new Error('Portfolio provider paused.'), {providerCode: 'paused'});
  try { const data = await okxPortfolioCall(route, params); okxPause.backoff = 0; return data; }
  catch (error) {
    if (error.providerCode && error.providerCode !== '0') {
      // A rate limit clears in seconds; only quota or access errors are worth backing off for minutes.
      okxPause.backoff = ['429', '50011'].includes(error.providerCode) ? 5000 : Math.min(okxPause.backoff ? okxPause.backoff * 2 : 60000, 900000);
      okxPause.until = Date.now() + okxPause.backoff;
      console.warn('[okx]', route.split('/').pop(), 'code', error.providerCode, 'paused', okxPause.backoff / 1000 + 's');
    }
    throw error;
  }
}
async function okxPortfolioCall(route, params) {
  const query = new URLSearchParams(params).toString();
  const path = route + (query ? '?' + query : '');
  const timestamp = new Date().toISOString();
  const response = await fetch('https://web3.okx.com' + path, {
    signal: AbortSignal.timeout(15000),
    headers: {
      'OK-ACCESS-KEY': process.env.OKX_API_KEY,
      'OK-ACCESS-PASSPHRASE': process.env.OKX_API_PASSPHRASE,
      'OK-ACCESS-TIMESTAMP': timestamp,
      'OK-ACCESS-SIGN': createHmac('sha256', process.env.OKX_SECRET_KEY).update(timestamp + 'GET' + path).digest('base64'),
    },
  });
  const body = await response.json();
  if (!response.ok || String(body.code) !== '0') {
    const error = new Error(`Portfolio provider unavailable (${String(body.code || response.status).replace(/[^a-zA-Z0-9_-]/g, '')}).`);
    error.providerCode = String(body.code || response.status);
    throw error;
  }
  return body.data;
}
