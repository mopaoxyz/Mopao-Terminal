// RPC failover for every chain. Imported first by each data server; it wraps globalThis.fetch (like api-gate.mjs), so the ~25
// call sites that POST JSON-RPC to one URL get backup endpoints without being rewritten.
//
// Each chain has an ordered pool: <CHAIN>_RPC_URLS (comma separated) + <CHAIN>_RPC_URL + the public endpoint as the last resort.
// A request goes to the endpoint the caller asked for FIRST (keyed providers are backups, not replacements: a free-tier
// provider rejects calls a public node serves, e.g. eth_getLogs over more than 10 blocks); if that one fails (network error, timeout,
// HTTP 401/403/429/5xx, or a JSON-RPC "rate limit / quota" error) the same request goes to the next member. A failed endpoint
// rests for a short while so the next requests don't wait on it again. When every member fails, the last answer is returned.
// Keys live only in env (never in the repo). Pools are matched on origin + path, so a key in the query string is irrelevant.
const realFetch = globalThis.fetch;

const PUBLIC = {
 solana: 'https://api.mainnet-beta.solana.com',
 bsc: 'https://bsc-dataseed.binance.org/',
 ethereum: 'https://ethereum-rpc.publicnode.com',
 base: 'https://mainnet.base.org',
 robinhood: 'https://rpc.mainnet.chain.robinhood.com/',
 elysium: 'https://rpc.elysium.kinetiq.xyz',
};
const VARS = {solana: 'SOLANA', bsc: 'BSC', ethereum: 'ETHEREUM', base: 'BASE', robinhood: 'ROBINHOOD', elysium: 'ELYSIUM'};

const split = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);
const keyOf = url => { try { const u = new URL(url); return (u.protocol + '//' + u.host + u.pathname).replace(/\/+$/, '').toLowerCase(); } catch { return null; } };

const pools = new Map(); // endpoint key -> pool
export function buildPools(env = process.env) {
 pools.clear();
 for (const [chain, name] of Object.entries(VARS)) {
  const urls = [...new Set([...split(env[name + '_RPC_URLS']), ...split(env[name + '_RPC_URL']), PUBLIC[chain]])];
  const pool = {chain, members: urls.map(url => ({url, key: keyOf(url), restUntil: 0, fails: 0}))};
  for (const m of pool.members) if (m.key && !pools.has(m.key)) pools.set(m.key, pool);
 }
}
buildPools();

const REST = {network: 20000, limit: 60000, server: 30000};
const LIMIT_TEXT = /(rate.?limit|too many requests|quota|max usage reached|credits? (limit|exhausted|exceeded)|monthly capacity|request limit|free ?tier|upgrade (to|your) (PAYG|plan))/i;

async function peek(response) {
 try {
  const reader = response.clone().body?.getReader();
  if (!reader) return '';
  const {value} = await reader.read();
  reader.cancel().catch(() => {});
  return value ? new TextDecoder().decode(value.subarray(0, 600)) : '';
 } catch { return ''; }
}

// null = fine, otherwise how long the endpoint should rest.
async function verdict(response) {
 const s = response.status;
 if (s === 429) return REST.limit;
 if (s === 401 || s === 402 || s === 403) return REST.limit;
 if (s >= 500) return REST.server;
 if (s === 400 && LIMIT_TEXT.test(await peek(response))) return REST.limit;
 if (s === 200 && /json/i.test(response.headers.get('content-type') || '')) {
  const head = await peek(response);
  if (head.includes('"error"') && !head.includes('"result"') && LIMIT_TEXT.test(head)) return REST.limit;
 }
 return null;
}

const stats = {failovers: 0, byChain: {}};
export const rpcPoolStats = () => ({failovers: stats.failovers, byChain: {...stats.byChain}, resting: [...new Set(pools.values())].flatMap(p => p.members.filter(m => m.restUntil > Date.now()).map(m => p.chain + ' ' + (m.key || '').split('/')[2]))});

globalThis.fetch = async function rpcPoolFetch(input, init) {
 const method = (init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
 if (method !== 'POST' || (init?.body != null && typeof init.body !== 'string')) return realFetch(input, init);
 const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
 const pool = url && pools.get(keyOf(url));
 if (!pool || pool.members.length < 2) return realFetch(input, init);
 const now = Date.now();
 const asked = keyOf(url);
 const ranked = [...pool.members].sort((a, b) => Number(b.key === asked) - Number(a.key === asked));
 const order = [...ranked.filter(m => m.restUntil <= now), ...ranked.filter(m => m.restUntil > now)];
 let first, lastError;
 for (const member of order) {
  if (init?.signal?.aborted) break;
  const target = typeof input === 'string' || input instanceof URL ? member.url : new Request(member.url, input);
  try {
   const response = await realFetch(target, init);
   const rest = await verdict(response);
   if (rest == null) { member.fails = 0; return response; }
   member.restUntil = Date.now() + rest; member.fails++;
   first ||= response; lastError = null; // if every endpoint refuses, the first answer is returned
  } catch (error) {
   if (init?.signal?.aborted) throw error;
   member.restUntil = Date.now() + REST.network; member.fails++;
   lastError = error;
  }
  stats.failovers++; stats.byChain[pool.chain] = (stats.byChain[pool.chain] || 0) + 1;
 }
 if (first) return first;
 throw lastError || Error('RPC unavailable');
};

// WebSocket endpoints (Solana log streams): ordered list, advance when a connection fails before opening.
const wsList = (env = process.env) => [...new Set([...split(env.SOLANA_WS_URLS), ...split(env.SOLANA_WS_URL), ...(split(env.SOLANA_RPC_URL).map(u => u.replace(/^http/, 'ws'))), PUBLIC.solana.replace(/^http/, 'ws')])];
const wsState = {index: 0};
export function solanaWsUrl() {
 const list = wsList();
 if (!list.length) return PUBLIC.solana.replace(/^http/, 'ws');
 return list[wsState.index % list.length];
}
export function solanaWsFailed() { wsState.index++; stats.byChain.solanaWs = (stats.byChain.solanaWs || 0) + 1; }
