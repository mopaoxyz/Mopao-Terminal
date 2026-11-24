// Process-wide rate gate for the free market-data APIs. Imported first by each server; it wraps globalThis.fetch so
// every module (card fills, charts, logos, DEX Paid...) shares one budget per API instead of each pacing itself.
// Free limits (shared by the feed and explorer servers on one IP): DexScreener pairs/tokens ~300/min, orders/profiles
// ~60/min, GeckoTerminal ~30/min. Going over got the IP rate-limited (DexScreener 1015, GeckoTerminal 429) and every
// chart and card number stalled; a ban also pauses that API here for a minute instead of hammering it.
//  - requests are spaced per bucket (gap below, env-tunable per server);
//  - requests flagged {gatePriority: true} (the token page being viewed) go before background fills;
//  - when a bucket is paused or its queue is full, a non-priority request gets an immediate synthetic 429.
const realFetch = globalThis.fetch;
const env = (k, d) => Number(process.env[k]) > 0 ? Number(process.env[k]) : d;
const BUCKETS = {
 ds: {gap: env('GATE_DEXSCREENER_MS', 330), max: 40},
 dsSlow: {gap: env('GATE_DEXSCREENER_SLOW_MS', 1200), max: 20},
 // Two servers share the IP's ~30/min (measured: 20 + 12/min still drew 429s): feed 15/min, explorer catalog 10/min.
 gecko: {gap: env('GATE_GECKO_MS', /market-explorer/.test(process.argv[1] || '') ? 6000 : 4000), max: 25},
};
for (const b of Object.values(BUCKETS)) Object.assign(b, {next: 0, pausedUntil: 0, queue: [], urgent: [], running: false});
const bucketOf = url => {
 let u; try { u = new URL(typeof url === 'string' ? url : url.url); } catch { return null; }
 if (u.hostname === 'api.dexscreener.com') return /^\/(orders|token-profiles|token-boosts|community-takeovers|ads)\//.test(u.pathname) ? BUCKETS.dsSlow : BUCKETS.ds;
 if (u.hostname === 'api.geckoterminal.com') return BUCKETS.gecko;
 return null;
};
const limited = () => new Response('{"error":"rate gate"}', {status: 429, headers: {'content-type': 'application/json'}});
async function drain(b) {
 if (b.running) return;
 b.running = true;
 try {
  while (b.urgent.length || b.queue.length) {
   const wait = Math.max(b.next, b.pausedUntil) - Date.now();
   if (wait > 0) await new Promise(r => setTimeout(r, wait));
   const job = b.urgent.shift() || b.queue.pop(); // background: newest first (what is on screen now)
   b.next = Date.now() + b.gap;
   realFetch(job.url, job.init).then(res => {
    if (res.status === 429 || res.status === 1015 || res.headers.get('cf-mitigated')) { b.pausedUntil = Date.now() + 30_000; b.pauses = (b.pauses || 0) + 1; }
    else if (res.status === 403 && /1015/.test(res.statusText || '')) b.pausedUntil = Date.now() + 60_000;
    job.resolve(res);
   }, job.reject);
  }
 } finally { b.running = false; }
}
globalThis.fetch = (url, init = {}) => {
 const b = bucketOf(url);
 if (!b) return realFetch(url, init);
 const priority = Boolean(init.gatePriority);
 if (!priority && (Date.now() < b.pausedUntil || b.queue.length >= b.max)) return Promise.resolve(limited());
 return new Promise((resolve, reject) => {
  const job = {url, init, resolve, reject};
  if (priority) b.urgent.push(job); else b.queue.push(job);
  // Background queue keeps only the newest requests (older ones are answered "limited" and retried by their owner).
  while (b.queue.length > b.max) b.queue.shift().resolve(limited());
  drain(b);
 });
};
export const gateStats = () => Object.fromEntries(Object.entries(BUCKETS).map(([k, b]) => [k, {pauses: b.pauses || 0, queued: b.queue.length, urgent: b.urgent.length, paused: Math.max(0, b.pausedUntil - Date.now())}]));
