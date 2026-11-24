import { useEffect,useRef,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { stockHistoryOptions } from "../../lib/stock-history";
import { Sparkline } from "../ui/Sparkline";
export function StockTrend({symbol}:{symbol:string}) {
  const ref=useRef<HTMLDivElement>(null);const [visible,setVisible]=useState(false);
  useEffect(()=>{const element=ref.current;if(!element)return;const observer=new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting),{rootMargin:"80px"});observer.observe(element);return()=>observer.disconnect();},[]);
  const history=useQuery({...stockHistoryOptions(symbol),enabled:visible,refetchInterval:visible?60000:false});
  const prices=history.data?.candles.map(c=>c.close)??[];
  return <div ref={ref} className="ml-auto flex h-7 w-[95px] items-center justify-end">{prices.length>1?<Sparkline data={prices} width={95} height={28}/>:<span className="text-[10px] text-ink-3">{history.isError?"Unavailable":"—"}</span>}</div>;
}
