// Token metadata (name, image, socials) from a launchpad metadata URI: ipfs://, https:// or data:application/json.
// IPFS content is raced across gateways (first answer wins) so a card image lands in ~1s. ipfs.io, dweb.link,
// w3s.link and the public Pinata gateway moved to "service worker only" / 429 in 2026-11, so they are not used.
// flap.mypinata.cloud serves Flap's pins (BSC) in <1s where the generic gateways take 5-10s or time out.
export const GATEWAYS = ['https://pump.mypinata.cloud/ipfs/', 'https://flap.mypinata.cloud/ipfs/', 'https://ipfs.filebase.io/ipfs/', 'https://4everland.io/ipfs/'];
// Also a bare CID (Flap metadata stores "image": "bafk...").
export const cidOf = url => String(url).match(/\/ipfs\/([A-Za-z0-9]{40,}[^?#]*)/)?.[1] || String(url).match(/^ipfs:\/\/(?:ipfs\/)?(.+)/)?.[1] || String(url).match(/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{50,})$/)?.[1];
export async function raceFetch(url) {
 const cid = cidOf(url);
 if (!cid) return {res: await fetch(url, {signal: AbortSignal.timeout(8000)}), base: null};
 const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 8000);
 try {
  return await Promise.any(GATEWAYS.map(g => fetch(g + cid, {signal: ctrl.signal}).then(res => { if (!res.ok) throw Error(String(res.status)); return {res, base: g}; })));
 } finally { clearTimeout(timer); } // losers finish on their own; aborting would also cut the winner's body
}
/** Image URL usable by a browser: ipfs:// and dead gateways are rewritten to the gateway that answered (or the first one). */
export const imageUrl = (url, base) => {
 if (typeof url !== 'string' || !url) return '';
 const cid = cidOf(url);
 return cid ? (base || GATEWAYS[2]) + cid : /^https?:\/\//.test(url) ? url : '';
};
const pick = (...values) => values.find(v => typeof v === 'string' && /^https?:\/\//.test(v));
/** {image, website, x, telegram, description} or null. Accepts the common launchpad JSON shapes. */
export async function fetchTokenMeta(uri) {
 if (typeof uri !== 'string') return null;
 let meta, base = null;
 try {
  if (uri.startsWith('data:application/json')) {
   const [head, body] = uri.split(',', 2);
   meta = JSON.parse(head.includes('base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body));
  } else if (/^(https?|ipfs):\/\//.test(uri)) {
   const r = await raceFetch(uri); base = r.base;
   const type = r.res.headers.get('content-type') || '';
   if (/^image\//.test(type)) return {image: base ? base + cidOf(uri) : uri};
   meta = await r.res.json();
  } else return null;
 } catch { return null; }
 if (!meta || typeof meta !== 'object') return null;
 // fobo.fun puts socials under links: {x, telegram, website}.
 const obj = meta.links && !Array.isArray(meta.links) && typeof meta.links === 'object' ? meta.links : {};
 const links = Array.isArray(meta.social_links) ? meta.social_links : Array.isArray(meta.socials) ? meta.socials : [];
 const link = re => links.find(l => re.test(String(l?.label || l?.type || l?.name || '')) || re.test(String(l?.url || '')))?.url;
 const image = imageUrl(meta.image || meta.image_url || meta.imageUrl || meta.image_hash || meta.logo || meta.icon || meta.properties?.files?.[0]?.uri, base);
 return {
  image,
  website: pick(obj.website, meta.website, meta.external_url, meta.properties?.website, link(/web|site/i)),
  x: pick(obj.x, obj.twitter, meta.twitter, meta.x, meta.properties?.twitter, link(/twitter|^x$|x\.com/i)),
  telegram: pick(obj.telegram, meta.telegram, meta.properties?.telegram, link(/telegram|t\.me/i)),
  description: typeof meta.description === 'string' ? meta.description.slice(0, 280) : undefined,
 };
}
