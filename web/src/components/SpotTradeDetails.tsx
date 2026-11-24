import { copyText } from "../lib/clipboard";
import {ArrowLeft,ArrowUpRight,ChevronDown,Info,Copy,Check,X} from 'lucide-react';
import {chainMeta} from '../lib/chains';
import {useQuery} from '@tanstack/react-query';
import {useEffect,useRef,useState} from 'react';

import {Link,useLocation} from 'react-router-dom';

import {formatUnits} from 'viem';

import {number,useTerminalData, type MarketStats} from './TerminalData';
import {TerminalSocials} from './TerminalSocials';

export function SpotTradeHeader({chain,address,symbol,name,logo,data}:{chain:string;address:string;symbol:string;name?:string;logo?:string;data?:MarketStats}){
 const location=useLocation();
 const backTo=location.state?.returnTo==="/"?"/":"/spot";
 const [copied,setCopied]=useState(false),[brokenLogo,setBrokenLogo]=useState(false);
 useEffect(()=>setBrokenLogo(false),[logo]);
 useEffect(()=>{if(!copied)return;const timer=setTimeout(()=>setCopied(false),1800);return()=>clearTimeout(timer);},[copied]);
 return <header className="terminal-tokenbar spot-trade-header"><div className="spot-asset-cluster"><Link to={backTo} className="terminal-back" aria-label={backTo==="/"?"Back to Home":"Back to Markets"}><ArrowLeft size={15}/></Link><div className="spot-asset-avatar">{logo&&!brokenLogo?<img src={logo} alt="" decoding="async" onError={()=>setBrokenLogo(true)}/>:<span>{symbol.slice(0,2)}</span>}</div><div className="spot-asset-description"><div className="spot-asset-title"><strong>{symbol}</strong>{name&&name.toLowerCase()!==symbol.toLowerCase()&&<span>{name}</span>}<span className="spot-market-label">Spot</span></div><div className="spot-asset-meta"><span className="spot-asset-network"><img src={chainMeta(chain).logo} alt=""/>{chainMeta(chain).name}</span><button className="spot-contract-short" aria-label="Copy Contract Address" onClick={()=>void copyText(address).then(()=>setCopied(true)).catch(()=>setCopied(false))}>{address.slice(0,5)}…{address.slice(-4)}{copied?<Check size={10}/>:<Copy size={10}/>}</button><TerminalSocials chain={chain} address={address}/><SpotRiskSummary chain={chain} address={address} symbol={symbol} data={data}/></div></div></div><SpotStats data={data}/></header>;
}

type SpotAudit={top10HoldPercent?:string;devHoldingPercent?:string;bundleHoldingPercent?:string;sniperHoldingPercent?:string;lpBurnedPercent?:string;totalFee?:string;tokenTags?:string[]};
export function SpotRiskSummary({chain,address,data,symbol}:{chain:string;address:string;data?:MarketStats;symbol:string}){
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const [open,setOpen]=useState(false),[copied,setCopied]=useState(false);
 useEffect(()=>{if(open&&!dialog.current?.open)dialog.current?.showModal();if(!open&&dialog.current?.open){dialog.current.close();trigger.current?.focus();}},[open]);
 useEffect(()=>{if(!copied)return;const timer=setTimeout(()=>setCopied(false),1800);return()=>clearTimeout(timer);},[copied]);
 const query=useTerminalData<SpotAudit>(chain,address,'advanced'),audit=query.data?.[0];
 const socials=useQuery({queryKey:['token-socials',chain,address],queryFn:async()=>{const r=await fetch(`/api/trenches/socials?chain=${chain}&address=${encodeURIComponent(address)}`);if(!r.ok)throw Error('Details unavailable');return r.json() as Promise<{dexPaid?:boolean}>;},staleTime:120000});
 const liquidity=useQuery({queryKey:['spot-liquidity',chain,address],queryFn:async()=>{const r=await fetch(`/api/markets/liquidity?chain=${chain}&address=${encodeURIComponent(address)}`);if(!r.ok)throw Error('Liquidity status unavailable');return r.json() as Promise<{burnedPercent:number|null;lockedPercent:number|null;scope:string}>;},staleTime:60000,refetchInterval:60000,retry:1});
 const burned=audit?.lpBurnedPercent??(liquidity.data?.burnedPercent!=null?String(liquidity.data.burnedPercent):undefined),locked=liquidity.data?.lockedPercent!=null?String(liquidity.data.lockedPercent):undefined;
 const lpStatus=Number(burned)>0&&Number(locked)>0?'Burned + Locked':Number(locked)>0?'Locked':Number(burned)>0?'Burned':'Unknown';
 const top=audit?.top10HoldPercent??data?.audit?.top10HoldingsPercent,paid=audit?.tokenTags?.includes('dexScreenerPaid')?true:socials.data?.dexPaid;
 const percent=(value?:string)=>value==null||value===''?'—':number(value)+'%';
 const tone=(value:string|undefined,limit:number,inverse=false)=>value==null||value===''?'':(inverse?Number(value)<limit:Number(value)>=limit)?'terminal-down':'terminal-up';
 const basic=[['Circulating Supply',number(data?.circSupply),''],['Holders',number(data?.holders),''],['LP Burned',percent(burned),''],['LP Locked',percent(locked),'']];
 const advanced=[['Top 10 Holders',percent(top),tone(top,40)],['Dev Holding',percent(audit?.devHoldingPercent),tone(audit?.devHoldingPercent,10)],['Snipers',percent(audit?.sniperHoldingPercent),tone(audit?.sniperHoldingPercent,15)],['Insiders',percent(data?.audit?.insidersPercent),tone(data?.audit?.insidersPercent,15)],['Bundlers',percent(audit?.bundleHoldingPercent),tone(audit?.bundleHoldingPercent,15)],['Fees Paid',audit?.totalFee==null?'—':number(audit.totalFee)+' '+chainMeta(chain).native,'']];
 return <div className="spot-token-tools">{lpStatus!=='Unknown'&&<span className="spot-lp-badge">LP<span>{lpStatus}</span></span>}<button ref={trigger} className="spot-info-trigger" onClick={()=>setOpen(true)} aria-haspopup="dialog"><Info size={13}/>Token Info</button><dialog className="spot-info-dialog" ref={dialog} aria-labelledby="spot-info-title" onCancel={()=>setOpen(false)} onClick={event=>{if(event.target===event.currentTarget){const r=event.currentTarget.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)setOpen(false);}}}><header><div><small>{chain==='501'?'SOLANA':'BNB SMART CHAIN'}</small><h2 id="spot-info-title">{symbol} <span>Token Info</span></h2></div><button aria-label="Close Token Info" onClick={()=>setOpen(false)}><X size={17}/></button></header><div className="spot-info-overview"><span>Liquidity Status</span><strong>{lpStatus}</strong><span className="spot-info-dex">DEX Profile <b>{paid==null?'—':paid?'Paid':'Unpaid'}</b></span></div><dl className="spot-info-facts">{basic.map(([label,value,color])=><div key={label}><dt>{label}</dt><dd className={color}>{value}</dd></div>)}</dl><section className="spot-info-contract"><span>Contract Address</span><div><code>{address}</code><button aria-label="Copy Contract Address" onClick={()=>void copyText(address).then(()=>setCopied(true)).catch(()=>setCopied(false))}>{copied?<Check size={14}/>:<Copy size={14}/>}</button><a href={`${chainMeta(chain).explorer}/token/${address}`} target="_blank" rel="noopener noreferrer" aria-label="View Contract in Explorer"><ArrowUpRight size={15}/></a></div></section><details className="spot-info-advanced"><summary>Advanced<ChevronDown size={13}/></summary><dl>{advanced.map(([label,value,color])=><div key={label}><dt>{label}</dt><dd className={color}>{value}</dd></div>)}</dl></details><p className="spot-info-note">Lock data covers reported LP holders. Missing data does not mean unlocked.</p></dialog></div>;

}



export function SpotStats({data}:{data?:MarketStats}) {

  const change=data?.priceChange24H;

  return <div className="spot-market-stats"><div className="spot-last-price"><span>Last Price</span><strong>{number(data?.price,true)}</strong><b className={change==null?'':Number(change)<0?'terminal-down':'terminal-up'}>{change==null?'—':`${Number(change)>0?'+':''}${number(change)}%`} <small>24h</small></b></div><div className="spot-market-metrics">{[['Market Cap',data?.marketCap,true],['Volume 24h',data?.volume24H,true],['Liquidity',data?.liquidity,true]].map(([label,value,currency])=><div key={String(label)}><span>{label}</span><strong>{number(value,Boolean(currency))}</strong></div>)}</div></div>;

}



export function SpotHolding({wallet,raw,decimals,price,symbol}:{wallet?:string;raw?:string;decimals:number;price?:string;symbol:string}) {

  let amount:number|null=null;

  try {if(raw!=null) amount=Number(formatUnits(BigInt(raw),decimals));}catch{/* unavailable balance */}

  const value=amount!=null&&price!=null&&Number.isFinite(Number(price))?amount*Number(price):null;
  const dust=amount!=null&&amount>0&&((value!=null&&value<.01)||amount<.000001);
  const holding=amount==null?'—':dust||amount===0?'0':amount.toLocaleString('en-US',{maximumFractionDigits:6});
  const valuation=value==null?'—':value<.01?'$0.00':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(value);

  return <section className="spot-holding"><header><strong>My Holdings</strong><Link to="/watchlist?view=portfolio">Portfolio <ArrowUpRight size={12} aria-hidden="true"/></Link></header>{wallet?<div><span title={dust?'Negligible token dust':undefined}>{holding} <small>{symbol}</small></span><strong>{valuation}</strong></div>:<p>Sign in to view your holdings.</p>}</section>;

}

