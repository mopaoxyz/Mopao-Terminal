import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, ChevronDown, Search, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FEATURED, NETWORKS, nativeToken, network, tokenKey, type BridgeToken } from '../lib/bridge-tokens';
import { useMopaoWallet } from '../lib/mopao-wallet';
import { findStock } from '../lib/stocks';
import { MOPAO_LISTED_TOKEN_ADDRESSES } from '../lib/mopao-listing';
import { usePortfolioSnapshot, type PortfolioAsset } from '../lib/portfolio-data';

export function TokenLogo({ token, badge = true }: { token: BridgeToken; badge?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  return <span className="bx-logo">
    {token.logo && broken !== token.logo ? <img src={token.logo} alt="" onError={() => setBroken(token.logo)} /> : <i aria-hidden="true">{token.symbol.slice(0, 1).toUpperCase()}</i>}
    {badge && <img className="bx-logo-chain" src={network(token.chain).logo} alt="" />}
  </span>;
}

const short = (address: string) => address.slice(0, 6) + '…' + address.slice(-4);

export function TokenPicker({ label, value, onPick, disabled }: { label: string; value: BridgeToken; onPick: (token: BridgeToken) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <div className="bx-picker">
    <button type="button" className="bx-chip" disabled={disabled} aria-label={`${label}: ${value.symbol} on ${network(value.chain).name}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <TokenLogo token={value} /><span><b>{value.symbol}</b><small>{network(value.chain).name}</small></span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && createPortal(<TokenDialog label={label} value={value} onClose={() => setOpen(false)} onPick={token => { onPick(token); setOpen(false); }} />, document.body)}
  </div>;
}

const isCoin = (address: string) => /^(0x0{40}|1{32})$/.test(address);
const amountText = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: v < 1 ? 6 : v < 1000 ? 4 : 0 });
const dollars = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export async function searchTokens(chain: string, q: string, signal?: AbortSignal) {
  const response = await fetch('/api/bridge/tokens?' + new URLSearchParams({ chain, q }), { signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Token search unavailable');
  // Verified by contract address when it is an issuer's stock token or on the MOPAO Listed set, whatever the search provider says.
  return (body.tokens as BridgeToken[]).map(t => {
    const official = findStock(t.chain, t.address);
    const name = official?.stock.name ?? t.name.replaceAll('&amp;', '&');
    if (official) return { ...t, name, symbol: official.token.symbol, logo: official.stock.logo ?? t.logo, verified: true };
    return { ...t, name, verified: t.verified || (t.chain === '4663' && MOPAO_LISTED_TOKEN_ADDRESSES.has(t.address.toLowerCase())) };
  });
}

function TokenDialog({ label, value, onPick, onClose }: { label: string; value: BridgeToken; onPick: (token: BridgeToken) => void; onClose: () => void }) {
  const [chain, setChain] = useState(value.chain);
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [missing, setMissing] = useState('');
  useEffect(() => { const timer = setTimeout(() => setTerm(text.trim()), 300); return () => clearTimeout(timer); }, [text]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const search = useQuery({ queryKey: ['bridge-tokens', chain, term], staleTime: 60_000, retry: 1, queryFn: ({ signal }) => searchTokens(chain, term, signal) });
  const wallet = useMopaoWallet();
  const owner = chain === '501' ? wallet.solAddress : wallet.evmAddress;
  const holdings = usePortfolioSnapshot(chain, owner);

  // Our own entries come first and replace the search provider's copy of the same token.
  const needle = term.toLowerCase();
  const matches = (t: { symbol: string; name?: string; address: string }) => !needle || t.symbol.toLowerCase().includes(needle) || Boolean(t.name?.toLowerCase().includes(needle)) || t.address.toLowerCase() === needle;
  const featured = FEATURED[chain] ?? [];
  const pinned = featured.filter(matches);
  const known = new Set(pinned.map(tokenKey));
  // With no search typed: coin first, then stablecoins, then the provider's order. A typed search keeps relevance order.
  const STABLES = ['USDC', 'USDT', 'USDG', 'DAI', 'USDE', 'PYUSD'];
  const rank = (t: BridgeToken) => isCoin(t.address) ? 0 : STABLES.includes(t.symbol.toUpperCase()) && t.verified ? 1 + STABLES.indexOf(t.symbol.toUpperCase()) / 10 : 2;
  const fromSearch = (search.data ?? []).filter(t => !known.has(tokenKey(t)));
  const found = [...pinned, ...(needle ? fromSearch : [...fromSearch].sort((a, b) => rank(a) - rank(b)))];
  const sameAsset = (a: PortfolioAsset, t: BridgeToken) => a.native ? isCoin(t.address) : t.address.toLowerCase() === a.address.toLowerCase();
  const held = (holdings.data?.assets ?? [])
    .filter(a => !a.risk && Number(a.balance) > 0 && (a.native || (a.value ?? 0) >= 0.01))
    .map(a => ({ asset: a, token: a.native ? nativeToken(chain) : [...featured, ...(search.data ?? [])].find(t => sameAsset(a, t)) }))
    .filter(h => h.asset.native || h.token?.verified)
    .filter(h => matches(h.token ?? h.asset))
    .sort((a, b) => (b.asset.value ?? 0) - (a.asset.value ?? 0))
    .slice(0, 5);
  const rest = found.filter(t => !held.some(h => sameAsset(h.asset, t)));

  // A holding that is not in the list yet is looked up by its contract, for its decimals and logo.
  async function pickHeld(asset: PortfolioAsset, token?: BridgeToken) {
    if (token) return onPick(token);
    setMissing('');
    const hit = (await searchTokens(chain, asset.address).catch(() => [])).find(t => sameAsset(asset, t));
    if (hit) onPick(hit); else setMissing(`${asset.symbol} cannot be swapped here yet.`);
  }

  const row = (token: BridgeToken | undefined, symbol: string, detail: string, address: string, right?: PortfolioAsset) => <>
    <TokenLogo token={token ?? { chain, address, symbol, name: symbol, decimals: 0, logo: null, verified: false }} badge={false} />
    <span className="bx-token-name">
      <b>{symbol}{token && (token.verified ? <BadgeCheck size={14} className="is-ok" aria-label="Verified" /> : <TriangleAlert size={13} className="is-risk" aria-label="Unverified" />)}</b>
      <small><span>{detail.split(' • ')[0]}</span>{!isCoin(address) && !token?.verified && <code>{short(address)}</code>}</small>
    </span>
    {right && <span className="bx-token-held"><b>{amountText(Number(right.balance))}</b>{right.value != null && <small>{dollars(right.value)}</small>}</span>}
  </>;

  return <div className="bx-modal" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="bx-dialog" role="dialog" aria-modal="true" aria-label={label}>
      <header><h3>{label}</h3><button type="button" className="bx-close" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
      <div className="bx-dialog-body">
        <nav className="bx-chains" role="tablist" aria-label="Network">
          <p>Network</p>
          {NETWORKS.map(n => <button type="button" role="tab" key={n.id} aria-selected={chain === n.id} onClick={() => { setChain(n.id); setMissing(''); }}><img src={n.logo} alt="" /><span>{n.name}</span></button>)}
        </nav>
        <div className="bx-pane">
          <label className="bx-search"><Search size={17} aria-hidden="true" /><input autoFocus value={text} onChange={e => setText(e.target.value)} placeholder="Search token or paste address" aria-label="Search token" spellCheck={false} /></label>
          {missing && <p className="bx-warn">{missing}</p>}
          <div className="bx-tokens">
            {held.length > 0 && <><p>Your tokens</p><ul>{held.map(h => <li key={h.asset.address}><button type="button" aria-current={Boolean(h.token) && tokenKey(h.token!) === tokenKey(value)} onClick={() => void pickHeld(h.asset, h.token)}>{row(h.token, h.token?.symbol ?? h.asset.symbol, h.token?.name ?? '', h.asset.address, h.asset)}</button></li>)}</ul></>}
            {rest.length > 0 && <><p>{term ? 'Results' : 'Popular on ' + network(chain).name}</p><ul>{rest.map(t => <li key={tokenKey(t)}><button type="button" aria-current={tokenKey(t) === tokenKey(value)} onClick={() => onPick(t)}>{row(t, t.symbol, t.name, t.address)}</button></li>)}</ul></>}
            {search.isFetching && <div className="bx-tokens-note">Searching…</div>}
            {search.isError && <div className="bx-tokens-note">Search is unavailable right now.</div>}
            {!search.isFetching && !search.isError && !rest.length && !held.length && <div className="bx-tokens-note">No token found. Try pasting the contract address.</div>}
          </div>
        </div>
      </div>
    </div>
  </div>;
}
