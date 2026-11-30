// The wallet's own trades of one token (Mopao ledger) and the average-cost entry they add up to.
export type MyTrade={tx:string;side:'buy'|'sell';amount:number;usd:number|null;time:number};

/**
 * Average cost per token still held. Null when nothing is held, or when any buy that makes up the holding has
 * no known USD value: an entry price is never guessed.
 */
export function averageEntry(trades:MyTrade[]):number|null{
 let held=0,cost=0,known=true;
 for(const trade of [...trades].sort((a,b)=>a.time-b.time)){
  if(trade.side==='buy'){held+=trade.amount;if(trade.usd==null)known=false;else cost+=trade.usd;continue;}
  const sold=Math.min(held,trade.amount);
  if(held>0)cost-=cost*(sold/held);
  held-=sold;
  // Fully closed (allowing for rounding): the next buy starts a fresh position.
  if(held<=trade.amount*1e-6||held<=1e-12){held=0;cost=0;known=true;}
 }
 return known&&held>0&&cost>0?cost/held:null;
}

/** Index of the candle a trade falls in: the last bar that opened at or before it. -1 when older than the chart. */
export function candleIndex(times:number[],seconds:number){
 let low=0,high=times.length-1,found=-1;
 while(low<=high){const mid=(low+high)>>1;if(times[mid]<=seconds){found=mid;low=mid+1;}else high=mid-1;}
 return found;
}
