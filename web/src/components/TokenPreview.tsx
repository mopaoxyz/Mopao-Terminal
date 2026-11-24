import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { tokenThumb } from '../lib/token-thumb';
import { chainMeta } from '../lib/chains';

// Axiom-style avatar hover: the token image at full size plus "Similar Tokens" (same ticker or name) among the tokens
// currently loaded in any Trenches column, highest market cap first.
export type PreviewToken = {chainIndex: string; tokenAddress?: string; tokenContractAddress?: string; symbol: string; name: string; logoUrl?: string; createdTimestamp?: string; market?: {marketCapUsd?: string}; bondingPercent?: string; tags?: {totalHolders?: string}};
const seen = new Map<string, PreviewToken>();
const addr = (t: PreviewToken) => (t.tokenAddress ?? t.tokenContractAddress ?? '').toLowerCase();
const norm = (s?: string) => String(s ?? '').toLowerCase().replace(/^\$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
/** Columns report the rows they show, so any card can find look-alikes across all columns. */
export function rememberTokens(rows: PreviewToken[]) {
  for (const t of rows) seen.set(t.chainIndex + ':' + addr(t), t);
  if (seen.size > 3000) for (const k of [...seen.keys()].slice(0, seen.size - 3000)) seen.delete(k);
}
/** The Trenches card last seen for a token (any column), so its page can show the card's numbers at once. */
export function seenToken(chain: string, address: string): PreviewToken | undefined {
  return seen.get(chain + ':' + address.toLowerCase()) ?? [...seen.values()].find(t => t.chainIndex === chain && addr(t) === address.toLowerCase());
}
function similarTo(t: PreviewToken) {
  const s = norm(t.symbol), n = norm(t.name), self = t.chainIndex + ':' + addr(t);
  if (!s && !n) return [];
  return [...seen.entries()].filter(([k, o]) => k !== self && ((s && norm(o.symbol) === s) || (n && n.length > 2 && norm(o.name) === n)))
    .map(([, o]) => o).sort((a, b) => (Number(b.market?.marketCapUsd) || 0) - (Number(a.market?.marketCapUsd) || 0)).slice(0, 3);
}
const ms = (v?: string) => { const n = Number(v); return n > 0 && n < 1e12 ? n * 1000 : n; };
function age(v?: string) {
  const d = Date.now() - ms(v);
  if (!(d > 0)) return '';
  const m = d / 60000;
  return m < 60 ? `${Math.max(1, Math.floor(m))}m` : m < 1440 ? `${Math.floor(m / 60)}h` : m < 43200 ? `${Math.floor(m / 1440)}d` : `${Math.floor(m / 43200)}mo`;
}
const compact = (v?: string) => Number(v) > 0 ? '$' + new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2}).format(Number(v)) : '—';
const letterOf = (symbol: string) => (symbol.replace(/^\$/, '').match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase();

// The card's small thumbnail is already in the browser cache: it shows at once (scaled up) and the full image fades in
// over it once loaded. A full image that fails keeps the thumbnail; full images seen once open instantly afterwards.
const loadedFull = new Set<string>();
function PreviewImage({src, symbol}: {src?: string; symbol: string}) {
  const [thumbOk, setThumbOk] = useState(true);
  const [full, setFull] = useState<'loading' | 'ok' | 'failed'>(src && loadedFull.has(src) ? 'ok' : 'loading');
  useEffect(() => { setThumbOk(true); setFull(src && loadedFull.has(src) ? 'ok' : 'loading'); }, [src]);
  if (!src || (!thumbOk && full === 'failed')) return <div className="token-preview-letter">{letterOf(symbol)}</div>;
  return <>
    {thumbOk && full !== 'ok' && <img className="token-preview-thumbnail" src={tokenThumb(src)} alt="" onError={() => setThumbOk(false)} />}
    {full !== 'failed' && <img className={`token-preview-full${full === 'ok' ? ' is-loaded' : ''}`} src={src} alt="" decoding="async"
      onLoad={() => { loadedFull.add(src); setFull('ok'); }} onError={() => setFull('failed')} />}
  </>;
}

// Only one popover on screen: opening one closes the others (each column has its own hook).
const CLOSE_OTHERS = 'mopao:token-preview-open';
type Bound = {onMouseOver: (e: MouseEvent<HTMLElement>) => void; onMouseLeave: () => void};
/** One preview popover per column: `bind(token)` goes on the avatar, `node` renders the popover. */
export function useTokenPreview(): {bind: (t: PreviewToken) => Bound; node: ReactNode} {
  const [open, setOpen] = useState<{t: PreviewToken; x: number; y: number} | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const current = useRef('');
  const id = useRef(Math.random());
  const navigate = useNavigate();
  useEffect(() => {
    const onOther = (e: Event) => { if ((e as CustomEvent).detail !== id.current) { window.clearTimeout(timer.current); current.current = ''; setOpen(null); } };
    window.addEventListener(CLOSE_OTHERS, onOther);
    return () => { window.clearTimeout(timer.current); window.removeEventListener(CLOSE_OTHERS, onOther); };
  }, []);
  const close = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { current.current = ''; setOpen(null); }, 120); };
  // mouseover (not mouseenter): a pointer that came in over the launchpad / chain badge still opens it on the image.
  const bind = (t: PreviewToken): Bound => ({
    onMouseOver: e => {
      if (!window.matchMedia("(hover: hover)").matches) return;
      const key = t.chainIndex + ':' + addr(t);
      if ((e.target as Element).closest('.trench-badge')) { if (current.current !== key) window.clearTimeout(timer.current); return; }
      window.clearTimeout(timer.current);
      if (current.current === key) return;
      const el = e.currentTarget;
      timer.current = window.setTimeout(() => {
        const r = el.getBoundingClientRect(), w = 260, h = 380;
        const x = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
        const y = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6;
        current.current = key;
        window.dispatchEvent(new CustomEvent(CLOSE_OTHERS, {detail: id.current}));
        setOpen({t, x, y});
      }, 90);
    },
    onMouseLeave: close,
  });
  const similar = open ? similarTo(open.t) : [];
  const node = open ? createPortal(
    <div className="token-preview" style={{left: open.x, top: open.y}} onMouseEnter={() => window.clearTimeout(timer.current)} onMouseLeave={close}>
      <div className="token-preview-image"><PreviewImage key={open.t.logoUrl} src={open.t.logoUrl} symbol={open.t.symbol} /></div>
      {similar.length > 0 && <div className="token-preview-similar">
        <span>Similar Tokens</span>
        {similar.map(o => <button type="button" key={o.chainIndex + addr(o)} onClick={() => { current.current = ''; setOpen(null); navigate(`/trade/${o.chainIndex}/${addr(o)}`); }}>
          <span className="token-preview-thumb">{o.logoUrl ? <img src={tokenThumb(o.logoUrl)} alt="" /> : letterOf(o.symbol)}</span>
          <span className="token-preview-name"><b>{o.symbol}</b><small><img src={chainMeta(o.chainIndex).logo} alt="" />{compact(o.market?.marketCapUsd)}</small></span>
          <em>{age(o.createdTimestamp)}</em>
        </button>)}
      </div>}
    </div>, document.body) : null;
  return {bind, node};
}
