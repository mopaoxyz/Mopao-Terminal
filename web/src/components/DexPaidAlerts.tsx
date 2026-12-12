import { openNotifications } from "../lib/order-notifications";
import {LanguagePicker} from "./LanguagePicker";
import {useLanguage} from "../lib/language";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { Bell, BellOff, BookOpen, Volume2, X } from "lucide-react";
import { docsPath } from "../lib/site";
import { collectListingAlerts } from "../lib/listing-alerts";
import type { MarketPool } from "../lib/market-explorer";
import { addMarketNotices } from "../lib/market-notifications";
import "./dex-paid-alerts.css";
import "./listing-toast.css";
import { playTradeSound } from "../lib/trade-feedback";
import { SoundSettings } from "./SoundSettings";
import { TRADE_CHAINS, CHAIN_META, chainMeta, isTradeChain, addressKey, toggleChainSelection, readSavedChains, saveChains } from "../lib/chains";
const NETWORKS_KEY="mopao.alerts.networks";
type Token={kind?:"listing"|"spot-paid";chainIndex:string;tokenAddress?:string;tokenContractAddress?:string;symbol:string;name:string;logoUrl?:string;social?:{dexScreenerPaid?:boolean};market?:{marketCapUsd?:string};liquidityUsd?:number;listedAt?:number};
const LISTING_KEY="mopao.new-listing-alerts.enabled";
const KEY="mopao.dex-paid-alerts.enabled";
// A burst of listings must never become a long backlog: keep only the newest few, and drop anything that is no longer news.
const MAX_QUEUE=3,STALE_MS=120_000;
const fresh=(t:Token)=>t.kind!=="listing"||Date.now()-(t.listedAt??Date.now())<STALE_MS;
function pref(){try{return localStorage.getItem(KEY)!=="false";}catch{return true;}}
export function DexPaidAlerts(){
 const {t}=useLanguage();
 const client=useQueryClient(),location=useLocation(),navigate=useNavigate();
 const [enabled,setEnabled]=useState(pref),[toast,setToast]=useState<Token|null>(null),[host,setHost]=useState<Element|null>(null);
 const [settings,setSettings]=useState(false),[settingsTab,setSettingsTab]=useState<"alerts"|"sound">("alerts"),[listingEnabled,setListingEnabled]=useState(()=>{try{return localStorage.getItem(LISTING_KEY)!=="false";}catch{return true;}});
 const [alertChains,setAlertChains]=useState<string[]>(()=>readSavedChains(NETWORKS_KEY));const chainsRef=useRef(alertChains);
 // [] = all networks.
 const allowed=useCallback((chain:string)=>!chainsRef.current.length||chainsRef.current.includes(chain),[]);
 const queue=useRef<Token[]>([]),showing=useRef(false),cooldown=useRef<ReturnType<typeof setTimeout>|null>(null);
 const enqueue=useCallback((token:Token)=>{queue.current.push(token);queue.current=queue.current.filter(fresh);if(queue.current.length>MAX_QUEUE)queue.current.splice(0,queue.current.length-MAX_QUEUE);if(!showing.current&&queue.current.length){showing.current=true;setToast(queue.current.shift()!);}},[]);
 const dismiss=useCallback(()=>{if(cooldown.current)clearTimeout(cooldown.current);setToast(null);cooldown.current=setTimeout(()=>{cooldown.current=null;queue.current=queue.current.filter(fresh);const next=queue.current.shift();if(next)setToast(next);else showing.current=false;},2000);},[]);
 useEffect(()=>()=>{if(cooldown.current)clearTimeout(cooldown.current);},[]);
 const listingActive=useRef(listingEnabled),started=useRef(Date.now()),listingSeen=useRef(new Set<string>());
 useEffect(()=>{listingActive.current=listingEnabled;if(!listingEnabled){queue.current=queue.current.filter(t=>t.kind!=="listing");if(toast?.kind==="listing")dismiss();}},[listingEnabled,dismiss]);
 const active=useRef(enabled),known=useRef(new Map<string,boolean>()),announced=useRef(new Set<string>());
 useEffect(()=>{active.current=enabled;if(!enabled){queue.current=queue.current.filter(t=>t.kind==="listing");if(toast?.kind!=="listing"&&showing.current)dismiss();}},[enabled]);
 useEffect(()=>{const sync=()=>{setEnabled(pref());try{setListingEnabled(localStorage.getItem(LISTING_KEY)!=="false");}catch{}};window.addEventListener("storage",sync);return()=>window.removeEventListener("storage",sync);},[]);
 useEffect(() => {
  const phone = window.matchMedia("(max-width: 767px)");
  const find = () => setHost(document.querySelector(phone.matches
    ? ".mopao-alert-mobile-host" : ".mopao-shared-navigation"));
  find();
  const observer = new MutationObserver(find);
  observer.observe(document.body, {childList:true, subtree:true});
  phone.addEventListener("change", find);
  return () => {
    observer.disconnect();
    phone.removeEventListener("change", find);
  };
 }, [location.pathname]);
 useEffect(()=>{
 const inspect=(data:unknown)=>{const items=(data as {items?:Token[]})?.items;if(!Array.isArray(items))return;
 for(const t of items){const address=t.tokenContractAddress||t.tokenAddress,paid=t.social?.dexScreenerPaid;if(!address||!isTradeChain(t.chainIndex)||typeof paid!=="boolean")continue;
 const id=t.chainIndex+":"+addressKey(t.chainIndex,address),previous=known.current.get(id);known.current.set(id,paid);
 if(previous!==false||!paid||!active.current||!allowed(t.chainIndex)||announced.current.has(id))continue;
 announced.current.add(id);
 addMarketNotices([{id:"dex-paid:"+id,title:`${t.symbol} · Dex Paid`,detail:"DEX Screener profile is now paid.",href:`/trade/${t.kind==="spot-paid"?"spot/":""}${t.chainIndex}/${address}`,observedAt:Date.now(),read:false}]);enqueue(t);
 }if(known.current.size>5000)known.current=new Map([...known.current].slice(-3000));};
 // Reuse the shared, cached social-status endpoint for Spot assets too.
 const pending=new Map<string,MarketPool>();let cursor=0,busy=false,stopped=false;
 const collect=()=>{for(const q of client.getQueryCache().findAll({queryKey:["markets"]})){const pools=(q.state.data as {pools?:MarketPool[]})?.pools;for(const p of pools||[])pending.set(p.chain+":"+p.base.address,p);}while(pending.size>1000)pending.delete(pending.keys().next().value!);};
 const checkSpot=async()=>{if(busy||document.hidden)return;collect();const rows=[...pending.values()];if(!rows.length)return;const p=rows[cursor++%rows.length];busy=true;
 try{const r=await fetch(`/api/trenches/socials?chain=${p.chain}&address=${encodeURIComponent(p.base.address)}`);if(!r.ok)return;const social=await r.json();if(stopped)return;const paid=social.dexPaid??social.dexScreenerPaid;inspect({items:[{kind:"spot-paid",chainIndex:p.chain,tokenAddress:p.base.address,name:p.base.name||p.base.symbol||"Token",symbol:p.base.symbol||"",logoUrl:p.base.logo,social:{dexScreenerPaid:paid},market:{marketCapUsd:String(p.marketCap||0)}}]});}catch{/* Unknown status never becomes Unpaid. */}finally{busy=false;}};
 const timer=setInterval(checkSpot,5000);void checkSpot();
 for(const q of client.getQueryCache().findAll({queryKey:["trenches"]}))inspect(q.state.data);
 const unsubscribe=client.getQueryCache().subscribe(e=>{if(e.type!=="updated")return;if(e.query.queryKey[0]==="trenches")inspect(e.query.state.data);
 if(e.query.queryKey[0]==="markets"){
 const pools=(e.query.state.data as {pools?:MarketPool[]})?.pools;if(!Array.isArray(pools))return;
 for(const p of collectListingAlerts(pools,listingSeen.current,started.current,listingActive.current)){if(!allowed(p.chain))continue;const id=p.chain+":"+addressKey(p.chain,p.base.address);
 const href=`/trade/spot/${p.chain}/${p.base.address}`;addMarketNotices([{id:"spot-listing:"+id,title:`${p.base.symbol||p.base.name} · New Listing`,detail:"Now on Spot",href,observedAt:Date.now(),read:false}]);
 enqueue({kind:"listing",chainIndex:p.chain,tokenAddress:p.base.address,symbol:p.base.symbol||"",name:p.base.name||p.base.symbol||"Token",logoUrl:p.base.logo||undefined,market:{marketCapUsd:String(p.marketCap)},liquidityUsd:p.liquidity??undefined,listedAt:p.discoveredAt});
 }
 }
 });
 return()=>{stopped=true;clearInterval(timer);unsubscribe();};
 },[client,enqueue,allowed]);
 const [now,setNow]=useState(Date.now()),shownAt=useRef(0);
 useEffect(()=>{if(!toast)return;shownAt.current=Date.now();setNow(Date.now());playTradeSound(toast.kind==="listing"?'listing':'dexPaid');const tick=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(tick);},[toast]);
 const toggle=()=>{const next=!enabled;active.current=next;setEnabled(next);try{localStorage.setItem(KEY,String(next));}catch{}};
 const toggleNetwork=(id:string)=>{const next=toggleChainSelection(alertChains,id);chainsRef.current=next;setAlertChains(next);saveChains(NETWORKS_KEY,next);queue.current=queue.current.filter(t=>!next.length||next.includes(t.chainIndex));if(toast&&next.length&&!next.includes(toast.chainIndex))dismiss();};
 const toggleListing=()=>{const next=!listingEnabled;listingActive.current=next;setListingEnabled(next);try{localStorage.setItem(LISTING_KEY,String(next));}catch{}};
 const button=<div className="dex-alert-control"><button className="dex-alert-toggle" aria-pressed={enabled||listingEnabled} aria-label="Alert settings" aria-expanded={settings} onClick={()=>setSettings(!settings)}>{enabled||listingEnabled?<Bell size={13}/>:<BellOff size={13}/>}<span className="dex-alert-label">{t("Alerts")}</span><i aria-hidden="true"/></button><span className="mopao-community-links"><a href={docsPath()} target="_blank" rel="noopener noreferrer" aria-label="Mopao Docs" title="Mopao Docs"><BookOpen className="community-brand community-brand-docs" size={14} aria-hidden="true"/><span>Docs</span></a><a href="https://t.me/mopaoxyz" target="_blank" rel="noopener noreferrer" aria-label="Mopao on Telegram" title="Mopao on Telegram"><img className="community-brand" src="/socials/telegram-official.svg" width="14" height="14" alt=""/><span>Telegram</span></a><a href="https://x.com/mopaoxyz" target="_blank" rel="noopener noreferrer" aria-label="Mopao on X" title="X · @mopaoxyz"><img className="community-brand community-brand-x" src="/socials/x.svg" alt=""/><span>X (Twitter)</span></a></span><LanguagePicker/>{settings&&<div className="dex-alert-settings"><header>{t("Alerts")}<button aria-label="Close alert settings" onClick={()=>setSettings(false)}><X size={13}/></button></header><div className="dex-alert-tabs" role="tablist" aria-label="Alert settings"><button type="button" role="tab" aria-selected={settingsTab==="alerts"} onClick={()=>setSettingsTab("alerts")}><Bell size={12}/>{t("Alerts")}</button><button type="button" role="tab" aria-selected={settingsTab==="sound"} onClick={()=>setSettingsTab("sound")}><Volume2 size={12}/>Sound</button></div>{settingsTab==="alerts"?<><button className="dex-alert-option" role="switch" aria-checked={enabled} onClick={toggle}><span>{t("Dex Paid")}</span><span className="dex-alert-switch" aria-hidden="true"><i/></span></button><button className="dex-alert-option" role="switch" aria-checked={listingEnabled} onClick={toggleListing}><span>{t("New Listing")}</span><span className="dex-alert-switch" aria-hidden="true"><i/></span></button><button type="button" className="dex-alert-option" onClick={()=>{setSettings(false);openNotifications();}}><span>Price alerts</span><span aria-hidden="true">›</span></button><div className="dex-alert-networks"><small>Networks</small><div role="group" aria-label="Alert networks">{[["all","All"],...TRADE_CHAINS.map(id=>[id,CHAIN_META[id].short])].map(([id,label])=><button key={id} type="button" aria-pressed={id==="all"?!alertChains.length:alertChains.includes(id)} onClick={()=>toggleNetwork(id)}>{id!=="all"&&<img src={chainMeta(id).logo} alt=""/>}{label}</button>)}</div></div></>:<div className="dex-alert-sound"><SoundSettings/></div>}</div>}</div>;
 const compact=(n:number)=>new Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1}).format(n);
 const cap=Number(toast?.market?.marketCapUsd),liq=Number(toast?.liquidityUsd);
 const ageMs=toast?Math.max(0,now-(toast.listedAt??shownAt.current)):0;
 const age=ageMs<60_000?`${Math.max(1,Math.floor(ageMs/1000))}s ago`:ageMs<3_600_000?`${Math.floor(ageMs/60_000)}m ago`:`${Math.floor(ageMs/3_600_000)}h ago`;
 const open=()=>{if(!toast)return;navigate(`/trade/${toast.kind==="listing"||toast.kind==="spot-paid"?"spot/":""}${toast.chainIndex}/${toast.tokenContractAddress||toast.tokenAddress}`,{state:{returnTo:location.pathname==="/"?"/":"/spot"}});dismiss();};
 const chainLogo=toast?chainMeta(toast.chainIndex).logo:"";
 return <>{host?createPortal(button,host):<div className="dex-alert-fallback">{button}</div>}{toast&&<aside key={`${toast.tokenContractAddress||toast.tokenAddress||""}:${toast.kind??""}`} className={"dex-paid-toast is-"+(toast.kind==="listing"?"listing":"paid")} role="status">
  <header><span className="dex-toast-badge"><i aria-hidden="true"/>{toast.kind==="listing"?t("New Listing"):t("Dex Paid")}</span><span className="dex-toast-age">{age}</span>{queue.current.length>0&&<span className="dex-queue-count">+{queue.current.length} queued</span>}<button className="dex-toast-close" aria-label="Dismiss notification" onClick={dismiss}><X size={14}/></button></header>
  <section onClick={open}>
   <span className="dex-toast-avatar">{toast.logoUrl?<img src={toast.logoUrl} alt=""/>:<b>{(toast.symbol||toast.name).slice(0,2).toUpperCase()}</b>}<img className="dex-toast-chain" src={chainLogo} alt={chainMeta(toast.chainIndex).short}/></span>
   <div className="dex-toast-body"><strong>{toast.name||toast.symbol}</strong>
    <p>{toast.symbol&&<b>{toast.symbol}</b>}{cap>0&&<span>MC ${compact(cap)}</span>}{liq>0&&<span>Liq ${compact(liq)}</span>}{toast.kind!=="listing"&&<span>DEX Screener paid</span>}</p></div>
   <button className="dex-toast-view" onClick={e=>{e.stopPropagation();open();}}>{t("View")}</button>
  </section>
  <i className="dex-toast-progress" aria-hidden="true" onAnimationEnd={dismiss}/>
 </aside>}</>;
}
