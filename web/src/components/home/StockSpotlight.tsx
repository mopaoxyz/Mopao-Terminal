import { useEffect, useState } from "react";
import { Sparkline } from "../ui/Sparkline";
import { useCalm } from "../../lib/calm";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { stockHistoryOptions } from "../../lib/stock-history";
type Asset = { symbol:string; name:string; logo:string; bid:number|null; ask:number|null };
export function StockSpotlight({ stocks, onOpen }: { stocks:Asset[]; onOpen:(symbol:string)=>void }) {
  const [index,setIndex]=useState(0);
  const [paused,setPaused]=useState(false);
  const calm=useCalm();
  const client=useQueryClient();
  const selected=stocks.length?stocks[index%stocks.length]:undefined;
  const history=useQuery({...stockHistoryOptions(selected?.symbol??""),enabled:Boolean(selected),refetchInterval:60000});
  const prices=history.data?.candles.map(c=>c.close)??[];
  const nextSymbol=stocks.length>1?stocks[(index+1)%stocks.length].symbol:undefined;
  useEffect(()=>{if(!nextSymbol||calm||paused)return;const timer=window.setTimeout(()=>{if(!document.hidden)void client.prefetchQuery(stockHistoryOptions(nextSymbol));},1200);return()=>window.clearTimeout(timer);},[nextSymbol,client,calm,paused]);
  useEffect(()=>{
    if(calm||paused||stocks.length<2)return;
    const timer=window.setInterval(()=>{if(!document.hidden)setIndex(i=>(i+1)%stocks.length);},5000);
    return ()=>window.clearInterval(timer);
  },[calm,paused,stocks.length]);
  if(!selected)return null;
  const price=selected.bid!=null&&selected.ask!=null?(selected.bid+selected.ask)/2:null;
  return <div className="stock-spotlight" onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)} onFocusCapture={()=>setPaused(true)} onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))setPaused(false);}}>
    <button key={selected.symbol} type="button" onClick={()=>onOpen(selected.symbol)} className={`stock-spotlight-market ${calm?"":"stock-spotlight-enter"}`} aria-label={`Open ${selected.name} market`}>
      <img className="stock-spotlight-logo" src={selected.symbol === "AMD" ? "/stock-logos/amd-mark.svg" : selected.logo} alt=""/>
      <span className="stock-spotlight-identity"><span className="stock-spotlight-ticker">{selected.symbol}<span>USD</span></span><span className="stock-spotlight-price">{price==null?"—":price.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2})}</span></span>
      <span className="stock-spotlight-line">{prices.length>1?<Sparkline data={prices} width={180} height={48} strokeWidth={1.5} fill={false}/>:<span className="text-[10px] text-ink-3">{history.isError?"History unavailable":"Loading price history…"}</span>}</span>
    </button>
  </div>;
}
