import { useState } from 'react';
import {chainMeta} from '../lib/chains';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { ExternalLink, Users, Droplets, BarChart3 } from 'lucide-react';
import { Crosshair, Shirt, Network, ScanEye, Layers } from 'lucide-react';
export function TerminalAudit({data}:{data?:MarketStats}){return <section className="terminal-info terminal-audit"><h3>Holder distribution</h3><div className="terminal-info-grid">{[['Top 10', 'top10HoldingsPercent',40,Users],['Dev','devHoldingsPercent',10,Shirt],['Snipers','snipersPercent',15,Crosshair],['Insiders','insidersPercent',15,Network],['Bundlers','bundlersPercent',15,Layers]].map(([label,key,limit,Icon])=>{const value=data?.audit?.[String(key)];const I=Icon as typeof ScanEye;return <div key={String(key)} title="Reported concentration; not a safety guarantee"><I size={13}/><strong className={value==null?'':Number(value)>=Number(limit)?'terminal-down':'terminal-up'}>{value==null?'—':number(value)+'%'}</strong><span>{String(label)}</span></div>;})}</div></section>;}
export type MarketStats={price?:string;marketCap?:string;liquidity?:string;curveLiquidity?:string;volume24H?:string;holders?:string;circSupply?:string;audit?:Record<string,string>;bondingPercent?:string;priceChange5M?:string;priceChange1H?:string;priceChange4H?:string;priceChange24H?:string};
export function terminalDataQuery<T>(chain: string, address: string, kind: string) {
 return queryOptions({
  queryKey: ['terminal', chain, address, kind],
  queryFn: async ({signal}) => {
   const params = new URLSearchParams({chain, address, kind});
   const response = await fetch('/api/trenches/terminal?' + params, {signal: kind === 'trades' ? AbortSignal.any([signal, AbortSignal.timeout(7000)]) : signal});
   if (!response.ok) throw Error('Data unavailable');
   return (await response.json()).items as T[];
  },
  staleTime: kind === 'trades' ? 4000 : undefined,
  retry: kind === 'trades' ? false : 1,
 });
}
export function useTerminalData<T>(chain: string, address: string, kind: string, enabled = true) {
 return useQuery({...terminalDataQuery<T>(chain, address, kind), enabled, refetchInterval: kind === 'holders' ? 30000 : 5000});
}
/** Beyond trillions Intl prints full digits ("4,482,114,973T"); continue the suffix ladder like other terminals. */
const BIG_SUFFIXES=['Qa','Qi','Sx','Sp','Oc','No','Dc'];
export function bigCompact(n:number){const abs=Math.abs(n);if(abs<1e15)return null;const tier=Math.min(BIG_SUFFIXES.length-1,Math.floor(Math.log10(abs)/3)-5);const scaled=n/10**(15+tier*3);return (Math.abs(scaled)>=1000?scaled.toExponential(2):scaled.toLocaleString('en-US',{maximumFractionDigits:2}))+BIG_SUFFIXES[tier];}
export function number(value:unknown,currency=false){if(value==null||value==='')return '—';const n=Number(value);if(!Number.isFinite(n))return '—';{const big=bigCompact(n);if(big)return (currency?'$':'')+big;}return (currency?'$':'')+(Math.abs(n)>0&&Math.abs(n)<.0001?compactPrice(n):new Intl.NumberFormat('en-US',{notation:Math.abs(n)>=10000?'compact':'standard',maximumSignificantDigits:4}).format(n));}
export function TerminalPerformance({data}:{data?:MarketStats}){return <div className="terminal-performance">{[['5M',data?.priceChange5M],['1H',data?.priceChange1H],['4H',data?.priceChange4H],['24H',data?.priceChange24H]].map(([label,value])=><div key={label}><span>{label}</span><b className={value==null?'':Number(value)<0?'terminal-down':'terminal-up'}>{value==null?'—':(Number(value)>0?'+':'')+number(value)+'%'}</b></div>)}</div>;}
/** Header stats like other terminals: $2.51K / $1.2M / 1B. Tiny values keep the precise formatter. */
export function compactNumber(value:unknown,currency=false){if(value==null||value==='')return '—';const n=Number(value);if(!Number.isFinite(n))return '—';{const big=bigCompact(n);if(big)return (currency?'$':'')+big;}if(Math.abs(n)>0&&Math.abs(n)<.01)return number(n,currency);return (currency?'$':'')+new Intl.NumberFormat('en-US',{notation:Math.abs(n)>=1000?'compact':'standard',maximumFractionDigits:2}).format(n);}
export function TerminalStats({data}:{data?:MarketStats}){
 const change=data?.priceChange24H!==undefined&&data.priceChange24H!==''&&Number.isFinite(Number(data.priceChange24H))?Number(data.priceChange24H):null;
 const bonding=data?.bondingPercent!==undefined&&data.bondingPercent!==''&&Number.isFinite(Number(data.bondingPercent))?Number(data.bondingPercent):null;
 const liquidity:[string,string|undefined,boolean]=data?.liquidity == null && data?.curveLiquidity != null
  ? ['Curve Reserve',data.curveLiquidity,true] : ['Liquidity',data?.liquidity,true];
 const rows:[string,string|undefined,boolean][]=[['Price',data?.price,true],liquidity,['24h volume',data?.volume24H,true],['Supply',data?.circSupply,false],['Holders',data?.holders,false]];
 return <div className="terminal-metrics">
  <div className="terminal-metric-lead"><span>Market cap</span><strong>{compactNumber(data?.marketCap,true)}{change!==null&&<em className={change>=0?'is-up':'is-down'} title="24h price change">{change>=0?'+':''}{change.toFixed(2)}%</em>}</strong></div>
  {rows.map(([label,value,currency])=><div key={label}><span>{label}</span><strong>{label==='Price'?number(value,currency):compactNumber(value,currency)}</strong></div>)}
  {bonding!==null&&bonding<100&&<div className="terminal-metric-bonding"><span>Bonding</span><strong>{bonding.toFixed(1).replace(/\.0$/,'')}%<i><b style={{width:`${Math.max(0,Math.min(100,bonding))}%`}}/></i></strong></div>}
 </div>;
}
type Trade={id:string;type:string;price:string;volume:string;time:string;userAddress:string;changedTokenInfo?:{amount:string;tokenContractAddress?:string;tokenAddress?:string}[]};
type Holder={holderWalletAddress:string;holdAmount:string;holdPercent:string;totalPnlUsd:string};
export function TerminalActivity({chain,address,wallet,tradesOnly=false}:{chain:string;address:string;wallet?:string;tradesOnly?:boolean}){
 const[tab,setTab]=useState('Trades');const[mine,setMine]=useState(false);const trades=useTerminalData<Trade>(chain,address,'trades',tab==='Trades');const holders=useTerminalData<Holder>(chain,address,'holders',tab==='Holders');const query=tab==='Trades'?trades:holders;
 const explorer=chainMeta(chain).explorer+(chain==='501'?'/account/':'/address/');
 return <section className="terminal-activity"><header><div>{(tradesOnly?['Trades']:['Trades','Holders']).map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>{tab==='Trades'&&<button disabled={!wallet} aria-pressed={mine} onClick={()=>setMine(!mine)}>{mine?'My trades':'All trades'}</button>}</header><div className="terminal-table-scroll" tabIndex={0} role="region" aria-label={tab}>{query.isLoading?<p className="terminal-empty">Loading {tab.toLowerCase()}…</p>:query.isError&&!query.data?<div className="terminal-empty">{tab} unavailable from the data provider. <button onClick={()=>void query.refetch()}>Retry</button></div>:tab==='Trades'?<table><thead><tr>{['Time','Side','Price','Amount','Total USD','Trader'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{trades.data?.filter(t=>!mine||t.userAddress?.toLowerCase()===wallet?.toLowerCase()).map(t=>{const own=Boolean(wallet&&t.userAddress?.toLowerCase()===wallet.toLowerCase());return <tr key={t.id} className={own?'is-own':undefined}><td>{Number(t.time)>0?new Date(Number(t.time)).toLocaleTimeString():'—'}</td><td className={t.type==='buy'?'terminal-up':'terminal-down'}>{t.type==='buy'?'Buy':'Sell'}</td><td>{number(t.price,true)}</td><td>{number(t.changedTokenInfo?.find(x=>(x.tokenContractAddress||x.tokenAddress)?.toLowerCase()===address.toLowerCase())?.amount)}</td><td className={t.type==='buy'?'terminal-up':'terminal-down'}>{number(t.volume,true)}</td><td>{!t.userAddress?'—':<a className="terminal-trader-link" target="_blank" rel="noopener noreferrer" href={explorer+t.userAddress} aria-label={t.userAddress ? `View trader ${t.userAddress}` : "View trader"}>{own&&<span className="trade-you">You</span>}<span className="terminal-trader-address">{t.userAddress?.slice(0,5)}…{t.userAddress?.slice(-4)}</span><ExternalLink size={10}/></a>}</td></tr>;})}</tbody></table>:<table><thead><tr><th>Rank</th><th>Holder</th><th>Amount</th><th>Share</th><th>Total PnL</th></tr></thead><tbody>{holders.data?.map((h,i)=><tr key={h.holderWalletAddress}><td>{i+1}</td><td><a href={explorer+h.holderWalletAddress} target="_blank" rel="noopener noreferrer">{h.holderWalletAddress.slice(0,6)}…{h.holderWalletAddress.slice(-4)} <ExternalLink size={10}/></a></td><td>{number(h.holdAmount)}</td><td>{number(h.holdPercent)}%</td><td className={Number(h.totalPnlUsd)<0?'terminal-down':'terminal-up'}>{number(h.totalPnlUsd,true)}</td></tr>)}</tbody></table>}{!query.isLoading&&!query.isError&&query.data?.length===0&&<p className="terminal-empty">{tab==="Holders"?"Holder breakdown is not provided for this token.":"No trades reported yet."}</p>}</div></section>;
}
export function TerminalInfo({data,chain,address}:{data?:MarketStats;chain:string;address:string}){return <section className="terminal-info"><h3>Token information</h3><div className="terminal-info-grid">{[[Users,'Holders',number(data?.holders)],[Droplets,'Liquidity',number(data?.liquidity,true)],[BarChart3,'24h volume',number(data?.volume24H,true)]].map(([Icon,label,value])=>{const I=Icon as typeof Users;return <div key={String(label)}><I size={14}/><strong>{String(value)}</strong><span>{String(label)}</span></div>;})}</div><a href={`${chainMeta(chain).explorer}/token/${address}`} target="_blank" rel="noopener noreferrer">View contract <ExternalLink size={11}/></a></section>;}
import {compactPrice} from '../lib/compact-price';
