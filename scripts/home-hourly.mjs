// Bitquery network names (verified 2026-11-12: Base, Ethereum and Robinhood are supported).
const BITQUERY_NETWORKS=[['56','Binance Smart Chain'],['501','Solana'],['8453','Base'],['1','Ethereum'],['4663','Robinhood']];
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const hour=3600000;
const file=new URL('../.cache/home-hourly.json',import.meta.url);
let cached=null,pending=null,retryAt=0;
export function normalizeHourly(rows,end){
 const start=end-24*hour, priorStart=start-24*hour;
 const result=[];
 for(const [chain,name] of BITQUERY_NETWORKS){
  const records=rows.filter(r=>r.Pair?.Market?.Network===name).map(r=>({time:Date.parse(r.Block?.Bucket),volume:Number(r.volume),trades:Number(r.trades)}));
  if(records.some(r=>!Number.isFinite(r.time)||!Number.isFinite(r.volume)||r.volume<0||!Number.isFinite(r.trades)))throw Error('Invalid hourly response');
  if(new Set(records.map(r=>r.time)).size!==records.length)throw Error('Duplicate hourly buckets');
  const points=new Map(records.filter(r=>r.time>=priorStart&&r.time<end).map(r=>[r.time,r]));
  const dates=Array.from({length:24},(_,i)=>start+i*hour);
  const previousDates=dates.map(t=>t-24*hour);
  const complete=dates.every(t=>points.has(t));
  const previous=previousDates.every(t=>points.has(t))?previousDates.reduce((s,t)=>s+points.get(t).volume,0):null;
  const history=complete?dates.map(t=>points.get(t)):[];
  result.push({chain,history,volume:complete?history.reduce((s,p)=>s+p.volume,0):null,previousVolume:previous,trades:complete?history.reduce((s,p)=>s+p.trades,0):null});
 }
 return {networks:result,start,end,asOf:Date.now(),source:'Bitquery',stale:false};
}
export async function hourlyMarketData(){
 const now=Date.now(),end=Math.floor(now/hour)*hour;
 if(!process.env.BITQUERY_ACCESS_TOKEN)return null;
 if(!cached){try{cached=JSON.parse(await readFile(file,'utf8'));}catch{}}
 if(cached?.end===end)return cached;
 if(now<retryAt)return cached&&now-cached.asOf<6*hour?{...cached,stale:true}:null;
 if(pending)return pending;
 pending=(async()=>{
  try{
   const start=new Date(end-48*hour).toISOString(),until=new Date(end).toISOString();
   const query=`query MopaoHourlyVolume { Trading { Trades(limit:{count:300},orderBy:{ascendingByField:"Block_Bucket"},where:{Block:{Time:{since:"${start}",till:"${until}"}},Pair:{Market:{Network:{in:${JSON.stringify(BITQUERY_NETWORKS.map(([,name])=>name))}}}}}) { Block { Bucket:Time(interval:{in:hours,count:1}) } Pair { Market { Network } } volume:sum(of:AmountsInUsd_Quote) trades:count } } }`;
   const response=await fetch('https://streaming.bitquery.io/graphql',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.BITQUERY_ACCESS_TOKEN},body:JSON.stringify({query}),signal:AbortSignal.timeout(45000)});
   const data=await response.json();
   if(!response.ok||data.errors?.length||!Array.isArray(data.data?.Trading?.Trades))throw Error('Hourly provider unavailable: '+JSON.stringify(data.errors||response.status).slice(0,900));
   const result=normalizeHourly(data.data.Trading.Trades,end);
   // A network with a gap only loses its own 24H view (frontend checks coverage per selected network).
   if(result.networks.every(n=>n.history.length!==24))throw Error('Incomplete hourly coverage');
   cached=result;
   await mkdir(new URL('../.cache/',import.meta.url),{recursive:true});await writeFile(file,JSON.stringify(result));
   return result;
  }catch(error){console.error(error.message);retryAt=Date.now()+hour;return cached&&now-cached.asOf<6*hour?{...cached,stale:true}:null;}
 })().finally(()=>{pending=null;});
 return pending;
}
