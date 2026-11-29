// One public door for the two data servers when they run in a single container (Railway).
//   /api/markets/*  -> market-explorer-server.mjs (127.0.0.1:3104)
//   /api/trenches/* -> trenches-server.mjs        (127.0.0.1:3102)
// The servers keep talking to each other on loopback exactly like local development. Only the Cloudflare Worker may call this door:
// every request must carry MOPAO_PROXY_TOKEN in x-mopao-proxy (no token set = refuse everything except /health).
import { createServer, request as httpRequest } from 'node:http';
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { totalmem } from 'node:os';

const PORT = Number(process.env.PORT || 8080);
const TOKEN = process.env.MOPAO_PROXY_TOKEN || '';
const UPSTREAMS = [
  ['/api/trenches', 3102, 'scripts/trenches-server.mjs'],
  ['/api/markets', 3104, 'scripts/market-explorer-server.mjs'],
];

// Node sizes its heap from the container (about half of a small one), which killed the feed in production. Give the feed
// a larger share only when the container really has it; a 512 MB one is left alone apart from a small step up.
const LIMIT_MB = Math.round((process.constrainedMemory?.() || totalmem()) / 1048576);
// The container can report less than its real limit at boot (439 MB seen on a 1 GB service), so a host may pin the size.
const FEED_HEAP_MB = Number(process.env.FEED_HEAP_MB) || Math.min(1536, LIMIT_MB >= 1500 ? Math.round(LIMIT_MB * 0.5) : LIMIT_MB >= 900 ? Math.round(LIMIT_MB * 0.55) : 320);
console.log(`[gateway] container memory ${LIMIT_MB} MB, feed heap ${FEED_HEAP_MB} MB`);

const children = new Map();
function start([, port, file]) {
  const args = file.endsWith('trenches-server.mjs') ? [`--max-old-space-size=${FEED_HEAP_MB}`, file] : [file];
  const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, PORT: undefined, MOPAO_FEED_PORT: undefined } });
  children.set(file, child);
  child.on('exit', (code) => {
    console.error(`[gateway] ${file} exited (${code}); restarting in 3s`);
    setTimeout(() => start([null, port, file]), 3000);
  });
}
UPSTREAMS.forEach(start);

const tokenOk = (supplied) => {
  if (!TOKEN || typeof supplied !== 'string') return false;
  const a = Buffer.from(supplied), b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
};

createServer((req, res) => {
  const url = new URL(req.url, 'http://gateway');
  if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); return; }
  if (!tokenOk(req.headers['x-mopao-proxy'])) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"proxy_required"}'); return; }
  const upstream = UPSTREAMS.find(([prefix]) => url.pathname === prefix || url.pathname.startsWith(prefix + '/') || url.pathname.startsWith(prefix + '?'));
  if (!upstream) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
  const headers = { ...req.headers, host: `127.0.0.1:${upstream[1]}` };
  // The data servers only trust browsers on localhost; the Worker already vetted the caller, so the browser origin is dropped here.
  delete headers.origin; delete headers.referer; delete headers['x-mopao-proxy'];
  const proxied = httpRequest({ host: '127.0.0.1', port: upstream[1], method: req.method, path: req.url, headers }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  proxied.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }); res.end('{"error":"Data service starting. Try again shortly."}'); });
  req.on('aborted', () => proxied.destroy());
  req.pipe(proxied);
}).listen(PORT, '0.0.0.0', () => console.log(`[gateway] listening on ${PORT}`));
