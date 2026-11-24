// Holder count, top-10 share, image and social links for any token (all chains) from GeckoTerminal's free token-info endpoint,
// through terminal-free.mjs's paced lane (newest request first) and cached 10 minutes. Used when the card's own
// sources (stream holder book, OKX, Helius) have nothing.
import {cachedGecko} from './terminal-free.mjs';
import {geckoNetwork, isEvm} from '../shared/chains.mjs';
import {rememberTokenLinks} from './token-socials.mjs';
const results = new Map();
let listener = () => {};
export const setGeckoInfoListener = fn => { listener = fn; };
function socialUrl(value, host) {
 if (typeof value !== 'string') return undefined;
 const text = value.trim();
 if (/^https?:\/\//i.test(text)) return text;
 if (host && /^@?[a-zA-Z0-9_]+$/.test(text)) return 'https://' + host + '/' + text.replace(/^@/,'');
 return undefined;
}

export function geckoTokenLinks(attributes) {
 return {
  website: (Array.isArray(attributes.websites) ? attributes.websites : []).map(value => socialUrl(value)).find(Boolean),
  x: socialUrl(attributes.twitter_handle,'x.com'),
  telegram: socialUrl(attributes.telegram_handle,'t.me'),
 };
}

export function geckoInfo(chain, address) {
 const a = isEvm(chain) ? String(address).toLowerCase() : String(address), key = chain + ':' + a;
 const hit = results.get(key);
 if (!hit || (Date.now() - hit.at > 600000 && !hit.loading)) {
  results.set(key, {...hit, at: hit?.at || 0, loading: true});
  cachedGecko(`/networks/${geckoNetwork(chain)}/tokens/${a}/info`, 600000).then(body => {
   const x = body?.data?.attributes || {}, h = x.holders || {};
   const info = {holders: Number(h.count) > 0 ? String(h.count) : undefined, top10: h.distribution_percentage?.top_10 != null ? String(h.distribution_percentage.top_10) : undefined,
    image: typeof x.image_url === 'string' && /^https?:/.test(x.image_url) && !/missing/.test(x.image_url) ? x.image_url : undefined};
   const linksChanged = rememberTokenLinks(chain,a,geckoTokenLinks(x));
   const changed = JSON.stringify(info) !== JSON.stringify(results.get(key)?.info);
   results.set(key, {at: Date.now(), info});
   if (linksChanged || (changed && (info.holders || info.top10 || info.image))) listener(chain);
  }).catch(() => results.set(key, {at: Date.now(), info: hit?.info}));
 }
 return hit?.info;
}
