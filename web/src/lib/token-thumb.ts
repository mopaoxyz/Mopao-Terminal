/**
 * Small token thumbnail through a public image resizer (wsrv.nl): launchpad images are often multi-MB originals on
 * IPFS, which made the card image appear seconds after the card. Local paths and data: URLs are used as they are;
 * the caller falls back to the original URL if the resizer fails.
 */
export function tokenThumb(url: string, size = 96): string {
  if (!/^https?:\/\//.test(url) || /wsrv\.nl/.test(url)) return url;
  return `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=${size}&h=${size}&fit=cover&output=webp&q=80`;
}
const preloaded = new Set<string>();
/** Start downloading a card image before the card renders. */
export function preloadThumb(url?: string) {
  if (!url || preloaded.has(url) || typeof Image === 'undefined') return;
  preloaded.add(url);
  if (preloaded.size > 3000) preloaded.clear();
  const img = new Image();
  img.decoding = 'async';
  img.src = tokenThumb(url);
}
