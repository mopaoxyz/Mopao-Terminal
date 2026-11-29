import {useLanguage,translate as t} from "../lib/language";
import { Flame as NavFlame, ChartCandlestick as NavSpot, MessageSquareText as NavAI } from "lucide-react";
import {useState, type CSSProperties} from 'react';
import {useQuery, useQueries} from '@tanstack/react-query';
import {Link} from 'react-router-dom';
import {Activity, BarChart3, Flame, Clock3, Radar, Layers3, ChevronRight, ChartNoAxesCombined, Search, House, Wallet} from 'lucide-react';
import {usd, pct, compact} from '../lib/format';
import {hotMarkets, primaryMarketPools, spotEligible, type MarketPage, type MarketPool} from '../lib/market-explorer';
import {StoryCoverflow} from '../components/home/StoryCoverflow';
import {volumePeriod, hasHourlyCoverage} from '../lib/home-volume';
import './home-dashboard.css';
import {TRADE_CHAINS, CHAIN_META, chainMeta, formatChainList, toggleChainSelection, readSavedChains, saveChains} from '../lib/chains';
const SAVED_NETWORKS='mopao.home.networks';
// Same network colours as Portfolio's allocation bar.
const NETWORK_COLORS:Record<string,string>={'501':'#9945ff','56':'#e8a90b','1':'#627eea','8453':'#0052ff','4663':'#7fb800','99901':'#1f3b52'};

type Protocol = {id:string;name:string;logo:string|null;volume:number|null;change:number|null;volumes?:Partial<Record<1|7|30,number|null>>;changes?:Partial<Record<1|7|30,number|null>>;launchpad:boolean};
type Network = {chain:string;volume:number|null;previousVolume:number|null;change:number|null;volume7d:number|null;protocols:Protocol[];history:{time:number;volume:number}[];asOf:number|null;stale:boolean};
type Overview = {hourly?:{networks:{chain:string;volume:number|null;previousVolume:number|null;trades:number|null;history:{time:number;volume:number}[]}[];stale:boolean;asOf:number};networks:Network[];source:string;sourceUrl:string};
const networks = [{id:'all',name:'All Networks',logo:null as string|null},...TRADE_CHAINS.map(id=>({id,name:CHAIN_META[id].short,logo:CHAIN_META[id].logo as string|null}))];
const money = (n:number|null|undefined) => usd(n,{compact:true});
function Change({value}:{value:number|null|undefined}) {return <span className={value == null ? 'home-muted' : value < 0 ? 'home-negative' : value > 0 ? 'home-positive' : 'home-muted'}>{pct(value)}</span>;}
function Logo({src,name,className=''}:{src:string|null|undefined;name:string;className?:string}) {
  const [failed,setFailed]=useState(false);
  return <span className={'home-logo '+className}>{src&&!failed?<img src={src} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<span>{name.slice(0,1).toUpperCase()}</span>}</span>;
}
function VolumeChart({rows,days,loading,retry}:{rows:{time:number;volume:number}[];days:1|7|30;loading:boolean;retry:()=>void}) {
  const [hover,setHover]=useState<number|null>(null);
  const max=Math.max(...rows.map(p=>p.volume),1), w=720,h=150;
  const points=rows.map((p,i)=>({x:12+i*(w-24)/Math.max(rows.length-1,1),y:h-12-p.volume/max*(h-28)}));
  const line=points.map((p,i)=>`${i?'L':'M'}${p.x},${p.y}`).join(' ');
  const selected=hover==null?null:rows[hover];
  if(rows.length<2)return <div className="home-chart-empty" role="status"><BarChart3 size={24}/><span>{loading?"Loading volume…":"Volume history unavailable"}</span>{!loading&&<button onClick={retry}>Retry</button>}</div>;
  return <div className="home-volume-chart">
    <div className="home-chart-caption"><span>{days===1?'Hourly Volume':'Daily Volume'}</span><div className="home-chart-reading">{selected&&<strong>{money(selected.volume)}</strong>}<span>{selected?new Date(selected.time).toLocaleString('en-US',days===1?{hour:'2-digit',minute:'2-digit',hour12:false}:{month:'short',day:'numeric'}):days===1?'24 Hours · Local':`${days} Days · Local`}</span></div></div>
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={days===1?"Hourly DEX trading volume for the last 24 complete hours":"Daily DEX trading volume for the selected period"} onMouseLeave={()=>setHover(null)}>
      <defs><linearGradient id="home-volume-fill" x1="0" y1="0" x2="0" y2="1"><stop style={{stopColor:"var(--mp-chart, #139e99)"}} stopOpacity=".28"/><stop offset="1" style={{stopColor:"var(--mp-chart, #139e99)"}} stopOpacity="0"/></linearGradient></defs>
      {[.25,.5,.75].map(v=><line key={v} x1="12" x2={w-12} y1={h*v} y2={h*v} stroke="currentColor" opacity=".1"/>)}
      <path d={`${line} L${points.at(-1)!.x},${h} L12,${h} Z`} fill="url(#home-volume-fill)"/>
      <path d={line} fill="none" style={{stroke:"var(--mp-chart, #139e99)"}} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
      {points.map((p,i)=><g key={i}><rect x={p.x-25} y="0" width="50" height={h} fill="transparent" onMouseEnter={()=>setHover(i)}/>{hover===i&&<line x1={p.x} x2={p.x} y1="10" y2={h} style={{stroke:"var(--mp-chart, #139e99)"}} strokeWidth="1" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" opacity=".6"/>}</g>)}
    </svg><div className="home-chart-dates">{[0,Math.floor((rows.length-1)/2),rows.length-1].map(i=><span key={i}>{new Date(rows[i].time).toLocaleString('en-US',days===1?{hour:'2-digit',minute:'2-digit',hour12:false}:{month:'short',day:'numeric'})}</span>)}</div>
  </div>;
}
function MarketList({rows,kind,loading,failed,chain}:{rows:MarketPool[];kind:'hot'|'new';loading:boolean;failed:boolean;chain:string}) {
  return <section className="home-panel home-markets"><header><div className="home-section-title">{kind==='hot'?<Flame size={17}/>:<Clock3 size={17}/>}<h2>{t(kind==='hot'?'Hot Markets':'Recently Added')}</h2><span className="home-label">{kind==='hot'?'5m Activity':'New on Mopao'}</span></div><Link to={`/spot?view=${kind}&chain=${chain||'all'}`}>{t("View All")}<ChevronRight size={14}/></Link></header>
    <div className="home-market-head"><span>{t("Asset")}</span><span>{kind==='hot'?'5m Volume':'Market Cap'}</span><span>{kind==='hot'?'5m Change':'Added'}</span></div>
    {rows.slice(0,5).map(p=><Link state={{returnTo:"/"}} draggable={false} className="home-market-row" key={p.id} to={`/trade/spot/${p.chain}/${encodeURIComponent(p.base.address)}`}><div className="home-asset"><div className="home-token-avatar"><Logo src={p.base.logo} name={p.base.symbol||p.name}/><img src={chainMeta(p.chain).logo} alt={chainMeta(p.chain).short}/></div><div><strong>{p.base.symbol||p.name}</strong><small>{p.base.name||p.name}</small></div></div><strong className="home-numeric">{money(kind==='hot'?p.activity?.m5?.volume:p.marketCap)}</strong><span className="home-numeric">{kind==='hot'?<Change value={p.activity?.m5?.change}/>:p.discoveredAt?`${Math.max(1,Math.floor((Date.now()-p.discoveredAt)/60000))<60?Math.max(1,Math.floor((Date.now()-p.discoveredAt)/60000))+'m':Math.floor((Date.now()-p.discoveredAt)/3600000)+'h'}`:'—'}</span></Link>)}
    {!rows.length&&<div className="home-list-empty">{loading?'Loading Markets':failed?'Market data is temporarily unavailable.':kind==='hot'?'No markets meet the current activity checks.':'No new Mopao listings in the last 24 hours.'}</div>}
  </section>;
}
type RankedProtocol = Protocol & {chain:string};
function ProtocolRankings({protocols,loading,days}:{protocols:RankedProtocol[];loading:boolean;days:1|7|30}) {
  const [tab,setTab]=useState<'launchpads'|'dexes'>('launchpads');
  const rows=tab==='launchpads'
    ? protocols.filter(p=>p.launchpad && (p.volume??0)>0)
    : protocols.filter(p=>!p.launchpad && (p.volume??0)>=1_000_000*days);
  const network=(id:string)=>networks.find(n=>n.id===id);
  const list=(items:RankedProtocol[])=>items.map((p,i)=><div className="home-ranking-row" key={p.chain+':'+p.id}><span className="home-ranking-number">{i+1}</span><Logo src={p.logo} name={p.name}/><div className="home-ranking-name"><strong title={p.name}>{p.name}</strong><span>{network(p.chain)?.logo&&<img src={network(p.chain)!.logo!} alt=""/>}{network(p.chain)?.name||p.chain}</span></div><div className="home-protocol-value"><strong>{money(p.volume)}</strong><Change value={p.change}/></div></div>);
  return <div className="home-ranking-section"><div className="home-ranking-toolbar"><div className="home-ranking-tabs" role="group" aria-label="Protocol rankings"><button aria-pressed={tab==='launchpads'} onClick={()=>setTab('launchpads')}>{t("Launchpad")}</button><button aria-pressed={tab==='dexes'} onClick={()=>setTab('dexes')}>DEX</button></div><span>{days===1?'24h':`${days}d`} Volume</span></div><div key={tab+days} className="home-ranking-list" tabIndex={0} role="region" aria-label={tab==='launchpads'?'Launchpad rankings':'DEX rankings'}>{list(rows)}{!rows.length&&<div className="home-ranking-empty">{loading?'Loading Rankings':tab==='launchpads'?'No launchpad volume reported for this period.':'No protocol meets the current volume threshold.'}</div>}</div></div>;
}
function HomeNavigation() {return <nav className="home-bottom-nav" aria-label="Terminal navigation"><Link to="/" aria-current="page"><House size={13}/>{t("Home")}</Link><Link to="/trenches"><NavFlame size={13} strokeWidth={1.75}/>{t("Trenches")}</Link><Link to="/spot"><NavSpot size={13} strokeWidth={1.75}/>{t("Spot")}</Link><Link to="/portfolio"><Wallet size={13}/>{t("Portfolio")}</Link><Link to="/analyst"><NavAI size={13} strokeWidth={1.75}/>{t("Mopao AI")}</Link><span>{TRADE_CHAINS.length} networks</span></nav>;}
export default function Home() {useLanguage();
  // Multi-network selection like Spot/Trenches; [] = all networks. Remembered per browser.
  const [picked,setPicked]=useState<string[]>(()=>readSavedChains(SAVED_NETWORKS));
  const toggle=(id:string)=>{const next=toggleChainSelection(picked,id);setPicked(next);saveChains(SAVED_NETWORKS,next);};
  const active=picked.length?picked:TRADE_CHAINS;
  const inView=(c:string)=>active.includes(c);
  const chainKey=formatChainList(picked);
  const [days,setDays]=useState<1|7|30>(1);
  const [intel,setIntel]=useState<'signals'|'moves'>('signals');
  const pulse=useQuery({queryKey:['home-network-pulse','hourly-v4'],queryFn:async({signal})=>{const r=await fetch('/api/markets/home',{signal});if(!r.ok)throw Error('Network data unavailable');return await r.json() as Overview;},staleTime:60000,refetchInterval:180000,retry:1});
  const marketQueries=useQueries({queries:TRADE_CHAINS.map(id=>({queryKey:['markets',id,'all',1,''],queryFn:async({signal}:{signal:AbortSignal})=>{const r=await fetch(`/api/markets?chain=${id}&kind=all&page=1`,{signal});if(!r.ok)throw Error('Markets unavailable');return await r.json() as MarketPage;},staleTime:15000,refetchInterval:30000,retry:false}))});
  const overviewByChain = new Map(pulse.data?.networks.map(network => [network.chain, network]));
  const selected: Network[] = active.map(chain => overviewByChain.get(chain) ?? {
    chain, volume: null, previousVolume: null, change: null, volume7d: null,
    protocols: [], history: [], asOf: null, stale: true,
  });
  const complete=selected.length===active.length&&selected.every(n=>n.volume!==null);
  const hourlyReady=hasHourlyCoverage(pulse.data?.hourly?.networks,selected);
  const chartDays=days===1&&!hourlyReady?7:days;
  const period=volumePeriod(selected,days);
  const chartPeriod=volumePeriod(chartDays===1?selected.map(n=>({...n,hourlyHistory:pulse.data?.hourly?.networks.find(p=>p.chain===n.chain)?.history})):selected,chartDays);
  const volume=complete?period.volume:null;
  const history=complete?chartPeriod.history:[];
  const protocols=selected.flatMap(n=>n.protocols.map(p=>({...p,chain:n.chain,volume:p.volumes?.[days]??(days===1?p.volume:null),change:p.changes?.[days]??(days===1?p.change:null)}))).sort((a,b)=>(b.volume??0)-(a.volume??0));
  const pools=primaryMarketPools(marketQueries.flatMap(q=>q.data?.pools||[])).filter(p=>inView(p.chain)&&spotEligible(p));
  const hot=hotMarkets(pools,'m5');
  const recent=[...pools].filter(p=>p.discoveredAt&&Date.now()-p.discoveredAt<86400000&&Date.now()>=p.discoveredAt).sort((a,b)=>(b.discoveredAt||0)-(a.discoveredAt||0));
  const movers=[...pools].filter(p=>p.riskStatus==='clear'&&p.change24h!=null).sort((a,b)=>Math.abs(b.change24h!)-Math.abs(a.change24h!)).slice(0,4);
  return <div className="home-workspace">
    <header className="home-heading"><div><span className="home-eyebrow">MOPAO TERMINAL</span><h1>{t("Market Pulse")}</h1></div><div className="home-networks" role="group" aria-label="Home network">{networks.map(n=><button key={n.id} aria-pressed={n.id==='all'?!picked.length:picked.includes(n.id)} onClick={()=>toggle(n.id)}>{n.logo?<img src={n.logo} alt=""/>:<Layers3 size={14}/>} {n.id==='all'?<span>{t("All")}<span className="phone-chain-all"> {t("Networks")}</span></span>:<span>{t(n.name)}</span>}</button>)}</div><Link className="home-open-market" to="/spot"><Search size={15}/>Explore Markets</Link></header>
    <div className="home-pulse-grid"><section className="home-panel home-volume-panel"><header><div className="home-section-title"><Activity size={17}/><h2>{t("On-Chain Activity")}</h2></div><div className="home-period-tabs" role="group" aria-label="Volume timeframe">{([1,7,30] as const).map(d=><button key={d} aria-pressed={days===d} onClick={()=>setDays(d)}>{d===1?'24H':`${d}D`}</button>)}</div></header><div className="home-volume-top"><div><span className="home-muted">DEX Trading Volume · {days===1?'24 Hours':`${days} Days`}</span><div className="home-main-value">{money(complete?period.volume:null)}<Change value={complete?period.change:null}/></div></div><span className="home-period-comparison">vs Previous {days===1?'24 Hours':`${days} Days`}</span></div><VolumeChart key={chainKey+chartDays} rows={history} days={chartDays} loading={pulse.isPending||pulse.isFetching} retry={()=>void pulse.refetch()}/></section>
    <section className="home-panel home-network-panel"><header><div className="home-section-title"><ChartNoAxesCombined size={17}/><h2>{t("Network Breakdown")}</h2></div><div className="home-period-tabs" role="group" aria-label="Network and protocol timeframe">{([1,7,30] as const).map(d=><button key={d} aria-pressed={days===d} onClick={()=>setDays(d)}>{d===1?'24H':`${d}D`}</button>)}</div></header><div className="home-network-cards" data-many={period.networks.length>2?"":undefined}>{period.networks.map(n=><div key={n.chain} className="home-network-card" style={{"--net-color":NETWORK_COLORS[n.chain]??"#1d837d"} as CSSProperties}><div><Logo src={chainMeta(n.chain).logo} name={chainMeta(n.chain).short}/><strong>{chainMeta(n.chain).name}</strong><Change value={n.change}/></div><strong className="home-network-value">{money(n.volume)}</strong><div className="home-share-track"><span style={{width:volume&&n.volume!=null?`${Math.min(100,n.volume/volume*100)}%`:'0%'}}/></div><small>{volume&&n.volume!=null?`${(n.volume/volume*100).toFixed(1)}% of Total Volume`:'Volume Unavailable'}</small></div>)}{!selected.length&&<div className="home-list-empty">{pulse.isError?'Network data is unavailable.':'Loading Network Activity'}</div>}</div><ProtocolRankings protocols={protocols} loading={pulse.isPending} days={days}/><div className="home-network-foot"><span>Markets on Mopao<strong>{marketQueries.some(q=>q.data)?compact(pools.length):'—'}</strong></span><span>Active DEX Protocols<strong>{complete?compact(protocols.filter(p=>!p.launchpad&&(p.volume??0)>=1_000_000*days).length):'—'}</strong></span></div></section></div>

    <div className="home-market-grid"><MarketList rows={hot} kind="hot" loading={marketQueries.some(q=>q.isPending)} failed={marketQueries.filter((_,i)=>inView(TRADE_CHAINS[i])).some(q=>q.isError)} chain={chainKey}/><MarketList rows={recent} kind="new" loading={marketQueries.some(q=>q.isPending)} failed={marketQueries.filter((_,i)=>inView(TRADE_CHAINS[i])).some(q=>q.isError)} chain={chainKey}/></div>

    <section className="home-panel home-intelligence"><header><div className="home-section-title"><Radar size={17}/><h2>{t("Market Intelligence")}</h2></div><div className="home-intel-tabs" role="group" aria-label="Intelligence view"><button aria-pressed={intel==='signals'} onClick={()=>setIntel('signals')}>{t("Mopao Signals")}</button><button aria-pressed={intel==='moves'} onClick={()=>setIntel('moves')}>{t("Market Moves")}</button></div></header>{intel==='signals'?<StoryCoverflow excludeRobinhood/>:<div className="home-move-grid">{movers.map(p=><Link state={{returnTo:"/"}} key={p.id} to={`/trade/spot/${p.chain}/${p.base.address}`}><Logo src={p.base.logo} name={p.base.symbol||p.name}/><strong>{p.base.symbol}</strong><Change value={p.change24h}/><small>24h Volume {money(p.volume)}</small><small>Liquidity {money(p.liquidity)}</small></Link>)}{!movers.length&&<div className="home-list-empty">No verified market moves available.</div>}</div>}</section>

    <HomeNavigation/>
  </div>;
}
