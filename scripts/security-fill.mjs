// Holder / top 10 / dev / insider numbers for the Trenches cards from FREE providers (OKX's holder, advanced-info and
// cluster endpoints became paid, HTTP 402). Same idea as other terminals: ask the providers that publish it.
//  - Solana: RugCheck report (holders, top holders with insider flags, creator balance), no key.
//  - EVM (BSC, Base, Ethereum, ...): GoPlus token security (holder count, top holders, creator share), no key.
//  - Elysium: its explorer's Etherscan-style API (holder count and top holders), no key; GoPlus has no Elysium.
//  - Backup for the holder count on every chain: AVE AI (AVE_API_KEY), asked only for tokens the two above gave no count for.
// securityTags() answers from cache at once and queues the read (paced per provider, one token at a time for RugCheck,
// 20 tokens per GoPlus call), the same shape as the other card fillers. Values a card already has are never overwritten.
import {isEvm, EVM_CHAINS} from '../shared/chains.mjs';

const TTL = 20 * 60_000, FAIL_TTL = 60_000; // holders and top 10 move slowly; a long keep leaves the request budget for new cards
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const pct = v => { const n = num(v); return n === null ? undefined : Math.round(n * 100) / 100; };

/** RugCheck report -> card tags. Percent values are 0-100. */
export function parseRugcheck(report) {
  if (!report || typeof report !== 'object') return null;
  const tags = {};
  const holders = num(report.totalHolders);
  if (holders !== null && holders > 0) tags.totalHolders = String(holders);
  const pools = new Set((report.markets || []).flatMap(m => [m.pubkey, m.liquidityA, m.liquidityB, m.mintLP].filter(Boolean)));
  const real = (report.topHolders || []).filter(h => !pools.has(h.address) && !pools.has(h.owner));
  if (real.length) {
    tags.top10HoldingsPercent = String(pct(real.slice(0, 10).reduce((s, h) => s + (num(h.pct) || 0), 0)));
    const insiders = real.filter(h => h.insider).reduce((s, h) => s + (num(h.pct) || 0), 0);
    tags.insidersPercent = String(pct(insiders));
  }
  const supply = num(report.token?.supply), creatorBalance = num(report.creatorBalance);
  if (supply > 0 && creatorBalance !== null) tags.devHoldingsPercent = String(pct(creatorBalance / supply * 100));
  return Object.keys(tags).length ? tags : null;
}

/** GoPlus token_security entry -> card tags. GoPlus gives shares as 0-1 fractions. */
export function parseGoplus(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const tags = {};
  const holders = num(entry.holder_count);
  if (holders !== null && holders > 0) tags.totalHolders = String(holders);
  // Contracts (the pool, the bonding curve, burn/locker wallets) are not people: left out like other terminals do.
  const people = (entry.holders || []).filter(h => String(h.is_contract) !== '1');
  if (people.length) tags.top10HoldingsPercent = String(pct(people.slice(0, 10).reduce((s, h) => s + (num(h.percent) || 0), 0) * 100));
  const creator = num(entry.creator_percent);
  if (creator !== null) tags.devHoldingsPercent = String(pct(creator * 100));
  return Object.keys(tags).length ? tags : null;
}

const AVE_NET = {'501': 'solana', '56': 'bsc', '8453': 'base', '1': 'eth'};
const ELYSIUM = '99901';
const ELYSIUM_API = 'https://elysium.kinetiq.xyz/api';

/** Explorer holder list -> card tags. Contracts (pools, curve, burn) are not people, so they are left out of the top 10. */
export function parseExplorerHolders(count, list, supply, contracts) {
  const tags = {};
  const holders = num(count);
  if (holders > 0) tags.totalHolders = String(holders);
  const total = num(supply);
  if (total > 0 && Array.isArray(list)) {
    const people = list.filter(h => {
      const a = String(h.TokenHolderAddress || '').toLowerCase();
      return a && !contracts.has(a) && !/^0x0{36}(0000|dead)$/.test(a);
    });
    if (people.length) tags.top10HoldingsPercent = String(pct(people.slice(0, 10).reduce((s, h) => s + (num(h.TokenHolderQuantity) || 0), 0) / total * 100));
  }
  return Object.keys(tags).length ? tags : null;
}

const cache = new Map(); // chain:address -> {at, tags|null}
const aveQueue = new Map(); // key -> {chain, address}
const queued = new Map(); // key -> {chain, address, priority, at}
const keyOf = (chain, a) => chain + ':' + (isEvm(chain) ? String(a).toLowerCase() : String(a));
const stats = {rugcheck: {ok: 0, fail: 0}, goplus: {ok: 0, fail: 0}, ave: {ok: 0, fail: 0}, explorer: {ok: 0, fail: 0}};
export const securityStats = () => ({...stats, cached: cache.size, queued: queued.size});

/** Cached tags for a token (or undefined); queues the read when it is missing or old. */
export function securityTags(chain, address, priority = false) {
  const key = keyOf(chain, address), hit = cache.get(key);
  const fresh = hit && Date.now() - hit.at < (hit.tags ? TTL : FAIL_TTL);
  if (!fresh && !queued.has(key)) queued.set(key, {chain, address: isEvm(chain) ? String(address).toLowerCase() : String(address), priority, at: Date.now()});
  else if (!fresh && priority) queued.get(key).priority = true;
  return hit?.tags || undefined;
}

const getJson = async url => {
  const r = await fetch(url, {signal: AbortSignal.timeout(12000), headers: {accept: 'application/json'}});
  if (!r.ok) throw Error(String(r.status));
  return r.json();
};

const queuedJob = job => job;
const getJsonWith = async (url, headers) => {
  const r = await fetch(url, {signal: AbortSignal.timeout(12000), headers: {accept: 'application/json', ...headers}});
  if (!r.ok) throw Error(String(r.status));
  return r.json();
};
function needHolders(key, job) { if (process.env.AVE_API_KEY && AVE_NET[job.chain] && !aveQueue.has(key)) aveQueue.set(key, {chain: job.chain, address: job.address}); }
let rugBusy = false, goBusy = false, aveBusy = false, restRug = 0, restGo = 0, restAve = 0;
async function drainSolana() {
  if (rugBusy || Date.now() < restRug) return;
  const jobs = [...queued.entries()].filter(([, j]) => j.chain === '501').sort((a, b) => Number(b[1].priority) - Number(a[1].priority) || b[1].at - a[1].at);
  if (!jobs.length) return;
  rugBusy = true;
  try {
    const [key, job] = jobs[0];
    queued.delete(key);
    try {
      const tags = parseRugcheck(await getJson(`https://api.rugcheck.xyz/v1/tokens/${job.address}/report`));
      cache.set(key, {at: Date.now(), tags}); stats.rugcheck.ok++;
      if (!tags?.totalHolders) needHolders(key, job);
    } catch (e) {
      cache.set(key, {at: Date.now(), tags: null}); stats.rugcheck.fail++; needHolders(key, queuedJob(job));
      if (/429|403/.test(String(e.message))) restRug = Date.now() + 60_000; // provider asked us to slow down
    }
  } finally { rugBusy = false; }
}
async function drainEvm() {
  if (goBusy || Date.now() < restGo) return;
  const byChain = new Map();
  for (const [key, j] of queued) if (j.chain !== '501' && j.chain !== ELYSIUM) (byChain.get(j.chain) || byChain.set(j.chain, []).get(j.chain)).push([key, j]);
  const chain = [...byChain.keys()].sort((a, b) => byChain.get(b).length - byChain.get(a).length)[0];
  if (!chain) return;
  goBusy = true;
  try {
    const jobs = byChain.get(chain).sort((a, b) => Number(b[1].priority) - Number(a[1].priority) || b[1].at - a[1].at).slice(0, 20);
    for (const [key] of jobs) queued.delete(key);
    try {
      const data = await getJson(`https://api.gopluslabs.io/api/v1/token_security/${chain}?contract_addresses=${jobs.map(([, j]) => j.address).join(',')}`);
      for (const [key, job] of jobs) { const tags = parseGoplus(data?.result?.[job.address]); cache.set(key, {at: Date.now(), tags}); if (!tags?.totalHolders) needHolders(key, job); }
      stats.goplus.ok++;
    } catch (e) {
      for (const [key, job] of jobs) { cache.set(key, {at: Date.now(), tags: null}); needHolders(key, job); }
      stats.goplus.fail++;
      if (/429|403/.test(String(e.message))) restGo = Date.now() + 60_000;
    }
  } finally { goBusy = false; }
}
// RugCheck: about one token per 0.8s; GoPlus: one 20-token call per 2.5s.
setInterval(() => { drainSolana().catch(() => {}); }, 800).unref?.();
setInterval(() => { drainEvm().catch(() => {}); }, 2500).unref?.();

// AVE: the holder count only (its insider / bundler rates come back empty), one token per 0.7s.
async function drainAve() {
  if (aveBusy || Date.now() < restAve || !aveQueue.size) return;
  aveBusy = true;
  try {
    const [key, job] = aveQueue.entries().next().value;
    aveQueue.delete(key);
    try {
      const data = await getJsonWith(`https://prod.ave-api.com/v2/tokens/${job.address}-${AVE_NET[job.chain]}`, {'X-API-KEY': process.env.AVE_API_KEY});
      const holders = num(data?.data?.token?.holders);
      if (holders > 0) { const old = cache.get(key); cache.set(key, {at: Date.now(), tags: {...(old?.tags || {}), totalHolders: String(holders)}}); }
      stats.ave.ok++;
    } catch (e) { stats.ave.fail++; if (/429|403|401/.test(String(e.message))) restAve = Date.now() + 60_000; }
  } finally { aveBusy = false; }
}
setInterval(() => { drainAve().catch(() => {}); }, 700).unref?.();

// Elysium: one token at a time from the chain's explorer; the top holders that have contract code are dropped.
let elyBusy = false, restEly = 0;
async function contractsAmong(addresses) {
  const out = new Set();
  const url = EVM_CHAINS[ELYSIUM].rpc(process.env);
  await Promise.all(addresses.map(async a => {
    const r = await fetch(url, {method: 'POST', signal: AbortSignal.timeout(8000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [a, 'latest']})});
    const code = (await r.json()).result || '0x';
    if (code !== '0x' && !code.startsWith('0xef0100')) out.add(a.toLowerCase()); // 0xef0100 = a wallet with delegation, still a person
  }));
  return out;
}
async function drainElysium() {
  if (elyBusy || Date.now() < restEly) return;
  const jobs = [...queued.entries()].filter(([, j]) => j.chain === ELYSIUM).sort((a, b) => Number(b[1].priority) - Number(a[1].priority) || b[1].at - a[1].at);
  if (!jobs.length) return;
  elyBusy = true;
  const [key, job] = jobs[0];
  queued.delete(key);
  try {
    const q = (module, action, extra = '') => getJson(`${ELYSIUM_API}?module=${module}&action=${action}&contractaddress=${job.address}${extra}`);
    const [count, list, supply] = await Promise.all([q('token', 'tokenholdercount'), q('token', 'tokenholderlist', '&page=1&offset=16'), q('stats', 'tokensupply')]);
    const rows = Array.isArray(list?.result) ? list.result : [];
    const contracts = await contractsAmong(rows.map(h => h.TokenHolderAddress)).catch(() => null);
    // Without the contract check the pool would count as the biggest holder: show the count only then.
    cache.set(key, {at: Date.now(), tags: parseExplorerHolders(count?.result, contracts ? rows : null, supply?.result, contracts || new Set())});
    stats.explorer.ok++;
  } catch (e) {
    cache.set(key, {at: Date.now(), tags: null}); stats.explorer.fail++;
    if (/429|403/.test(String(e.message))) restEly = Date.now() + 60_000;
  } finally { elyBusy = false; }
}
setInterval(() => { drainElysium().catch(() => {}); }, 900).unref?.();

/** Top holders for the token page's Holders tab, from the same free providers (OKX's holder list is paid). */
export function holderRows(entries, total) {
  return entries.map(([address, amount, percent]) => ({holderWalletAddress: address, holdAmount: String(amount), holdPercent: String(percent ?? (total > 0 ? amount / total * 100 : 0)), totalPnlUsd: ''}))
    .filter(r => r.holderWalletAddress && Number(r.holdAmount) > 0);
}
const listCache = new Map();
export async function holderList(chain, address) {
  const key = keyOf(chain, address), hit = listCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.rows;
  let rows = [];
  if (chain === ELYSIUM) {
    const q = (module, action, extra = '') => getJson(`${ELYSIUM_API}?module=${module}&action=${action}&contractaddress=${address}${extra}`);
    const [list, supply, info] = await Promise.all([q('token', 'tokenholderlist', '&page=1&offset=50'), q('stats', 'tokensupply'), q('token', 'tokeninfo').catch(() => null)]);
    const unit = 10 ** Number(info?.result?.[0]?.divisor ?? 18), total = Number(supply?.result) / unit;
    rows = holderRows((Array.isArray(list?.result) ? list.result : []).map(h => [h.TokenHolderAddress, Number(h.TokenHolderQuantity) / unit]), total);
  } else if (chain !== '501') {
    const data = await getJson(`https://api.gopluslabs.io/api/v1/token_security/${chain}?contract_addresses=${address}`).catch(() => null);
    const entry = data?.result?.[address.toLowerCase()];
    rows = holderRows((entry?.holders || []).map(h => [h.address, Number(h.balance), Number(h.percent) * 100]), 0);
  }
  // GoPlus lists no holders for some tokens: AVE's top 100 (burn addresses left out) answers then.
  if (!rows.length && process.env.AVE_API_KEY && AVE_NET[chain]) {
    const data = await getJsonWith(`https://prod.ave-api.com/v2/tokens/top100/${address}-${AVE_NET[chain]}`, {'X-API-KEY': process.env.AVE_API_KEY}).catch(() => null);
    rows = holderRows((data?.data || []).filter(h => !/^0x0{36}(0000|dead)$/i.test(h.holder || '')).slice(0, 50).map(h => [h.holder, Number(h.amount_cur), Number(h.balance_ratio) * 100]), 0);
  }
  listCache.set(key, {at: Date.now(), rows});
  if (listCache.size > 500) listCache.delete(listCache.keys().next().value);
  return rows;
}
