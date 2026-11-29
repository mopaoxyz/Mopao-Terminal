// Contract safety verdicts (like BasedBot's "Safe Contract").
// Provider: Serialized Audit when SERIALIZED_AUDIT_KEY is set (paid, also audits Uniswap V4 hooks); otherwise
// GoPlus Security (free, no key; Solana, BSC, Ethereum, Base and Robinhood Chain). GoPlus's free tier allows only
// a few calls per minute, so requests are queued and spaced, with a back-off on "too many requests".
// Verdicts are cached in memory and on disk (.cache/contract-audits.json) and refreshed after 30 min.
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {EVM_CHAINS} from '../shared/chains.mjs';

const FILE = join(process.cwd(), '.cache', 'contract-audits.json');
const SLUG = {'501': 'solana', '56': 'bsc', '1': 'ethereum', '8453': 'base', '4663': 'robinhood'};
// Serialized verdicts refresh after 30 min; GoPlus (slow free quota) after 6h, which lets coverage build up.
const refreshOf = audit => audit.source === 'GoPlus Security' ? 6 * 3600000 : 30 * 60000, RETRY_UNINDEXED = 3 * 60000;
const serialized = () => Boolean(process.env.SERIALIZED_AUDIT_KEY);
export const auditEnabled = () => process.env.CONTRACT_AUDIT !== 'off';
const keyOf = (chain, address) => chain + ':' + (chain === '501' ? address : String(address).toLowerCase());

let store = {};
try { store = JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch { /* first run */ }
let saveTimer = null;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(FILE + '.tmp', JSON.stringify(store)); renameSync(FILE + '.tmp', FILE); } catch { /* retried */ } }, 1500); }

// ---- Serialized Audit -------------------------------------------------------------------------------
function trimSerialized(audit) {
 const risks = list => (Array.isArray(list) ? list : []).map(v => ({type: v.type, label: v.label || v.type, impact: v.impact, description: v.description, mitigated: v.mitigated ?? null}));
 return {
  source: 'Serialized Audit', isSafe: audit.isSafe, isTokenSafe: audit.isTokenSafe ?? null, isHookSafe: audit.isHookSafe ?? null, description: audit.description || '',
  vulnerabilities: risks(audit.vulnerabilities), launchpadName: audit.launchpadName || null,
  hook: audit.hookAudit ? {address: audit.hookAudit.address, isSafe: audit.hookAudit.isSafe, description: audit.hookAudit.description || '', vulnerabilities: risks(audit.hookAudit.vulnerabilities)} : null,
  checkedAt: Date.now(),
 };
}
async function auditSerialized(chain, address) {
 for (let attempt = 0; attempt < 20; attempt++) {
  const url = `https://www.serializedaudit.io/api/audit-contract?chain=${SLUG[chain]}&address=${encodeURIComponent(address)}&async=true`;
  const r = await fetch(url, {headers: {'X-Auth-Key': process.env.SERIALIZED_AUDIT_KEY}, signal: AbortSignal.timeout(15000)});
  if (r.status === 404) return null;
  if (!r.ok) throw Error('Audit unavailable (' + r.status + ')');
  const body = await r.json();
  if (body.audit) return trimSerialized(body.audit);
  await new Promise(res => setTimeout(res, 2000));
 }
 return null;
}

// ---- GoPlus Security (free) -------------------------------------------------------------------------
const on = v => v === '1' || v === 1;
const ZERO = /^(0x0{40}|0x0{36}dead|)$/i;
function goplusEvm(r) {
 const renounced = ZERO.test(String(r.owner_address || '')), list = [];
 const add = (flag, label, impact, description, ownerOnly = false) => { if (on(r[flag])) list.push({type: flag, label, impact, description, mitigated: ownerOnly && renounced ? true : null}); };
 if (r.is_open_source === '0') list.push({type: 'is_open_source', label: 'Unverified source', impact: 'critical', description: 'Contract source code is not verified, so its behaviour cannot be checked.', mitigated: null});
 add('is_honeypot', 'Honeypot', 'critical', 'Buyers may be unable to sell.');
 add('cannot_buy', 'Cannot buy', 'critical', 'The token cannot be bought.');
 add('cannot_sell_all', 'Cannot sell all', 'critical', 'Holders cannot sell their full balance.');
 add('hidden_owner', 'Hidden owner', 'critical', 'The contract keeps owner powers through a hidden owner.');
 add('selfdestruct', 'Self-destruct', 'critical', 'The contract can destroy itself.');
 add('owner_change_balance', 'Owner can change balances', 'critical', 'The owner can modify holder balances.', true);
 add('can_take_back_ownership', 'Ownership can be reclaimed', 'critical', 'Renounced ownership can be taken back.');
 add('is_mintable', 'Mintable', 'warning', 'New tokens can be minted, diluting holders.', true);
 add('transfer_pausable', 'Transfers pausable', 'warning', 'Trading can be paused.', true);
 add('is_blacklisted', 'Blacklist', 'warning', 'Addresses can be blocked from trading.', true);
 add('slippage_modifiable', 'Tax modifiable', 'warning', 'Buy/sell tax can be changed.', true);
 add('personal_slippage_modifiable', 'Per-wallet tax', 'warning', 'Tax can be set per address.', true);
 add('anti_whale_modifiable', 'Anti-whale modifiable', 'warning', 'Max transaction / wallet limits can be changed.', true);
 add('is_proxy', 'Upgradeable proxy', 'warning', 'The contract logic can be replaced.');
 add('external_call', 'External call', 'info', 'Transfers call another contract.');
 add('trading_cooldown', 'Trading cooldown', 'info', 'Trades are rate-limited per wallet.');
 for (const [flag, label] of [['buy_tax', 'Buy tax'], ['sell_tax', 'Sell tax']]) {
  const tax = Number(r[flag]);
  if (tax > 0.1) list.push({type: flag, label: `${label} ${Math.round(tax * 100)}%`, impact: tax > 0.5 ? 'critical' : 'warning', description: `${label} is ${Math.round(tax * 100)}%.`, mitigated: null});
 }
 return {list, renounced};
}
function goplusSolana(r) {
 const list = [], st = k => on(r[k]?.status);
 if (st('mintable')) list.push({type: 'mintable', label: 'Mint authority', impact: 'warning', description: 'Mint authority is not revoked; supply can grow.', mitigated: null});
 if (st('freezable')) list.push({type: 'freezable', label: 'Freeze authority', impact: 'warning', description: 'Freeze authority is not revoked; wallets can be frozen.', mitigated: null});
 if (st('closable')) list.push({type: 'closable', label: 'Closable', impact: 'critical', description: 'The mint can be closed.', mitigated: null});
 if (st('balance_mutable_authority')) list.push({type: 'balance_mutable', label: 'Balance mutable', impact: 'critical', description: 'An authority can change holder balances.', mitigated: null});
 if (on(r.non_transferable)) list.push({type: 'non_transferable', label: 'Non-transferable', impact: 'critical', description: 'The token cannot be transferred.', mitigated: null});
 if (Array.isArray(r.transfer_hook) && r.transfer_hook.length) list.push({type: 'transfer_hook', label: 'Transfer hook', impact: 'warning', description: 'Transfers run custom program logic.', mitigated: null});
 if (r.transfer_fee && Object.keys(r.transfer_fee).length && Number(r.transfer_fee.current_fee_rate?.fee_rate || 0) > 0) list.push({type: 'transfer_fee', label: 'Transfer fee', impact: 'warning', description: 'Every transfer pays a fee.', mitigated: null});
 if (st('metadata_mutable')) list.push({type: 'metadata_mutable', label: 'Metadata mutable', impact: 'info', description: 'Name, symbol or image can be changed.', mitigated: null});
 return {list, renounced: !st('mintable') && !st('freezable')};
}
let goplusPausedUntil = 0;
// Free GoPlus (no key) answers one token per request (verified 2026-11-13: extra comma-separated addresses are ignored).
// With a free GoPlus app key (GOPLUS_APP_KEY + GOPLUS_APP_SECRET in .env) EVM requests carry up to 20 tokens each.
import {createHash} from 'node:crypto';
let goplusToken = null;
const goplusKeyed = () => Boolean(process.env.GOPLUS_APP_KEY && process.env.GOPLUS_APP_SECRET);
async function goplusAuth() {
 if (!goplusKeyed()) return {};
 if (goplusToken && Date.now() < goplusToken.expires) return {Authorization: goplusToken.value};
 const time = Math.floor(Date.now() / 1000), sign = createHash('sha1').update(process.env.GOPLUS_APP_KEY + time + process.env.GOPLUS_APP_SECRET).digest('hex');
 const r = await fetch('https://api.gopluslabs.io/api/v1/token', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({app_key: process.env.GOPLUS_APP_KEY, time, sign}), signal: AbortSignal.timeout(10000)});
 const body = await r.json().catch(() => ({}));
 if (!body.result?.access_token) return {};
 goplusToken = {value: body.result.access_token, expires: Date.now() + (Number(body.result.expires_in) || 3600) * 900};
 return {Authorization: goplusToken.value};
}
const goplusResults = new Map();
async function goplusFetch(chain, addresses) {
 const url = chain === '501' ? `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${addresses.join(',')}` : `https://api.gopluslabs.io/api/v1/token_security/${chain}?contract_addresses=${addresses.join(',')}`;
 const r = await fetch(url, {signal: AbortSignal.timeout(15000), headers: await goplusAuth().catch(() => ({}))});
 const body = await r.json().catch(() => ({}));
 if (body.code === 4029 || r.status === 429) { goplusPausedUntil = Date.now() + 30000; throw Error('rate'); }
 for (const [a, v] of Object.entries(body.result || {})) goplusResults.set(chain + ':' + a.toLowerCase(), {v, at: Date.now()});
}
async function auditGoplus(chain, address, batch = [address]) {
 if (chain !== '501' && !EVM_CHAINS[chain]?.goplus) return null; // GoPlus doesn't index this network (Elysium)
 const k = chain + ':' + String(address).toLowerCase(), hit = goplusResults.get(k);
 if (!hit || Date.now() - hit.at > 60000) await goplusFetch(chain, batch);
 const result = goplusResults.get(k)?.v;
 goplusResults.delete(k);
 if (!result || !Object.keys(result).length) return null; // not indexed yet
 const {list, renounced} = chain === '501' ? goplusSolana(result) : goplusEvm(result);
 const active = list.filter(v => !v.mitigated && v.impact !== 'info');
 const isSafe = !active.length;
 const critical = active.filter(v => v.impact === 'critical').length;
 const description = isSafe
  ? (renounced ? 'No risky permissions found; owner powers are renounced.' : 'No risky permissions or trading restrictions found.')
  : `${critical ? critical + ' critical' : active.length + ' medium'} risk${active.length > 1 ? 's' : ''} found in the token contract.`;
 return {source: 'GoPlus Security', isSafe, isTokenSafe: isSafe, isHookSafe: null, description, vulnerabilities: list, launchpadName: null, hook: null, checkedAt: Date.now()};
}

// ---- Queue ------------------------------------------------------------------------------------------
// Serialized: up to SERIALIZED_AUDIT_MAX_PER_MIN (40) per minute. GoPlus free: one request every 4.5s.
const queue = [], queued = new Set(), lastTry = new Map();
let running = false;
async function drain() {
 if (running) return; running = true;
 try {
  while (queue.length) {
   const useSerialized = serialized();
   const gap = useSerialized ? 60000 / (Number(process.env.SERIALIZED_AUDIT_MAX_PER_MIN) || 40) : 4500;
   if (!useSerialized && Date.now() < goplusPausedUntil) await new Promise(res => setTimeout(res, goplusPausedUntil - Date.now()));
   const job = queue.pop(); // newest request first
   queued.delete(job.key); lastTry.set(job.key, Date.now());
   // Keyed GoPlus: up to 19 more queued tokens of the same EVM chain ride along in the same request.
   const mates = !useSerialized && goplusKeyed() && job.chain !== '501' ? queue.filter(j => j.chain === job.chain).slice(-19) : [];
   for (const m of mates) { queue.splice(queue.indexOf(m), 1); queued.delete(m.key); lastTry.set(m.key, Date.now()); }
   const finish = (j, task) => task.then(audit => { if (audit) { store[j.key] = audit; save(); j.onDone?.(j.chain, j.address); } }).catch(e => { if (e.message === 'rate') lastTry.delete(j.key); });
   const batch = [job, ...mates].map(j => j.address);
   const first = useSerialized ? auditSerialized(job.chain, job.address) : auditGoplus(job.chain, job.address, batch);
   finish(job, first);
   for (const m of mates) finish(m, first.then(() => auditGoplus(m.chain, m.address, [m.address])));
   await new Promise(res => setTimeout(res, gap));
  }
 } finally { running = false; }
}
/** Cached verdict, or queues an audit and returns null while it runs. onDone(chain, address) fires when it lands. */
export function contractAudit(chain, address, onDone, start = true) {
 if (!auditEnabled() || !SLUG[chain] || !address) return null;
 const key = keyOf(chain, address), cached = store[key];
 if (cached && Date.now() - cached.checkedAt < refreshOf(cached)) return cached;
 if (start && !queued.has(key) && Date.now() - (lastTry.get(key) || 0) > RETRY_UNINDEXED) {
  queued.add(key); queue.push({key, chain, address, onDone});
  if (queue.length > 200) queued.delete(queue.shift().key);
  drain();
 }
 return cached || null;
}
