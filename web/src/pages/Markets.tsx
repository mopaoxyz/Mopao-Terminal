import { copyText } from "../lib/clipboard";
import {useLanguage,translate as t} from "../lib/language";
import { Flame as NavFlame, ChartCandlestick as NavSpot, MessageSquareText as NavAI } from "lucide-react";
import {useEffect, useMemo, useState, useRef} from 'react';
import {Link, useNavigate, useSearchParams, useLocation} from 'react-router-dom';
import {useQueries, useQueryClient} from '@tanstack/react-query';
import {candleQuery, SPOT_CHART_DEFAULT_BAR} from '../lib/candle-query';
import {terminalDataQuery} from '../components/TerminalData';
import {ArrowUpDown, BadgeCheck, ChevronDown, Copy, House, Layers, Search, SlidersHorizontal, Star, Wallet, X, ShieldCheck} from 'lucide-react';
import {dexIcon, dexLabel, primaryMarketPools, marketTokenKey, filterMarketPools, sortMarketPools, hotMarkets, marketViewSort, type MarketPage, type MarketPool, type MarketSort, type MarketView, type PairFilter} from '../lib/market-explorer';
import {usd, pct} from '../lib/format';
import '../markets.css';
import './markets-pro.css';
import {QuickBuyButton, QuickBuySize, useQuickBuy} from '../components/QuickBuy';
import { StocksBoard } from '../components/StocksBoard';
import { STOCKS_ENABLED } from '../lib/site';
import { SpotBridgePanel } from '../components/SpotBridgePanel';
import {TRADE_CHAINS, CHAIN_META, chainMeta, parseChainList, formatChainList, toggleChainSelection, readSavedChains, saveChains} from '../lib/chains';
const SAVED_NETWORKS = 'mopao.spot.networks';

const views: [MarketView, string][] = [['all', 'All Markets'], ['hot', 'Hot'], ['new', 'Recently Added'], ['listed', 'Mopao Listed'], ['gainers', 'Gainers'], ['losers', 'Losers'], ['saved', 'Watchlist']];
const networks = [{id: 'all', name: 'All Networks', logo: ''}, ...TRADE_CHAINS.map(id => ({id, name: CHAIN_META[id].short, logo: CHAIN_META[id].logo}))];
const columns: [MarketSort, string][] = [['price', 'Price'], ['change24h', '24h'], ['marketCap', 'Market Cap'], ['volume', 'Volume 24h'], ['liquidity', 'Liquidity']];
const savedKey = 'mopao.market-watchlist.v1';
const minimum = (value: string) => /^\d+(\.\d+)?$/.test(value) ? Number(value) : 0;

function MarketAvatar({pool}: {pool: MarketPool}) {
  const [broken, setBroken] = useState(false);
  return <span className="market-avatar"><span>{(pool.base.symbol || pool.name).slice(0, 2)}</span>{pool.base.logo && !broken && <img className="market-token-image" src={pool.base.logo} alt="" loading="lazy" onError={() => setBroken(true)}/>}<img className="market-chain-badge" src={chainMeta(pool.chain).logo} alt={chainMeta(pool.chain).short}/>{dexIcon(pool.dex) && <img className="market-dex-badge" src={dexIcon(pool.dex)!} alt={dexLabel(pool.dex) ?? ''} title={dexLabel(pool.dex) ?? ''} loading="lazy" onError={e => {e.currentTarget.style.display = 'none';}}/>}</span>;
}
export default function Markets() {useLanguage();
  const queryClient = useQueryClient();
  const chartPrefetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelChartPrefetch = () => clearTimeout(chartPrefetchTimer.current);
  useEffect(() => () => clearTimeout(chartPrefetchTimer.current), []);
  const prefetchChart = (pool: MarketPool) => {
    cancelChartPrefetch();
    chartPrefetchTimer.current = setTimeout(() => {
      void queryClient.prefetchQuery({...candleQuery(pool.chain, pool.base.address, SPOT_CHART_DEFAULT_BAR), retry: false});
      void queryClient.prefetchQuery({...terminalDataQuery(pool.chain, pool.base.address, 'trades'), retry: false});
    }, 200);
  };
  const navigate = useNavigate();
  const [urlParams] = useSearchParams();
  const tableRef = useRef<HTMLDivElement>(null);
  const quick = useQuickBuy();
  const location=useLocation();
  const requested=urlParams.get('chain');
  const spotMode=location.pathname==='/bridge'?'bridge':location.pathname==='/stocks'?'stocks':'swap';
  const basePath=spotMode==='swap'?'/spot':'/'+spotMode;
  const selected=parseChainList(requested);
  const chainKey=formatChainList(selected)||'all';
  const view:MarketView=views.some(([v])=>v===urlParams.get('view'))?urlParams.get('view') as MarketView:'all';
  const updateUrl=(key:string,value:string)=>{const next=new URLSearchParams(urlParams);if(value==='all')next.delete(key);else next.set(key,value);navigate({pathname:spotMode==='stocks'?'/stocks':'/spot',search:next.toString()});};
  const setChain=(id:string)=>{const ids=toggleChainSelection(selected,id);saveChains(SAVED_NETWORKS,ids);updateUrl('chain',formatChainList(ids)||'all');};
  const setView=(value:MarketView)=>updateUrl('view',value);
  useEffect(()=>{const next=new URLSearchParams(urlParams);next.delete('mode');{const canonical=formatChainList(requested===null?readSavedChains(SAVED_NETWORKS):parseChainList(requested));if(canonical)next.set('chain',canonical);else next.delete('chain');}const path=basePath;if(location.pathname!==path||next.toString()!==urlParams.toString())navigate({pathname:path,search:next.toString()},{replace:true});},[location.pathname,requested,urlParams,navigate]);
  const [search, setSearch] = useState(''), [debounced, setDebounced] = useState(''), [pages, setPages] = useState(1);
  const [pair, setPair] = useState<PairFilter>('all'), [liquidity, setLiquidity] = useState<string | null>(null), [volume, setVolume] = useState<string | null>(null), [cap, setCap] = useState('');
  const hotPeriod = 'm5' as const;
  const [sort, setSort] = useState<MarketSort>(() => marketViewSort(view).column), [direction, setDirection] = useState<1 | -1>(-1);
  useEffect(()=>{const next=marketViewSort(view);setSort(next.column);setDirection(next.direction);setPages(1);},[chainKey,view]);
  const [notice, setNotice] = useState('');
  useEffect(() => {if (!notice) return; const timeout = setTimeout(() => setNotice(''), 2500); return () => clearTimeout(timeout);}, [notice]);
  const [saved, setSaved] = useState<string[]>(() => {try {const value = JSON.parse(localStorage.getItem(savedKey) || '[]'); return Array.isArray(value) ? value.filter(v => typeof v === 'string') : [];} catch {return [];}});
  useEffect(() => {const timeout = setTimeout(() => {setDebounced(search.trim()); setPages(1);}, 600); return () => clearTimeout(timeout);}, [search]);
  const chains = selected.length ? selected : TRADE_CHAINS;
  const querySearch = debounced.length >= 2 ? debounced : '';
  const source = 'all';
  const requests = chains.flatMap(id => Array.from({length: pages}, (_, i) => ({id, page: i + 1})));
  const queries = useQueries({queries: requests.map(({id, page}) => ({
    queryKey: ['markets', id, source, page, querySearch], staleTime: 15000, refetchInterval: 15000, retry: false,
    queryFn: async ({signal}: {signal: AbortSignal}) => {
      const response = await fetch('/api/markets?' + new URLSearchParams({chain: id, kind: source, page: String(page), search: querySearch}), {signal});
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Market data unavailable.');
      if (data.chain !== id || !Array.isArray(data.pools)) throw new Error('Unexpected market response.');
      return data as MarketPage;
    },
  }))});
  const all = useMemo(() => [...new Map(queries.flatMap(query => query.data?.pools || []).map(pool => [pool.id, pool])).values()], [queries]);
  // Migrate pool-based watchlist entries to token identities without losing saves.
  const savedTokens = useMemo(() => new Set(saved.map(id => {const pool = all.find(p => p.id === id || p.assetAliases?.includes(id));return pool ? marketTokenKey(pool) : id;})), [saved, all]);
  const primary = useMemo(() => primaryMarketPools(all), [all]);
  const minLiquidity = minimum(liquidity ?? '0');
  const minVolume = minimum(volume ?? '0');
  const searched = debounced && !querySearch ? primary.filter(pool => `${pool.name} ${pool.base.symbol} ${pool.base.name}`.toLowerCase().includes(debounced.toLowerCase())) : primary;
  const filtered = sortMarketPools(filterMarketPools(searched, {view, pair, saved: [...savedTokens], minLiquidity, minVolume, minCap: minimum(cap)}), sort, direction);
  const rows = view === 'hot' ? hotMarkets(filtered, hotPeriod) : filtered;
  const displayColumns = view === 'hot' ? [['price', 'Price'], ['change24h', '5m'], ['marketCap', 'Market Cap'], ['volume', 'Volume'], ['liquidity', 'Buys / Sells']] as [MarketSort, string][] : columns;
  const loading = queries.some(query => query.isLoading), failed = queries.some(query => query.isError);
  const checkingRisk = queries.some(query => (query.data?.riskPending ?? 0) > 0);
  const hasMore = pages < 10 && queries.some(query => query.data?.page === pages && query.data.hasMore);
  const selectedPair = {all: 'All Pairs', native: 'SOL / BNB', stable: 'Stablecoins', other: 'Other Quotes'}[pair];
  const chooseView = (value: MarketView) => {const next=marketViewSort(value);setView(value);setPages(1);setSort(next.column);setDirection(next.direction);if(tableRef.current)tableRef.current.scrollTop=0;};
  useEffect(()=>{if(tableRef.current)tableRef.current.scrollTop=0;},[view,chainKey,debounced]);
  // Render rows incrementally: the full list (~1000 assets, ~35k DOM nodes) made this page heavy.
  const ROW_STEP = 60;
  const [limit, setLimit] = useState(ROW_STEP);
  const sentinel = useRef<HTMLTableRowElement>(null);
  useEffect(() => setLimit(ROW_STEP), [view, chainKey, debounced, sort, direction]);
  const moreRef = useRef<HTMLDivElement>(null);
  const lastAutomaticPage = useRef<{pages: number; rows: number} | null>(null);
  useEffect(() => { lastAutomaticPage.current = null; }, [chainKey, view, debounced, pair, cap, liquidity, volume, hotPeriod]);
  const hasHiddenRows = rows.length > limit;
  const nextPageFailed = pages > 1 && queries.some((query, index) => requests[index].page === pages && query.isError);
  useEffect(() => {
    const element = moreRef.current;
    if (!element || !hasMore || loading || nextPageFailed || hasHiddenRows || !rows.length) return;
    const phone = window.matchMedia('(max-width: 767px)');
    const observer = new IntersectionObserver(([entry]) => {
      if (!phone.matches || !entry.isIntersecting) return;
      observer.disconnect();
      const previous = lastAutomaticPage.current;
      if (previous && previous.pages < pages && rows.length <= previous.rows) return;
      lastAutomaticPage.current = {pages, rows: rows.length};
      setPages(current => current === pages ? current + 1 : current);
    }, {rootMargin: '420px 0px'});
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, loading, nextPageFailed, hasHiddenRows, pages, rows.length]);
  useEffect(() => {
    const el = sentinel.current; if (!el) return;
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setLimit(l => l + ROW_STEP); }, { root: window.matchMedia('(max-width: 767px)').matches ? null : tableRef.current, rootMargin: '800px 0px' });
    io.observe(el); return () => io.disconnect();
  }, [limit, rows.length]);
  const addedAge=(time?:number)=>{if(time==null)return '—';const minutes=Math.max(0,Math.floor((Date.now()-time)/60000));return minutes<1?'Just Now':minutes<60?minutes+'m':Math.floor(minutes/60)+'h';};
  const toggleSaved = (pool: MarketPool) => setSaved(current => {const id = marketTokenKey(pool);const aliases = new Set(all.filter(p => marketTokenKey(p) === id).flatMap(p => [p.id,...(p.assetAliases || [])]));const rest = current.filter(value => value !== id && !aliases.has(value));const next = savedTokens.has(id) ? rest : [...rest, id]; try {localStorage.setItem(savedKey, JSON.stringify(next));} catch {/* optional storage */} return next;});
  const open = (pool: MarketPool) => `/trade/spot/${pool.chain}/${encodeURIComponent(pool.base.address)}`;
  const networkButtons = networks.map(network => <button key={network.id} aria-pressed={network.id === 'all' ? !selected.length : selected.includes(network.id)} onClick={() => {setChain(network.id); setPages(1);}}>{network.logo ? <img src={network.logo} alt=""/> : <Layers size={14}/>}{network.id === 'all' ? <span>{t('All')}<span className="phone-chain-all"> {t('Networks')}</span></span> : <span>{t(network.name)}</span>}</button>);
  return <section className="markets-terminal">
    <div className="markets-panel"><header className="markets-heading"><div className="markets-title" data-mode={spotMode}>{STOCKS_ENABLED&&spotMode!=='bridge'&&<nav className="markets-mode-switch" aria-label="Market type"><Link to="/spot" aria-current={spotMode==='swap'?'page':undefined}>Crypto</Link><Link to="/stocks" aria-current={spotMode==='stocks'?'page':undefined}>{t("Stocks")}</Link></nav>}<h1>{spotMode==='bridge'?'Bridge':spotMode==='stocks'?t("Stocks"):t("Spot")}</h1>{spotMode==='swap'&&<span className="markets-curated" data-tooltip="Sell traps removed. Stablecoins and wrapped tokens hidden."><ShieldCheck size={13}/>Risk Checked</span>}</div>{spotMode!=='bridge'&&<><div className="markets-network-tabs phone-chain-grid" aria-label="Market network">{networkButtons}</div>
      {spotMode==='swap'&&<div className="markets-phone-tools"><QuickBuySize ctx={quick}/></div>}
      <label className="markets-search"><Search size={15}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder={spotMode==='stocks'?"Search stocks":"Search markets"} aria-label={spotMode==='stocks'?"Search stocks":"Search markets"}/>{search && <button aria-label="Clear search" onClick={() => setSearch('')}><X size={13}/></button>}</label>
      </>}
    </header>
    {spotMode==='bridge'?<SpotBridgePanel/>:spotMode==='stocks'?<StocksBoard chains={selected} search={search}/>:<>
    <div className="markets-toolbar"><div className="markets-view-tabs" role="tablist" aria-label="Market views">{views.filter(([id]) => id !== 'listed' || all.some(pool => pool.listed)).map(([id, label]) => <button role="tab" key={id} aria-selected={view === id} aria-label={t(label)} onClick={() => chooseView(id)}><span className="market-view-wide">{t(label)}</span><span className="market-view-phone">{id==="all"?t("All"):id==="new"?"New":id==="saved"?"Saved":id==="listed"?"Listed":t(label)}</span>{id === 'saved' && <Star size={11}/>}</button>)}</div>
      <details className="markets-filters"><summary><SlidersHorizontal size={14}/><span>Filters</span><ChevronDown size={11}/></summary><div className="markets-filter-popover"><header><strong>Market Filters</strong><button onClick={() => {setLiquidity(null); setVolume(null); setCap(''); setPair('all');}}>Reset</button></header><span className="markets-filter-label">Quote Token</span><div className="markets-quote-options">{(['all', 'native', 'stable', 'other'] as PairFilter[]).map(value => <button key={value} aria-pressed={pair === value} onClick={() => setPair(value)}>{ {all: 'All', native: 'SOL / BNB', stable: 'Stables', other: 'Other'}[value]}</button>)}</div><label>Min Liquidity <span>USD</span><input inputMode="decimal" value={liquidity ?? String(minLiquidity)} onChange={event => setLiquidity(event.target.value)} aria-label="Minimum liquidity"/></label><label>Min Volume 24h <span>USD</span><input inputMode="decimal" value={volume ?? String(minVolume)} onChange={event => setVolume(event.target.value)} aria-label="Minimum daily volume"/></label><label>Min Market Cap <span>USD</span><input inputMode="decimal" placeholder="Any" value={cap} onChange={event => setCap(event.target.value)} aria-label="Minimum market cap"/></label><p>Liquidity and volume filters do not guarantee token safety.</p></div></details>
    </div>
    <div className="markets-context"><span>{!selected.length ? 'All networks' : selected.map(c => chainMeta(c).short).join(' + ')}</span><span>{rows.length} assets</span>{pair !== 'all' && <span>{selectedPair}</span>}{minLiquidity > 0 && <span>Liquidity ≥ {usd(minLiquidity, {compact: true})}</span>}{minVolume > 0 && <span>Volume ≥ {usd(minVolume, {compact: true})}</span>}<QuickBuySize ctx={quick}/></div>
    <div className="markets-table-wrap" ref={tableRef}><table><thead><tr><th className="market-save-col"/><th className="market-token-col">{t("Asset")}</th>{view==='new'&&<th className="market-added-col" aria-sort={sort==='discoveredAt'?(direction===-1?'descending':'ascending'):'none'}><button onClick={()=>{setSort('discoveredAt');setDirection(sort==='discoveredAt'&&direction===-1?1:-1);}}>Added<ArrowUpDown size={10}/></button></th>}{displayColumns.map(([key, label]) => <th key={key} data-market-column={key} aria-sort={sort === key ? direction === 1 ? 'ascending' : 'descending' : 'none'}><button onClick={() => {setSort(key); setDirection(sort === key ? direction === 1 ? -1 : 1 : -1);}}>{t(label)}<ArrowUpDown size={10}/></button></th>)}<th className="market-quick">Quick buy</th></tr></thead><tbody>
      {rows.slice(0, limit).map(pool => <tr key={marketTokenKey(pool)} tabIndex={0} aria-label={`Trade ${pool.base.symbol || pool.name} on ${chainMeta(pool.chain).short}`} onMouseEnter={() => prefetchChart(pool)} onMouseLeave={cancelChartPrefetch} onFocus={() => prefetchChart(pool)} onBlur={cancelChartPrefetch} onKeyDown={event => {if (event.key === 'Enter' && event.target === event.currentTarget) navigate(open(pool));}} onClick={event => {if ((event.target as HTMLElement).closest('button,a')) return; if (event.metaKey || event.ctrlKey) window.open(open(pool), '_blank', 'noopener,noreferrer'); else navigate(open(pool));}}>
        <td className="market-save-col"><button className={'market-save ' + (savedTokens.has(marketTokenKey(pool)) ? 'is-saved' : '')} aria-label={`${savedTokens.has(marketTokenKey(pool)) ? 'Unsave' : 'Save'} ${pool.base.symbol || pool.name}`} aria-pressed={savedTokens.has(marketTokenKey(pool))} onClick={() => toggleSaved(pool)}><Star size={14} fill={savedTokens.has(marketTokenKey(pool)) ? 'currentColor' : 'none'}/></button></td>
        <td className="market-token-col"><div className="market-identity"><MarketAvatar pool={pool}/><div><div className="market-symbol-line"><Link to={open(pool)} draggable={false} aria-label={`Trade ${pool.base.symbol || pool.name}`}>{pool.base.symbol || pool.name}</Link><span className="market-network-label"><img src={chainMeta(pool.chain).logo} alt=""/>{chainMeta(pool.chain).short}</span>{pool.listed && <BadgeCheck size={13} aria-label="Mopao Listed"/>}<button aria-label={`Copy ${pool.base.symbol || 'token'} address`} onClick={() => {void copyText(pool.base.address).then(() => setNotice('Address copied')).catch(() => setNotice('Could not copy address'));}}><Copy size={11}/></button></div><small title={pool.base.name || pool.name}>{pool.base.name || pool.name}</small></div></div></td>
        <>{view==='new'&&<td className="market-added-col"><time dateTime={pool.discoveredAt?new Date(pool.discoveredAt).toISOString():undefined} title={pool.discoveredAt?'First Listed on Mopao · '+new Date(pool.discoveredAt).toLocaleString():undefined}>{addedAge(pool.discoveredAt)}</time></td>}</><td className="market-price">{usd(pool.price)}</td><td><span className={'market-change ' + ((view === 'hot' ? pool.activity?.[hotPeriod]?.change : pool.change24h) == null || (view === 'hot' ? pool.activity?.[hotPeriod]?.change : pool.change24h) === 0 ? '' : (view === 'hot' ? pool.activity?.[hotPeriod]?.change ?? 0 : pool.change24h ?? 0) > 0 ? 'market-up' : 'market-down')}>{pct(view === 'hot' ? pool.activity?.[hotPeriod]?.change : pool.change24h)}</span></td><td data-market-column="marketCap"><span title={pool.marketCapAsOf ? `Reported market cap · ${new Date(pool.marketCapAsOf).toLocaleString()}` : 'Reported market cap'}>{usd(pool.marketCap, {compact: true})}</span></td><td data-market-column="volume">{view !== 'hot' && pool.volume != null && pool.marketCap != null && pool.marketCap > 0 && pool.volume / pool.marketCap > 10 && <span className="market-vol-warn" title={`24h volume is ${Math.round(pool.volume / pool.marketCap)}× market cap — possible wash trading`} aria-label="Unusual volume">⚠</span>}{usd(view === 'hot' ? pool.activity?.[hotPeriod]?.volume : pool.volume, {compact: true})}</td><td data-market-column="liquidity">{view === 'hot' ? <><span className="market-up">{pool.activity?.[hotPeriod]?.buys?.toLocaleString()}</span> / <span className="market-down">{pool.activity?.[hotPeriod]?.sells?.toLocaleString()}</span>{(()=>{const b=pool.activity?.[hotPeriod]?.buys??0,x=pool.activity?.[hotPeriod]?.sells??0;const share=b+x>0?b/(b+x)*100:50;return <i className="market-pressure" aria-label={`Buy pressure ${share.toFixed(0)}%`} title={`Buys ${share.toFixed(0)}% · Sells ${(100-share).toFixed(0)}%`}><b style={{width:`${share}%`}}/></i>;})()}</> : usd(pool.liquidity, {compact: true})}</td><td className="market-quick"><QuickBuyButton ctx={quick} chain={pool.chain} token={pool.base.address} symbol={pool.base.symbol || pool.name} logo={pool.base.logo || undefined}/></td>
      </tr>)}
      {rows.length > limit && <tr ref={sentinel} aria-hidden="true"><td colSpan={view==='new'?9:8} style={{height: 48}}/></tr>}
      {!rows.length && loading && Array.from({length: 6}, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={view==='new'?9:8}><div className="market-row-placeholder"/></td></tr>)}
      {!rows.length && !loading && <tr><td colSpan={view==='new'?9:8} className="markets-empty"><strong>{failed ? 'Market data is temporarily unavailable' : checkingRisk ? 'Checking market assets' : view === 'hot' ? 'No verified active markets right now' : view === 'saved' ? 'No saved assets yet' : view === 'listed' ? 'No Mopao listings on this network yet' : 'No assets match these filters'}</strong><span>{failed ? 'The market will reconnect automatically.' : checkingRisk ? 'Assets appear after automated sell and transfer checks.' : view === 'saved' ? 'Save an asset using the star beside it.' : 'Try another network, search, or filter.'}</span>{failed && <button onClick={() => queries.forEach(query => void query.refetch())}>Try Again</button>}</td></tr>}
    </tbody></table></div>
    <div ref={moreRef} className="markets-pagination" data-pagination-state={nextPageFailed ? 'error' : loading && pages > 1 ? 'loading' : 'idle'}>
      {hasMore && <button className="markets-more-desktop" disabled={loading} onClick={() => setPages(value => value + 1)}>{loading ? 'Loading…' : 'Discover More Assets'}</button>}
      {loading && pages > 1 && <span className="markets-more-phone" role="status">Loading more assets…</span>}
      {nextPageFailed && <button className="markets-more-phone" onClick={() => {
        queries.forEach((query, index) => {
          if (requests[index].page === pages && query.isError) void query.refetch();
        });
      }}>Retry loading assets</button>}
    </div>
    </>}
    </div>
    {notice && <button className="markets-toast" role="status" onClick={() => setNotice('')}>{notice}<X size={11}/></button>}
    <nav className="terminal-bottom-nav markets-bottom-nav" aria-label="Terminal navigation"><div className="terminal-bottom-links"><Link to="/"><House size={13}/>{t("Home")}</Link><Link to="/trenches"><NavFlame size={13} strokeWidth={1.75}/>{t("Trenches")}</Link><Link to="/spot" aria-current="page"><NavSpot size={13} strokeWidth={1.75}/>{t("Spot")}</Link><Link to="/portfolio"><Wallet size={13}/>{t("Portfolio")}</Link><Link to="/analyst"><NavAI size={13} strokeWidth={1.75}/>{t("Mopao AI")}</Link></div><span>{TRADE_CHAINS.length} networks</span></nav>
  </section>;
}
