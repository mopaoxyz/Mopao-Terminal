import { useState } from 'react';
import { TradePhoneDialog, usePhoneTradeLayout } from './TradePhoneDialog';
import { Users, CodeXml, Crosshair, UserRoundSearch, Network, Flame, Files, Fuel, RotateCcw, ChevronRight, type LucideIcon } from 'lucide-react';
import {chainMeta} from '../lib/chains';
import { useTerminalData, number, type MarketStats } from './TerminalData';
import { useQuery } from '@tanstack/react-query';
type Advanced={top10HoldPercent?:string;devHoldingPercent?:string;bundleHoldingPercent?:string;sniperHoldingPercent?:string;suspiciousHoldingPercent?:string;lpBurnedPercent?:string;totalFee?:string;devLaunchedTokenCount?:string;devCreateTokenCount?:string;tokenTags?:string[]};
export function TokenSecurity({chain,address,data}:{chain:string;address:string;data?:MarketStats}){
 const q=useTerminalData<Advanced>(chain,address,'advanced');const a=q.data?.[0];
 // On phones Token Info is a row that opens its own sheet, so the trade sheet never grows or scrolls because of it.
 const phone=usePhoneTradeLayout();const [open,setOpen]=useState(false);
 const social=useQuery({queryKey:['token-socials',chain,address],queryFn:async()=>{const r=await fetch(`/api/trenches/socials?chain=${chain}&address=${encodeURIComponent(address)}`);if(!r.ok)throw Error();return r.json() as Promise<{dexPaid?:boolean}>;},staleTime:120000});
 const paid=a?.tokenTags?.includes('dexScreenerPaid')?true:social.data?.dexPaid;
 const pct=(v?:string)=>v==null||v===''?'—':number(v)+'%';
 const color=(v:string|undefined,limit:number,inverse=false)=>v==null||v===''?'':(inverse?Number(v)<limit:Number(v)>=limit)?'terminal-down':'terminal-up';
 const metrics:{icon:LucideIcon;label:string;value:string;status:string;hint:string}[]=[
  {icon:CodeXml,label:'Dev holding',value:pct(a?.devHoldingPercent),status:color(a?.devHoldingPercent,10),hint:'Developer holding share'},
  {icon:Crosshair,label:'Snipers',value:pct(a?.sniperHoldingPercent),status:color(a?.sniperHoldingPercent,15),hint:'Reported sniper holding share'},
  {icon:UserRoundSearch,label:'Insiders',value:pct(data?.audit?.insidersPercent),status:color(data?.audit?.insidersPercent,15),hint:'Reported insider holding share'},
  {icon:Network,label:'Bundlers',value:pct(a?.bundleHoldingPercent),status:color(a?.bundleHoldingPercent,15),hint:'Reported bundle holding share'},
  {icon:Flame,label:'LP burned',value:pct(a?.lpBurnedPercent),status:color(a?.lpBurnedPercent,99,true),hint:'Reported liquidity pool burned share'},
  {icon:Users,label:'Holders',value:number(data?.holders),status:'',hint:'Number of token holding addresses'},
 ];
 const top=a?.top10HoldPercent??data?.audit?.top10HoldingsPercent;
 const refresh=<button aria-label="Refresh token information" onClick={()=>void q.refetch()}><RotateCcw size={13}/></button>;
 const body=<><div className="token-concentration"><span><Users size={13}/>Top 10 holders</span><b className={color(top,40)}>{pct(top)}</b></div>
  <div className="token-security-metrics">{metrics.map(m=><div key={m.label} title={m.hint}><div><m.icon size={13} strokeWidth={1.5}/><strong className={m.status}>{m.value}</strong></div><span>{m.label}</span></div>)}</div>
  <div className="token-developer-row"><span><Files size={13}/>Dev tokens</span><b>{a?.devLaunchedTokenCount!=null&&a?.devCreateTokenCount!=null?`${a.devLaunchedTokenCount}/${a.devCreateTokenCount}`:'—'}</b></div>
  <div className="token-security-services"><div><div><i className="token-dex-mark" aria-hidden="true"/><strong className={paid==null?'':paid?'terminal-up':'terminal-down'}>{paid==null?'—':paid?'Paid':'Unpaid'}</strong></div><span>Dex Paid</span></div><div><div><Fuel size={13}/><strong>{number(a?.totalFee)}</strong><img className="token-fee-network" src={chainMeta(chain).logo} alt={chainMeta(chain).native}/></div><span>Fees Paid</span></div></div></>;
 if(phone)return <><section className="terminal-info token-security-v2" data-collapsed="true"><header><h3>Token Info</h3><button className="token-info-toggle" aria-label="Open token information" aria-haspopup="dialog" onClick={()=>setOpen(true)}><ChevronRight size={14}/></button>{refresh}</header></section>
  {open&&<TradePhoneDialog title="Token Info" onClose={()=>setOpen(false)}><section className="terminal-info token-security-v2">{body}</section></TradePhoneDialog>}</>;
 return <section className="terminal-info token-security-v2"><header><h3>Token Info</h3>{refresh}</header>
  {body}
 </section>;
}
