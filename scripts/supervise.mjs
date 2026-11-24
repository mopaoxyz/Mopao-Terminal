// Keeps the Mopao backend running 24h: starts the feed servers, restarts any that exits (crash, OOM, unhandled
// error) with a growing delay (1s -> 30s, reset after 5 min of uptime) and appends every start/exit with its code
// and uptime to .logs/supervisor.log. Each server's own output goes to .logs/<name>.log (rotated at 20 MB).
// Usage: node scripts/supervise.mjs            (feed 3102 + explorer 3104 + API 3100)
//        node scripts/supervise.mjs feed explorer
import {spawn} from 'node:child_process';
import {createWriteStream, mkdirSync, statSync, renameSync, existsSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const logs = join(root, '.logs');
mkdirSync(logs, {recursive: true});
const envFile = existsSync(join(root, '.env')) ? ['--env-file=.env'] : [];
// Heap cap: a leak ends in a clean restart instead of the machine swapping.
const heap = ['--max-old-space-size=' + (process.env.MOPAO_HEAP_MB || 1536)];
const SERVICES = {
 feed: {args: [...envFile, ...heap, 'scripts/trenches-server.mjs']},
 explorer: {args: [...envFile, ...heap, 'scripts/market-explorer-server.mjs']},
 api: {args: [...envFile, ...heap, '--import', 'tsx', 'src/server.ts'], env: {MOPAO_BACKGROUND_AUTOMATION: process.env.MOPAO_BACKGROUND_AUTOMATION ?? 'false'}},
};
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SERVICES);
const journal = createWriteStream(join(logs, 'supervisor.log'), {flags: 'a'});
const note = line => { const s = `${new Date().toISOString()} ${line}`; journal.write(s + '\n'); console.log(s); };
let stopping = false;
const children = new Map();

function logStream(name) {
 const file = join(logs, name + '.log');
 try { if (statSync(file).size > 20 * 1024 * 1024) renameSync(file, file + '.1'); } catch { /* new file */ }
 return createWriteStream(file, {flags: 'a'});
}
function start(name, delay = 1000) {
 const svc = SERVICES[name];
 const out = logStream(name);
 const began = Date.now();
 const child = spawn(process.execPath, svc.args, {cwd: root, env: {...process.env, ...(svc.env || {})}, windowsHide: true});
 child.stdout.pipe(out); child.stderr.pipe(out);
 children.set(name, child);
 note(`start ${name} pid=${child.pid}`);
 child.on('exit', (code, signal) => {
  out.end();
  const up = Math.round((Date.now() - began) / 1000);
  note(`exit ${name} code=${code} signal=${signal || '-'} uptime=${up}s`);
  if (stopping) return;
  const next = up > 300 ? 1000 : Math.min(30000, delay * 2);
  setTimeout(() => start(name, next), up > 300 ? 1000 : delay);
 });
}
for (const name of wanted) { if (!SERVICES[name]) { console.error('Unknown service ' + name); process.exit(1); } start(name); }
function shutdown() {
 if (stopping) return;
 stopping = true;
 note('supervisor stopping');
 for (const child of children.values()) child.kill('SIGTERM');
 setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
