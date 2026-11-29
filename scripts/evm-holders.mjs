// Holder metrics + images for EVM Trenches cards the launch stream didn't build (provider lists, backfills, older
// curves): free, from the chain itself.
//  - BSC / Base / Robinhood: replay every Transfer log since launch into a HolderBook (holders, top 10, dev,
//    bundlers, snipers), then follow new blocks. Contracts among the largest holders (curve, pool, locker) are left
//    out of top 10 like other terminals do. Only tokens younger than MAX_AGE (log reads stay a few calls).
//  - Ethereum: Blockscout's free API (holder count + top holders with is_contract).
//  - four.meme tokens (BSC): image + socials + holder count from four.meme's public token detail.
// One paced lane for all chains; only the first cards of each list ask (want = true).
import {HolderBook} from './holder-stats.mjs';
import {EVM_CHAINS} from '../shared/chains.mjs';
import {fetchTokenMeta, imageUrl} from './token-metadata.mjs';
import {fourFetch, fourPaused} from './four-limit.mjs';

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO = '0x0000000000000000000000000000000000000000', DEAD = '0x000000000000000000000000000000000000dead';
const LOGS = {'56': {url: 'https://bsc-rpc.publicnode.com', span: 50_000}, '8453': {url: 'https://base-rpc.publicnode.com', span: 5_000}, '4663': {url: null, span: 100_000}, '99901': {url: null, span: 100_000}};
// publicnode answers "Rate limit exceeded" to short bursts and no other free Base / BNB endpoint serves wide log reads
// (drpc, 1rpc, blastapi cap ranges at 0-10k blocks or refuse eth_getLogs): a limited read waits and retries.
const MAX_AGE = {'56': 24 * 3600e3, '8453': 24 * 3600e3, '4663': 72 * 3600e3, '99901': 72 * 3600e3}; // Robinhood logs are cheap (100k blocks per read); Pons graduates stay listed for days
const REFRESH = 60_000, MAX_TRACKED = 400;
const INFRA = new Set([ZERO, DEAD, '0x5c952063c7fc8610ffdb798152d69f0b9550762b', '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0',
 '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df', '0x498581ff718922c3f8e6a244956af099b2652b2b', '0x8366a39cc670b4001a1121b8f6a443a643e40951', '0x000000000022d473030f116ddee9f6b43ac78ba3']);

let listener = () => {};
export const setEvmHoldersListener = fn => { listener = fn; };
const books = new Map();   // chain:token -> {book, next, at, launch, tags, contracts:Set}
const extras = new Map();  // chain:token -> {image, social, holders, at}
const queue = new Map();   // key -> job (holder replay / Blockscout)
const imgQueue = new Map(); // key -> image job (four.meme detail / Flap metaURI / on-chain metadata getters)

async function rpc(chain, method, params, url) {
 // Public endpoints rate-limit short bursts: wait and retry those (other errors surface at once).
 for (let attempt = 0; ; attempt++) {
  let message;
  try {
   const r = await fetch(url || EVM_CHAINS[chain].rpc(process.env), {method: 'POST', signal: AbortSignal.timeout(20000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})});
   if (r.status === 429) message = 'Too Many Requests';
   else { const body = await r.json(); if (!body.error) return body.result; message = body.error.message || 'RPC error'; }
  } catch (e) { message = String(e.message || e); if (!/fetch failed|timeout|aborted/i.test(message)) throw e; }
  if (attempt >= 3 || !/rate limit|too many|429|request limit|fetch failed|timeout|aborted/i.test(message)) throw Error(message);
  await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
 }
}
const hex = n => '0x' + n.toString(16);

/** Cached {tags, image, social} for a card; queues work when `want`. */
export function evmHolders(chain, token, {createdMs, createdBlock, creator, decimals, want = true, priority = false, wantImage = false, wantSocials = false, metadataUri, fourMeme = false, flap = false, page = false} = {}) {
 chain = String(chain); token = String(token).toLowerCase();
 const key = chain + ':' + token, b = books.get(key), x = extras.get(key);
 if (want) {
  const age = Date.now() - Number(createdMs || 0);
  // `page`: the token page asks for the holder list itself (books with tags only, no wallets, are rebuilt).
  const stale = !b || Date.now() - b.at > REFRESH || (page && !b.list?.length && !b.book?.balances?.size && Date.now() - b.at > 30_000);
  if (page && queue.has(key)) queue.get(key).page = true;
  else if (stale && !queue.has(key)) {
   if (chain === '1') queue.set(key, {kind: 'blockscout', chain, token, creator, priority, page});
   else if (LOGS[chain] && (createdMs || createdBlock > 0 || page) && (page || age < MAX_AGE[chain])) queue.set(key, {kind: 'replay', chain, token, creator, createdMs: Number(createdMs), createdBlock: Number(createdBlock) || undefined, decimals, priority, page});
  }
  if (fourMeme) fourWanted = Date.now();
 if (fourMeme && chain === '56' && (!x || (Date.now() - x.at > 10 * 60_000)) && !imgQueue.has(key)) imgQueue.set(key, {kind: 'four', chain, token});
  while (queue.size > 2000) queue.delete(queue.keys().next().value);
 }
 // Use known launchpad metadata independently of whether the card already has an image.
 const needsLinks = wantSocials && (metadataUri || fourMeme) && !Object.values(x?.social || {}).some(Boolean);
 if (((wantImage && !x?.image) || needsLinks) && (!x || Date.now() - x.at > 10 * 60_000) && !imgQueue.has(key)) {
  imgQueue.set(key, {kind: fourMeme && chain === '56' ? 'four' : flap ? 'flap' : 'meta', chain, token, metadataUri, socialsOnly: needsLinks && !wantImage});
  while (imgQueue.size > 3000) imgQueue.delete(imgQueue.keys().next().value);
 }
 if (wantImage && x && !x.image && !imgQueue.has(key)) wantDexImage(chain, token);
 if (!b && !x) return undefined;
 const tags = {...(x?.holders ? {totalHolders: x.holders} : {}), ...(b?.tags || {})};
 return {tags, image: x?.image, social: x?.social};
}

// ---- Replay -----------------------------------------------------------------------------------------------
async function blockAt(chain, ms) {
 const head = await rpc(chain, 'eth_getBlockByNumber', ['latest', false]);
 const n = Number(head.number), t = Number(head.timestamp);
 const back = await rpc(chain, 'eth_getBlockByNumber', [hex(Math.max(0, n - 50_000)), false]);
 const spb = (t - Number(back.timestamp)) / (n - Number(back.number)) || 1;
 return {head: n, block: Math.max(0, Math.floor(n - (t - ms / 1000) / spb) - Math.ceil(120 / spb))}; // 2 min early: the mint lands in the window
}
async function supplyOf(chain, token, decimals) {
 const [s, d] = await Promise.all([rpc(chain, 'eth_call', [{to: token, data: '0x18160ddd'}, 'latest']), decimals != null ? decimals : rpc(chain, 'eth_call', [{to: token, data: '0x313ce567'}, 'latest']).then(h => Number(BigInt(h)))]);
 return {supply: Number(BigInt(s)) / 10 ** d, decimals: d};
}
async function logs(chain, token, from, to) {
 const {url, span} = LOGS[chain];
 // A busy token can exceed the endpoint's result cap for one range ("exceeds max results"): halve that range.
 const read = async (a, b) => {
  try { return await rpc(chain, 'eth_getLogs', [{address: token, topics: [TRANSFER], fromBlock: hex(a), toBlock: hex(b)}], url || undefined); }
  catch (e) { if (b > a && /max results|too many results|response size|query returned more/i.test(String(e.message))) { const m = Math.floor((a + b) / 2); return [...await read(a, m), ...await read(m + 1, b)]; } throw e; }
 };
 const out = [];
 for (let a = from; a <= to; a += span) out.push(...await read(a, Math.min(to, a + span - 1)));
 return out;
}
// Tokens with no launch time or block on their card (some backfilled curves): the block of the first mint, found by
// reading mint Transfer logs (from = 0x0) backwards in log-sized steps, up to ~14 days. Cached per token.
const mintBlocks = new Map();
const MINT_SCAN = {'56': 3_500_000, '8453': 610_000, '4663': 4_000_000, '99901': 1_000_000};
async function mintBlock(chain, token, head) {
 const key = chain + ':' + token;
 if (mintBlocks.has(key)) return mintBlocks.get(key);
 const {url, span} = LOGS[chain], zero = '0x' + '0'.repeat(64);
 let found = null, misses = 0;
 for (let to = head; to > head - (MINT_SCAN[chain] || 600_000) && to > 0; to -= span) {
  const from = Math.max(0, to - span + 1);
  const list = await rpc(chain, 'eth_getLogs', [{address: token, topics: [TRANSFER, zero], fromBlock: hex(from), toBlock: hex(to)}], url || undefined);
  if (list.length) { found = Math.min(...list.map(l => Number(BigInt(l.blockNumber)))); misses = 0; }
  else if (found != null && ++misses >= 2) break; // past the launch: two empty steps before the earliest mint
 }
 if (found != null) mintBlocks.set(key, found);
 return found;
}
const isContract = async (chain, a) => { const code = await rpc(chain, 'eth_getCode', [a, 'latest']).catch(() => '0x'); return code !== '0x' && !code.startsWith('0xef0100'); };
async function replay(job) {
 const key = job.chain + ':' + job.token;
 let s = books.get(key);
 const head = Number(await rpc(job.chain, 'eth_blockNumber', []));
 if (!s || s.next == null) {
  const block = job.createdBlock > 0 ? Math.max(0, job.createdBlock - 2) : job.createdMs > 0 ? (await blockAt(job.chain, job.createdMs)).block : await mintBlock(job.chain, job.token, head);
  if (block == null) throw Error('creation block not found');
  const {supply, decimals} = await supplyOf(job.chain, job.token, job.decimals);
  if (!(supply > 0)) return;
  s = {book: null, next: block, at: 0, decimals, supply, contracts: new Set(), checked: new Set(), creator: job.creator?.toLowerCase()};
 }
 const list = await logs(job.chain, job.token, s.next, head);
 for (const l of list) {
  if (!l.topics?.[1] || !l.topics?.[2]) continue; // not an ERC-20 Transfer (e.g. a 721-style event with fewer topics)
  const from = '0x' + l.topics[1].slice(26), to = '0x' + l.topics[2].slice(26), amount = Number(BigInt(l.data || '0x0')) / 10 ** s.decimals, block = Number(BigInt(l.blockNumber));
  if (!s.book) {
   // Launch = first transfer seen (the mint); sniper window ~ 3s of blocks.
   const window = {'56': 7, '8453': 2, '4663': 30, '99901': 7}[job.chain] || 2;
   s.book = new HolderBook({supply: s.supply, creator: s.creator, launchMark: block, sniperWindow: window, exclude: [...INFRA, job.token]});
  }
  s.book.apply(from, -amount, block);
  s.book.apply(to, amount, block, from === ZERO);
 }
 s.next = head + 1;
 if (s.book) {
  // Largest holders that are contracts (curve / pool / locker / router) don't count as holders.
  const top = [...s.book.balances.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([w]) => w).filter(w => !s.checked.has(w));
  for (const w of top) { s.checked.add(w); if (await isContract(job.chain, w)) { s.contracts.add(w); s.book.exclude.add(w); s.book.balances.delete(w); s.book.devs.delete(w); } }
  s.tags = s.book.stats();
 }
 s.at = Date.now();
 books.set(key, s);
 while (books.size > MAX_TRACKED) books.delete(books.keys().next().value);
 if (s.tags) listener(job.chain);
}

// ---- Ethereum: Blockscout --------------------------------------------------------------------------------
async function blockscout(job) {
 const key = job.chain + ':' + job.token;
 const get = p => fetch('https://eth.blockscout.com/api/v2/tokens/' + job.token + p, {signal: AbortSignal.timeout(12000), headers: {accept: 'application/json'}}).then(r => r.ok ? r.json() : null);
 const [info, holders] = await Promise.all([get(''), get('/holders')]);
 if (!info) { books.set(key, {at: Date.now(), tags: books.get(key)?.tags}); return; }
 const supply = Number(info.total_supply) || 0, items = holders?.items || [];
 const wallets = items.filter(h => !h.address?.is_contract && !INFRA.has(String(h.address?.hash).toLowerCase()));
 const tags = {};
 if (Number(info.holders_count) > 0) tags.totalHolders = String(info.holders_count);
 if (supply > 0 && wallets.length) tags.top10HoldingsPercent = String(Math.min(100, wallets.slice(0, 10).reduce((s, h) => s + Number(h.value), 0) / supply * 100));
 if (supply > 0 && job.creator) { const d = items.find(h => String(h.address?.hash).toLowerCase() === job.creator.toLowerCase()); tags.devHoldingsPercent = String(d ? Number(d.value) / supply * 100 : 0); }
 books.set(key, {at: Date.now(), tags});
 if (typeof info.icon_url === 'string' && /^https?:/.test(info.icon_url)) extras.set(key, {...(extras.get(key) || {}), at: Date.now(), image: info.icon_url});
 books.set(key, {...books.get(key), list: items.filter(h => !INFRA.has(String(h.address?.hash).toLowerCase())).slice(0, 50).map(h => ({holderWalletAddress: String(h.address?.hash || '').toLowerCase(), holdAmount: String(Number(h.value) / 10 ** (Number(info.decimals) || 18)), holdPercent: supply > 0 ? String(Number(h.value) / supply * 100) : '', totalPnlUsd: ''}))});
 if (Object.keys(tags).length || info.icon_url) listener(job.chain);
}

// ---- four.meme detail ------------------------------------------------------------------------------------
async function fourDetail(job) {
 const key = job.chain + ':' + job.token;
 const r = await fourFetch('https://four.meme/meme-api/v1/private/token/get/v2?address=' + job.token, {headers: {accept: 'application/json'}});
 if (!r || r.status === 429) { imgQueue.set(key, job); return; } // gate busy / paused: later
 const d = (await r.json())?.data;
 const x = {at: Date.now()};
 if (d) {
  if (typeof d.image === 'string' && /^https?:/.test(d.image)) x.image = d.image;
  x.social = Object.fromEntries(Object.entries({x: d.twitterUrl, website: d.webUrl, telegram: d.telegramUrl}).filter(([, v]) => typeof v === 'string' && /^https?:/.test(v)));
  if (Number(d.tokenPrice?.holderCount) > 0) x.holders = String(d.tokenPrice.holderCount);
 }
 extras.set(key, x);
 while (extras.size > 2000) extras.delete(extras.keys().next().value);
 if (x.image || x.holders || Object.values(x.social || {}).some(Boolean)) listener(job.chain);
}

// ---- Flap tokens: metaURI() on the token -> IPFS metadata (image is a bare CID) ---------------------------------
async function flapDetail(job) {
 const key = job.chain + ':' + job.token;
 const raw = await rpc(job.chain, 'eth_call', [{to: job.token, data: '0x67605787'}, 'latest']).catch(() => null);
 const cid = raw && Buffer.from(raw.slice(2), 'hex').toString('latin1').match(/(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{50,})/)?.[1];
 const meta = cid ? await fetchTokenMeta('ipfs://' + cid) : null;
 const x = {at: Date.now(), ...(meta?.image ? {image: meta.image} : {}), social: Object.fromEntries(Object.entries({x: meta?.x, website: meta?.website, telegram: meta?.telegram}).filter(([, v]) => v))};
 extras.set(key, x);
 if (x.image || Object.values(x.social || {}).some(Boolean)) listener(job.chain);
}

// ---- Any token: metadata getters launchpad tokens expose on-chain (Zora/Doppler tokenURI, Clanker imageUrl /
// metadata, Flap metaURI, Pons getTokenInfo, contractURI) -> image URL, or a JSON/IPFS document holding one.
const GETTERS = ['0xaba83150', '0x3c130d90', '0xe8a3d485', '0x67605787', '0x392f37e9', '0xf3ccaac0', '0xfb7f21eb', '0x6bb38b28', '0xabb1dc44', '0x135d088d'];
const URLISH = /(ipfs:\/\/[A-Za-z0-9]{40,}[^\s"'\x00-\x1f]*|data:application\/json[^\x00-\x1f]{20,}|https?:\/\/[^\s"'\x00-\x1f]{8,}|\b(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{50,})\b|\{[^\x00-\x1f]*"image"[^\x00-\x1f]*\})/g;
const looksImage = u => /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(u) || /imagedelivery|\/images?\//i.test(u);
async function metaDetail(job) {
 const key = job.chain + ':' + job.token;
 const x = {at: Date.now(), social: {}};
 // A metadata URI the launchpad already published (Pangea / Sender / EtherStreet APIs) goes first.
 if (job.metadataUri) {
  const meta = await fetchTokenMeta(job.metadataUri).catch(() => null);
  if (meta) {
   if (meta.image) x.image = meta.image;
   Object.assign(x.social, Object.fromEntries(Object.entries({x: meta.x, website: meta.website, telegram: meta.telegram}).filter(([, v]) => v)));
  }
 }
 for (const sel of x.image || job.socialsOnly ? [] : GETTERS) {
  const raw = await rpc(job.chain, 'eth_call', [{to: job.token, data: sel}, 'latest']).catch(() => null);
  if (!raw || raw.length < 130) continue;
  const text = Buffer.from(raw.slice(2), 'hex').toString('utf8');
  for (const m of text.matchAll(URLISH)) {
   let u = m[1].replace(/[^ -~]+$/g, '');
   if (u.startsWith('{')) { try { const j = JSON.parse(u); if (j.image) u = String(j.image); else continue; } catch { continue; } }
   if (/^(Qm|baf)/.test(u)) u = 'ipfs://' + u;
   if (/(twitter|x)\.com\/|t\.me\//i.test(u)) { if (/t\.me/.test(u)) x.social.telegram ||= u; else x.social.x ||= u; continue; }
   if (looksImage(u)) { x.image = imageUrl(u); break; }
   const meta = await fetchTokenMeta(u).catch(() => null);
   if (meta) {
    Object.assign(x.social, Object.fromEntries(Object.entries({x: meta.x, website: meta.website, telegram: meta.telegram}).filter(([, v]) => v)));
    if (meta.image) { x.image = meta.image; break; }
   }
  }
  if (x.image) break;
 }
 const previous = extras.get(key);
 extras.set(key, {...previous, ...x, social: {...previous?.social,...x.social}});
 while (extras.size > 4000) extras.delete(extras.keys().next().value);
 if (x.image || Object.values(x.social || {}).some(Boolean)) listener(job.chain);
}

// ---- Lane: newest request first, one at a time (four.meme detail jobs are cheap and run beside it) -------------
// Concurrent holder reads per chain (BSC log reads are heavy; Base / Ethereum / Robinhood take a few at once).
const LANES = {'56': 1, '8453': 3, '1': 3, '4663': 2, '99901': 2};
const busy = new Map();
const lastError = new Map(); // chain:token -> last replay / Blockscout error (diagnostics)
/** Holder pipeline state of one token (diagnostics endpoint). */
export function evmHolderState(chain, token) {
 const key = chain + ':' + String(token).toLowerCase(), s = books.get(key), q = queue.get(key);
 return {queued: q ? {kind: q.kind, page: !!q.page, priority: !!q.priority} : null, queueSize: queue.size, busy: busy.get(String(chain)) || 0, at: s?.at, wallets: s?.book?.balances?.size ?? s?.list?.length ?? 0, next: s?.next, error: lastError.get(key)};
}
let imgBusy = 0, fourBusy = false, fourPauseUntil = 0, fourLast = 0;
setInterval(() => {
 // four.meme answers 429 to bursts: one detail request per 1.5s, a minute's pause after a 429.
 if (!fourBusy && !fourPaused() && Date.now() - fourLast > 6000) {
  const k = [...imgQueue.keys()].reverse().find(k => imgQueue.get(k).kind === 'four');
  if (k) { const job = imgQueue.get(k); imgQueue.delete(k); fourBusy = true; fourLast = Date.now(); fourDetail(job).catch(() => extras.set(k, {...(extras.get(k) || {}), at: Date.now()})).finally(() => { fourBusy = false; }); }
 }
 while (imgBusy < 8) { // image jobs are cheap RPC / IPFS reads; 4 left busy BSC columns behind
  const k = [...imgQueue.keys()].reverse().find(k => imgQueue.get(k).kind !== 'four');
  if (!k) break;
  const job = imgQueue.get(k);
  imgQueue.delete(k); imgBusy++;
  (job.kind === 'flap' ? flapDetail(job) : metaDetail(job))
   .catch(() => extras.set(k, {...(extras.get(k) || {}), at: Date.now()}))
   .finally(() => { imgBusy--; });
 }
 // One replay at a time per chain (BSC log reads take ~10s each; other chains keep moving).
 // First cards of a column first, then the rest (newest request first within each group).
 const keys = [...queue.keys()].reverse();
 // The token page being viewed goes before every card.
 for (const k of [...keys.filter(k => queue.get(k).page), ...keys.filter(k => !queue.get(k).page && queue.get(k).priority), ...keys.filter(k => !queue.get(k).page && !queue.get(k).priority)]) {
  const job = queue.get(k);
  // A token page being viewed gets one lane more than the chain's card lanes, so it never waits behind a long replay.
  if ((busy.get(job.chain) || 0) >= (LANES[job.chain] || 1) + (job.page ? 1 : 0)) continue;
  queue.delete(k); busy.set(job.chain, (busy.get(job.chain) || 0) + 1);
  (job.kind === 'blockscout' ? blockscout(job) : replay(job))
   .catch(e => { const key = job.chain + ':' + job.token; lastError.set(key, String(e?.message || e).slice(0, 200)); const st = books.get(key); if (st) st.at = Date.now(); else books.set(key, {at: Date.now()}); })
   .finally(() => busy.set(job.chain, (busy.get(job.chain) || 1) - 1));
 }
}, 400).unref?.();

// ---- DexScreener batch (30 tokens per call): image of tokens with a DexScreener profile -------------------
// Cards still without a logo after their own metadata was read are asked here, one batch per chain every 3s.
const dsWant = new Map(); // chain -> Set(token)
const dsDone = new Map(); // chain:token -> time
const DS_CHAIN = {'56': 'bsc', '8453': 'base', '1': 'ethereum', '4663': 'robinhood', '99901': 'elysium'};
export function wantDexImage(chain, token) {
 const key = chain + ':' + token;
 if (!DS_CHAIN[chain] || extras.get(key)?.image || Date.now() - (dsDone.get(key) || 0) < 10 * 60_000) return;
 if (!dsWant.has(chain)) dsWant.set(chain, new Set());
 dsWant.get(chain).add(token);
}
let dsTurn = 0;
setInterval(async () => {
 const chains = [...dsWant.keys()].filter(c => dsWant.get(c).size);
 if (!chains.length) return;
 const chain = chains[dsTurn++ % chains.length], set = dsWant.get(chain);
 const batch = [...set].slice(-30);
 for (const t of batch) { set.delete(t); dsDone.set(chain + ':' + t, Date.now()); }
 if (dsDone.size > 20000) dsDone.delete(dsDone.keys().next().value);
 try {
  const r = await fetch(`https://api.dexscreener.com/tokens/v1/${DS_CHAIN[chain]}/${batch.join(',')}`, {signal: AbortSignal.timeout(10000)});
  if (!r.ok) return;
  let changed = false;
  for (const p of await r.json()) {
   const token = String(p.baseToken?.address || '').toLowerCase(), image = p.info?.imageUrl;
   if (!batch.includes(token) || typeof image !== 'string' || !/^https?:/.test(image)) continue;
   const key = chain + ':' + token;
   if (extras.get(key)?.image) continue;
   extras.set(key, {...(extras.get(key) || {}), at: Date.now(), image}); changed = true;
  }
  if (changed) listener(chain);
 } catch { /* next round */ }
}, 3000).unref?.();

// ---- four.meme list sweep: 40 tokens (image + holder count) per request, so per-token detail calls stay rare ----
// four.meme bans an IP for 15 minutes after a burst; every four.meme call shares fourPauseUntil and honours the
// "remain Ns" it reports.
const FOUR_LISTS = [{type: 'NEW', listType: 'NOR'}, {type: 'PROGRESS', listType: 'NOR'}, {type: 'NEW', listType: 'NOR_DEX'}, {type: 'HOT', listType: 'NOR'}];
const fourImage = img => typeof img !== 'string' || !img ? undefined : /^https?:/.test(img) ? img : img.startsWith('/') ? 'https://static.four.meme' + img : undefined;
let fourTurn = 0, fourWanted = 0;
setInterval(async () => {
 if (fourPaused() || Date.now() - fourWanted > 60_000) return; // only while BSC cards ask
 const list = FOUR_LISTS[fourTurn++ % FOUR_LISTS.length];
 try {
  fourLast = Date.now();
  const r = await fourFetch('https://four.meme/meme-api/v1/public/token/search', {method: 'POST', headers: {'content-type': 'application/json', accept: 'application/json'}, body: JSON.stringify({...list, pageIndex: 1, pageSize: 100, sort: 'DESC'})});
  if (!r || !r.ok) return;
  const body = await r.json().catch(() => null);
  if (!Array.isArray(body?.data)) return;
  let changed = false;
  for (const t of body.data) {
   const token = String(t.tokenAddress || '').toLowerCase(), key = '56:' + token, image = fourImage(t.img);
   if (!/^0x[0-9a-f]{40}$/.test(token)) continue;
   const old = extras.get(key) || {};
   const next = {...old, at: Date.now(), ...(image ? {image} : {}), ...(Number(t.hold) > 0 ? {holders: String(t.hold)} : {})};
   if (next.image !== old.image || next.holders !== old.holders) changed = true;
   extras.set(key, next);
   imgQueue.delete(key);
  }
  if (changed) listener('56');
 } catch { /* next turn */ }
}, 15_000).unref?.();

/** Largest holders of an EVM token for its page: from the replayed Transfer book (contracts left out) or Blockscout
 *  (Ethereum). Null until one exists; asking queues a priority replay. */
export function evmHolderList(chain, token, createdMs, creator, createdBlock) {
 chain = String(chain); token = String(token).toLowerCase();
 const s = books.get(chain + ':' + token);
 if (s?.list?.length) return s.list;
 if (s?.book?.balances?.size && s.supply > 0)
  return [...s.book.balances].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 50).map(([w, v]) => ({holderWalletAddress: w, holdAmount: String(v), holdPercent: String(v / s.supply * 100), totalPnlUsd: ''}));
 evmHolders(chain, token, {createdMs, createdBlock, creator, priority: true, page: true});
 return null;
}
