import {Link, useNavigate} from 'react-router-dom';
import {useEffect, useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {paymentAssets} from './PayFrom';
import './portfolio-pro.css';
import networkCatalog from '../lib/portfolio-networks.json';
import {Share2} from 'lucide-react';
import {exportPnlCard} from '../lib/export-pnl-card';
import {PNL_CARD_PREVIEW} from '../lib/site';
import {assetKey, formatUsd, pnlClass, spamFree, suspectedSpam, type PortfolioSnapshot, type PortfolioHistory, type PortfolioPosition} from '../lib/portfolio-data';
import {compactPrice} from '../lib/compact-price';
import {compactNumber} from './TerminalData';
import {TRADE_CHAINS} from '../lib/chains';

const DUST_USD = 0.01;
const HIDE_DUST_KEY = 'mopao.portfolio.hide-dust';
const sameAddress = (chain: string, a: string, b: string) => chain === '501' ? a === b : a.toLowerCase() === b.toLowerCase();
const chainLogo = (chain: string) => networkCatalog.find(n => n.id === chain)?.logo ?? null;

/** Token logo: known payment/native assets first, then the token metadata endpoint used by the trade page. */
export function TokenIdentity({chain, address, symbol, showChain, logoHint}: {chain: string; address: string; symbol: string; showChain?: boolean; logoHint?: string | null}) {
  const payment = ['501', '56'].includes(chain) ? paymentAssets(chain).find(asset => sameAddress(chain, asset.address, address) || (!address && asset.symbol === symbol)) : undefined;
  const native = !address ? networkCatalog.find(n => n.id === chain) : undefined;
  // Native coins keep the network logo; the network name under the symbol tells ETH on Base from ETH on Robinhood.
  // MOPAO has no logo at the metadata sources yet, so it ships with the app.
  const own = chain !== '4663' ? undefined
    : address.toLowerCase() === '0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096' ? '/mopao-token-logo.png'
    : address.toLowerCase() === '0x5fc5360d0400a0fd4f2af552add042d716f1d168' ? '/usdg-logo.svg' : undefined;
  const known = own || payment?.logo || native?.logo;
  const meta = useQuery({queryKey: ['token-logo', chain, address], enabled: !known && Boolean(address), staleTime: 3_600_000, retry: 0,
    queryFn: async ({signal}) => { const r = await fetch(`/api/trenches/quote?chain=${chain}&address=${encodeURIComponent(address)}`, {signal}); if (!r.ok) throw new Error('No metadata'); return (await r.json()) as {logo?: string; name?: string}; }});
  const [broken, setBroken] = useState(false);
  const logo = known || (!broken ? meta.data?.logo || logoHint : undefined);
  // A native coin already is the chain logo; only tokens get the small chain badge.
  const badge = showChain && address ? chainLogo(chain) : null;
  return <span className="pf-token">
    <span className="pf-avatar">{logo ? <img src={logo} alt="" onError={() => setBroken(true)}/> : <span className="portfolio-token-initial">{symbol.slice(0, 2)}</span>}{badge && <img className="pf-chain-badge" src={badge} alt=""/>}</span>
    <span className="pf-token-name"><strong>{symbol}</strong>{native ? <small>{native.name}</small> : meta.data?.name && meta.data.name !== symbol && <small>{meta.data.name}</small>}</span>
  </span>;
}
function ShareCard({position}: {position: PortfolioPosition}) {
  const pnl = position.closed ? position.realized : position.pnl;
  if (!PNL_CARD_PREVIEW || pnl === null) return null;
  return <button type="button" className="pf-share-card" aria-label={'Download PnL card for ' + position.symbol} title="Download PnL card"
    onClick={event => { event.stopPropagation(); const tokenLogo = event.currentTarget.closest('tr')?.querySelector<HTMLImageElement>('.pf-avatar img:not(.pf-chain-badge)')?.src;
      void exportPnlCard({tokenLogo, symbol: position.symbol, network: networkCatalog.find(n => n.id === position.chain)?.name ?? 'Mopao Terminal', closed: position.closed, pnl, percent: position.pnlPercent, bought: position.bought, sold: position.sold, value: position.value}).catch(() => {}); }}><Share2 size={13}/></button>;
}
function Profit({value, percent}: {value: number | null; percent?: number | null}) {
  return <span className={pnlClass(value)}>{formatUsd(value, true)}{percent != null && <small className="portfolio-pnl-percent">{percent > 0 ? '+' : ''}{percent.toFixed(2)}%</small>}</span>;
}
function TradeLink({position}: {position: PortfolioPosition}) {
  if (!(TRADE_CHAINS as readonly string[]).includes(position.chain)) return <span className="portfolio-data-note" title="Trading on this network is not enabled yet">—</span>;
  return <Link className="portfolio-position-trade" to={`/trade/${position.chain}/${encodeURIComponent(position.address)}`}>Trade</Link>;
}
// Same compact style as the trade terminal: $1.2K / $3.4M, tiny prices with subscript zeros ($0.0₄2968).
const price = (v: number | null) => v == null ? '—' : v >= 1000 ? compactNumber(v, true) : v >= 1 ? formatUsd(v) : '$' + compactPrice(v);
const usd = (v: number | null | undefined) => v == null ? '—' : Math.abs(v) >= 1000 ? compactNumber(v, true) : formatUsd(v);
const amount = (v: unknown) => { const n = Number(v); return !Number.isFinite(n) ? '—' : n >= 1000 ? compactNumber(n) : n.toLocaleString('en-US', {maximumFractionDigits: n >= 1 ? 4 : 6}); };

const ago = (time: number) => { const s = Math.max(0, Math.round((Date.now() - time) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
export function PortfolioLiveTable({data, loading, error, tab, search, chain, signedIn}: {data?: PortfolioSnapshot; loading: boolean; error: boolean; tab: string; search: string; chain: string; signedIn: boolean}) {
  const multi = chain === 'all';
  const [hideDust, setHideDust] = useState(() => { try { return localStorage.getItem(HIDE_DUST_KEY) !== 'false'; } catch { return true; } });
  const toggleDust = () => setHideDust(v => { try { localStorage.setItem(HIDE_DUST_KEY, String(!v)); } catch { /* storage unavailable */ } return !v; });
  const [hideSpam, setHideSpam] = useState(() => { try { return localStorage.getItem('mopao.hideSpam') !== 'false'; } catch { return true; } });
  const toggleSpam = () => setHideSpam(v => { try { localStorage.setItem('mopao.hideSpam', String(!v)); } catch { /* storage unavailable */ } return !v; });
  const spam = suspectedSpam(data?.assets, data?.positions);
  const matches = (symbol: string, address: string) => `${symbol} ${address}`.toLowerCase().includes(search.toLowerCase());
  // Small or unpriced (airdropped spam, leftovers no source can price) tokens hide behind the toggle; turning it off shows them.
  const isDust = (a: {native: boolean; value: number | null}) => !a.native && (a.value == null || a.value < DUST_USD);
  // Zero balances (or value that is only float noise) are never shown.
  // Leftover dust after a full sell (e.g. 1e-12 tokens, no price) shows as "0" in the table, so it counts as sold out too.
  const soldOut = (a: {native: boolean; balance: unknown; value: number | null}) => !a.native && Number(a.balance) < 0.000001 && !(a.value != null && a.value >= 0.01);
  const searched = data?.assets?.filter(asset => Number(asset.balance) > 0 && !soldOut(asset) && !(hideSpam && spam.has(assetKey(asset))) && !(asset.value != null && asset.value < 0.000001 && !asset.native) && matches(asset.symbol, asset.address)) || [];
  const assets = (hideDust ? searched.filter(a => !isDust(a)) : searched).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const hidden = searched.length - assets.length;
  const total = spamFree(data?.assets, data?.positions).reduce((t, a) => t + (a.value ?? 0), 0);
  const positions = data?.positions?.filter(position => position.closed === (tab === 'Closed Position') && matches(position.symbol, position.address)) || [];
  const navigate = useNavigate();
  const columns = tab === 'Balance' ? ['Asset', 'Price', 'Balance', 'Value', 'PnL'] : tab === 'Open Position' ? ['Token', 'Bought', 'Sold', 'Remaining', 'PnL', ''] : ['Token', 'Bought', 'Sold', 'Realized PnL', ''];
  const unavailable = error || (data && (tab === 'Balance' ? data.assets === null : data.positions === null));
  const empty = !signedIn ? 'Sign in to view your portfolio.' : loading ? 'Loading portfolio…' : unavailable ? 'Data temporarily unavailable. Reconnecting automatically.' : search ? 'No matching assets.' : tab === 'Balance' ? (hidden ? 'Only small balances in this wallet.' : 'No Assets Yet') : tab === 'Open Position' ? 'No Open Positions' : 'No Closed Positions';
  // Only one note is worth the space: data shown is not live. Source/coverage notes repeated on every visit and were noise.
  const note = data?.stale ? `Saved ${ago(data.asOf)} · reconnecting` : null;
  return <div className="vault-table-wrap">{signedIn && note && <p className={'pf-source-note' + (data?.stale ? ' is-stale' : '')}>{note}</p>}<table className={'pf-table pf-' + tab.toLowerCase().replace(/\s/g, '-')}><thead><tr>{columns.map((column, i) => <th key={i}>{column}</th>)}</tr></thead><tbody>
    {tab === 'Balance' ? assets.map(asset => {
      const position = data?.positions?.find(p => p.chain === asset.chain && sameAddress(asset.chain, p.address, asset.address));
      const share = total > 0 && asset.value != null ? asset.value / total * 100 : null;
      // A token row opens its trade page (native coins are what you pay with, so they stay plain rows).
      const assetChain = asset.chain || chain, tradable = Boolean(asset.address) && (TRADE_CHAINS as readonly string[]).includes(assetChain);
      const open = () => navigate(`/trade/${assetChain}/${encodeURIComponent(asset.address)}`);
      return <tr key={asset.chain + ':' + (asset.address || 'native')} className={tradable ? 'pf-row-link' : undefined} tabIndex={tradable ? 0 : undefined} title={tradable ? `Trade ${asset.symbol}` : undefined}
        onClick={tradable ? open : undefined} onKeyDown={tradable ? e => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); } : undefined}>
        <td><TokenIdentity chain={asset.chain || chain} address={asset.address} symbol={asset.symbol} showChain={multi}/></td>
        <td className="pf-num">{price(asset.price)}</td>
        <td className="pf-num">{amount(asset.balance)}</td>
        <td className="pf-num"><span className="pf-value">{usd(asset.value)}</span>{share != null && <span className="pf-share"><i style={{background: `linear-gradient(90deg,var(--mp-accent, #1d837d) ${Math.max(2, share)}%,var(--mp-accent-dim, rgba(29,131,125,.14)) 0)`}}/><small>{share < 0.1 ? '<0.1' : share.toFixed(1)}%</small></span>}</td>
        <td className="pf-num pf-actions"><Profit value={position?.unrealized ?? null}/>{position && !position.closed && <ShareCard position={position}/>}</td>
      </tr>;
    }) : positions.map(position => <tr key={position.chain + ':' + position.address} className={(TRADE_CHAINS as readonly string[]).includes(position.chain) ? 'pf-row-link' : undefined} onClick={e => { if ((TRADE_CHAINS as readonly string[]).includes(position.chain) && !(e.target as HTMLElement).closest('a,button')) navigate(`/trade/${position.chain}/${encodeURIComponent(position.address)}`); }}><td><TokenIdentity chain={position.chain || chain} address={position.address} symbol={position.symbol} showChain={multi}/></td><td className="pf-num">{usd(position.bought)}</td><td className="pf-num">{usd(position.sold)}</td>{tab === 'Open Position' && <td className="pf-num">{usd(position.value)}</td>}<td className="pf-num"><Profit value={tab === 'Open Position' ? position.pnl : position.realized} percent={position.pnlPercent}/></td><td className="pf-actions"><ShareCard position={position}/><TradeLink position={position}/></td></tr>)}
    {(tab === 'Balance' ? !assets.length : !positions.length) && <tr className="vault-balances-empty"><td colSpan={columns.length}>{empty}</td></tr>}
  </tbody></table>
  {tab === 'Balance' && signedIn && searched.length > 0 && <div className="pf-table-foot"><label><input type="checkbox" className="native-check" checked={hideDust} onChange={toggleDust}/>Hide small &amp; unpriced balances</label>{hideDust && hidden > 0 && <span>{hidden} hidden</span>}{spam.size > 0 && <label title="Airdropped tokens that look like spam. They are left out of your balance."><input type="checkbox" className="native-check" checked={hideSpam} onChange={toggleSpam}/>Hide suspected spam ({spam.size}, not counted in balance)</label>}</div>}</div>;
}
export function PortfolioLiveChart({data}: {data: PortfolioHistory}) {
  const chart = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    if (!chart.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(chart.current);
    return () => observer.disconnect();
  }, [data.complete]);
  let cumulative = 0;
  const points = data.daily.map(day => ({date: day.date, value: day.pnl === null ? null : (cumulative += day.pnl)}));
  const known = points.flatMap(p => p.value === null ? [] : [p.value]);
  if (!known.length || !data.complete) return <div className="vault-pnl-empty"><strong>History is still being indexed</strong><span>Incomplete data is excluded from performance totals.</span></div>;
  const flat = known.every(value => value === 0);
  const min = Math.min(0, ...known), max = Math.max(0, ...known), span = max - min || 1;
  const y = (value: number) => flat ? 115 : 135 - (value - min) / span * 100;
  const x = (index: number) => 66 + index / Math.max(points.length - 1, 1) * (width - 94);
  const path = points.map((point, index) => `${index ? 'L' : 'M'} ${x(index)} ${y(point.value!)}`).join(' ');
  const color = flat ? 'var(--mp-ink-3, #63899d)' : cumulative >= 0 ? 'var(--mp-up, #008d7f)' : 'var(--mp-down, #bf5368)';
  const labels = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];
  // Area under the line makes the direction readable at a glance.
  const area = `${path} L ${x(points.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`;
  const ticks = flat ? [0] : [...new Set([min, 0, max].map(v => +v.toPrecision(6)))];
  return <div className="vault-demo-chart vault-live-chart" ref={chart}><svg viewBox={`0 0 ${width} 180`} role="img" aria-label={`Realized profit for selected month: ${formatUsd(cumulative)}`}>
    <defs><linearGradient id="pf-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{stopColor: color}} stopOpacity=".18"/><stop offset="1" style={{stopColor: color}} stopOpacity="0"/></linearGradient></defs>
    {ticks.map(value => <g key={value}><line x1="64" x2={width - 24} y1={y(value)} y2={y(value)} stroke="#6b8f9b" strokeOpacity={value === 0 ? .32 : .14} strokeDasharray={value === 0 ? undefined : '3 4'}/><text x="56" y={y(value) + 4} textAnchor="end">{formatUsd(value)}</text></g>)}
    {!flat && <path d={area} fill="url(#pf-area)"/>}
    <path d={path} fill="none" style={{stroke: color}} strokeWidth={flat ? 1.5 : 2.5} strokeLinejoin="round"/>
    {labels.map(index => <text key={index} x={x(index)} y="166" textAnchor="middle">{new Date(points[index].date + 'T12:00:00').toLocaleDateString('en-US', {month: 'short', day: 'numeric'})}</text>)}
    <text x={width - 28} y="18" textAnchor="end" style={{fill: color, fontWeight: 600}}>{formatUsd(cumulative, true)}</text>
  </svg></div>;
}

const CHAIN_COLORS: Record<string, string> = {'501': '#9945ff', '56': '#e8a90b', '1': '#627eea', '8453': '#0052ff', '4663': '#7fb800', '99901': '#1f3b52'};
/** Allocation of portfolio value across networks (All Networks view). */
export function NetworkSplit({data}: {data?: PortfolioSnapshot}) {
  const byChain = new Map<string, number>();
  for (const a of spamFree(data?.assets, data?.positions)) if (a.value != null && a.value > 0) byChain.set(a.chain, (byChain.get(a.chain) ?? 0) + a.value);
  const total = [...byChain.values()].reduce((t, v) => t + v, 0);
  if (!total) return <small className="vault-demo-usd">Across all networks</small>;
  const rows = [...byChain].sort((a, b) => b[1] - a[1]).map(([chain, value]) => ({chain, value, share: value / total * 100, name: networkCatalog.find(n => n.id === chain)?.name ?? chain}));
  return <div className="pf-split">
    <div className="pf-split-bar">{rows.map(r => <i key={r.chain} title={`${r.name} ${r.share.toFixed(1)}%`} style={{width: Math.max(1.5, r.share) + '%', background: CHAIN_COLORS[r.chain] ?? '#6a8599'}}/>)}</div>
    <div className="pf-split-legend">{rows.slice(0, 3).map(r => <span key={r.chain}>{chainLogo(r.chain) && <img src={chainLogo(r.chain)!} alt=""/>}{r.name}<b>{r.share < 0.1 ? '<0.1' : r.share.toFixed(1)}%</b></span>)}{rows.length > 3 && <span>+{rows.length - 3} more</span>}</div>
  </div>;
}
