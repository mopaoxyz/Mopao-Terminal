import { useEffect,useState } from "react";
import { useAccount } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { BellRing,X } from "lucide-react";
import { stockLimitApi } from "../lib/stock-provider";
import { readOrderState,saveOrderState,openNotifications } from "../lib/order-notifications";
import { reconcileOrders,orderEventTitle,type OrderEvent,type OrderObservation,type OrderStatus } from "../lib/order-events";
const USDG="0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const CONTRACT="0xcab2fa2eeab7065b45cbcf6e3936dde2506b4f6c";
async function observe(wallet:string,stocks:Array<{symbol:string;address:string}>){
 const catalog=new Map(stocks.map(s=>[s.address.toLowerCase(),s.symbol]));
 const results:OrderObservation[]=[];
 // Queries are sequential, paginated and bounded. Missing rows never create events.
 for(const status of ["active","filled","cancelled","expired"] as OrderStatus[]){
  for(let page=1;page<=5;page++){
   const data=await stockLimitApi("orders?"+new URLSearchParams({chainId:"4663",maker:wallet,status,page:String(page),pageSize:"100"}));
   if(!Array.isArray(data.orders))throw new Error("Order status response unavailable.");
   for(const o of data.orders){
    if(String(o.maker).toLowerCase()!==wallet.toLowerCase()||String(o.contractAddress).toLowerCase()!==CONTRACT)continue;
    const makerAsset=String(o.makerAsset).toLowerCase(),takerAsset=String(o.takerAsset).toLowerCase();
    const side=makerAsset===USDG?"buy":takerAsset===USDG?"sell":null;
    const symbol=catalog.get(side==="buy"?takerAsset:makerAsset);
    if(!side||!symbol||!/^\d+$/.test(String(o.id))||!/^\d+$/.test(String(o.filledMakingAmount??"0")))continue;
    results.push({id:String(o.id),side,symbol,status,filled:String(o.filledMakingAmount??"0")});
   }
   if(!data.pagination?.hasMore)break;
  }
 }
 return results;
}
export function OrderNotificationsWatcher(){
 const account=useAccount(),wallet=account.address;
 const [toast,setToast]=useState<OrderEvent|null>(null);
 const stocks=useQuery({queryKey:["stock-preview"],queryFn:async()=>{const r=await fetch("/api/stock-preview");if(!r.ok)throw new Error("Stock unavailable");return r.json() as Promise<{stocks:Array<{symbol:string;address:string}>}>;},enabled:!!wallet,staleTime:15000});
 const observations=useQuery({queryKey:["stock-order-notifications",wallet?.toLowerCase()],queryFn:()=>observe(wallet!,stocks.data!.stocks),enabled:!!wallet&&!!stocks.data,refetchInterval:30000,refetchIntervalInBackground:false,refetchOnWindowFocus:true,retry:1});
 useEffect(()=>{setToast(null);},[wallet]);
 useEffect(()=>{
  if(!wallet||!observations.data)return;
  let cancelled=false;
  const apply=()=>{
  if(cancelled)return;
  const result=reconcileOrders(readOrderState(wallet),observations.data!,Date.now());
  saveOrderState(wallet,result.state);
  if(!result.added.length)return;
  setToast(result.added[result.added.length-1]);
  // No permission prompt without a user gesture. Mobile can still use the in-app inbox.
  try{if(typeof Notification!=="undefined"&&Notification.permission==="granted"){const last=result.added[result.added.length-1];new Notification("MOPAO Order Update",{body:orderEventTitle(last),icon:"/mopao-favicon.png",tag:`mopao-order-${last.id}`});}}catch{/* Unsupported browsers retain the inbox event. */}
  };
  if(navigator.locks)void navigator.locks.request(`mopao-order-events:${wallet.toLowerCase()}`,apply).catch(()=>{if(!cancelled)apply();});else apply();
  return()=>{cancelled=true;};
 },[wallet,observations.data,observations.dataUpdatedAt]);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(null),8000);return()=>clearTimeout(timer);},[toast]);
 if(!toast)return null;
 return <div role="status" className="glass fixed right-4 top-[calc(16px+env(safe-area-inset-top))] z-40 flex w-[min(350px,calc(100vw-32px))] items-start gap-3 rounded-2xl p-4 shadow-xl"><BellRing size={18} className="mt-0.5 shrink-0 text-up"/><button type="button" onClick={()=>{openNotifications();setToast(null);}} className="min-w-0 flex-1 text-left"><span className="block text-xs font-semibold">{orderEventTitle(toast)}</span><span className="mt-1 block text-[11px] text-ink-3">Order #{toast.orderId} · View activity</span></button><button type="button" aria-label="Dismiss order notification" onClick={()=>setToast(null)} className="p-1 text-ink-3"><X size={14}/></button></div>;
}
