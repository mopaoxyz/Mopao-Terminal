export type Candle = {time:number;open:number;high:number;low:number;close:number;volume:number};
export function normalizeCandles(rows:string[][], multiplier=1):Candle[]{
 const unique=new Map<number,Candle>();
 for(const row of rows){const time=Math.floor(Number(row[0])/1000);const [open,high,low,close]=row.slice(1,5).map(v=>Number(v)*multiplier);const volume=Number(row[6]||0);if(!Number.isFinite(time)||time<=0||![open,high,low,close].every(v=>Number.isFinite(v)&&v>0)||high<Math.max(open,close)||low>Math.min(open,close)||low>high)continue;unique.set(time,{time,open,high,low,close,volume:Number.isFinite(volume)?volume:0});}
 return [...unique.values()].sort((a,b)=>a.time-b.time);
}
export function secondTimeline(candles:Candle[]):number[]{
 if(!candles.length)return [];const last=candles.at(-1)!.time;const first=Math.max(candles[0].time,last-1799);return Array.from({length:last-first+1},(_,i)=>first+i);
}
export function aggregateCandles(candles:Candle[],seconds:number):Candle[]{
 const result:Candle[]=[];
 for(const c of candles){const time=Math.floor(c.time/seconds)*seconds;const last=result.at(-1);if(last?.time===time){last.high=Math.max(last.high,c.high);last.low=Math.min(last.low,c.low);last.close=c.close;last.volume+=c.volume;}else result.push({...c,time});}
 return result;
}
