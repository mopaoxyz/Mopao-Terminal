// Token images for any Solana mint straight from the chain (free): the Metaplex metadata account (PDA of the mint)
// holds the metadata URI; Token-2022 mints (newer pump.fun launches) keep it in the mint's metadata extension.
// The URI's JSON gives the image. DexScreener only has images for tokens with a paid profile, so graduated and
// "first seen trading" tokens used to show letter avatars.
import {PublicKey} from '@solana/web3.js';
import {fetchTokenMeta} from './token-metadata.mjs';
const METAPLEX = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const rpc = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const cache = new Map();
async function accounts(keys) {
 const r = await fetch(rpc(), {method: 'POST', signal: AbortSignal.timeout(10000), headers: {'content-type': 'application/json'},
  body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [keys, {encoding: 'base64'}]})});
 const body = await r.json();
 if (body.error) throw Error(body.error.message);
 return body.result.value.map(v => v ? Buffer.from(v.data[0], 'base64') : null);
}
// Borsh string inside Metaplex metadata: u32 length + bytes (padded with \0).
function metaplexUri(data) {
 try {
  let o = 1 + 32 + 32;
  const read = () => { const n = data.readUInt32LE(o); o += 4; const s = data.subarray(o, o + n).toString('utf8').replace(/\0+$/, ''); o += n; return s; };
  read(); read(); return read().trim();
 } catch { return ''; }
}
const uriIn = data => data?.toString('latin1').match(/(https?:\/\/|ipfs:\/\/)[\x21-\x7e]{6,}/)?.[0] || '';
/** mint -> {image, x, telegram, website} for up to 100 mints (cached; misses are retried after 10 minutes). */
export async function solanaTokenImages(mints) {
 const out = new Map(), todo = [];
 for (const m of new Set(mints)) {
  const hit = cache.get(m);
  if (hit && (hit.meta || Date.now() - hit.at < 600000)) { if (hit.meta) out.set(m, hit.meta); } else todo.push(m);
 }
 for (let i = 0; i < todo.length; i += 100) {
  const part = todo.slice(i, i + 100);
  let pdas;
  try { pdas = part.map(m => PublicKey.findProgramAddressSync([Buffer.from('metadata'), METAPLEX.toBuffer(), new PublicKey(m).toBuffer()], METAPLEX)[0].toBase58()); }
  catch { continue; }
  const [metas, mintsData] = await Promise.all([accounts(pdas).catch(() => []), accounts(part).catch(() => [])]);
  await Promise.all(part.map(async (m, j) => {
   const uri = (metas[j] && metaplexUri(metas[j])) || uriIn(mintsData[j]);
   const meta = uri ? await fetchTokenMeta(uri).catch(() => null) : null;
   const available = meta?.image || meta?.website || meta?.x || meta?.telegram;
   cache.set(m, {at: Date.now(), meta: available ? meta : null});
   if (available) out.set(m, meta);
  }));
 }
 if (cache.size > 30000) cache.delete(cache.keys().next().value);
 return out;
}
