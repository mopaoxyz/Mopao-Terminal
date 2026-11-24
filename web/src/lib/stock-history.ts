export interface StockHistory { candles:Array<{time:number;open:number;high:number;low:number;close:number;volume:number}> }
let active=0;
const waiting:Array<()=>void>=[];
/** Bound requests across table rows, spotlight and chart. */
async function limited<T>(run:()=>Promise<T>) {
  if(active>=3)await new Promise<void>(resolve=>waiting.push(resolve)); else active++;
  try{return await run();}finally{const next=waiting.shift();if(next)next();else active--;}
}
export function stockHistoryOptions(symbol:string,interval="15m") {
  return {queryKey:["stock-history",symbol,interval],queryFn:({signal}:{signal:AbortSignal})=>limited(async():Promise<StockHistory>=>{
    signal.throwIfAborted();
    const response=await fetch(`/api/stock-preview/history/${encodeURIComponent(symbol)}?interval=${interval}`,{signal});
    const data=await response.json();if(!response.ok)throw new Error(data.message||"History unavailable");return data;
  }),staleTime:60000,gcTime:15*60000,retry:1};
}
