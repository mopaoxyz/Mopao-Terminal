export type DailyVolume = {time:number;volume:number};
export function volumePeriod(networks:{chain:string;history:DailyVolume[];volume?:number|null;previousVolume?:number|null;hourlyHistory?:DailyVolume[]}[], days:1|7|30, now=Date.now()) {
  if(days===1){
    const result=networks.map(n=>({chain:n.chain,volume:typeof n.volume==='number'&&Number.isFinite(n.volume)?n.volume:null,previous:typeof n.previousVolume==='number'&&Number.isFinite(n.previousVolume)?n.previousVolume:null}));
    const volume=result.length&&result.every(n=>n.volume!==null)?result.reduce((s,n)=>s+n.volume!,0):null;
    const previous=result.length&&result.every(n=>n.previous!==null)?result.reduce((s,n)=>s+n.previous!,0):null;
    const hourly=networks.map(n=>n.hourlyHistory||[]);
    const times=hourly[0]?.map(p=>p.time)||[];
    const history=times.length===24&&hourly.every(rows=>rows.length===24&&times.every(t=>rows.some(p=>p.time===t)))?times.map(time=>({time,volume:hourly.reduce((sum,rows)=>sum+rows.find(p=>p.time===time)!.volume,0)})):[];
    return {networks:result.map(n=>({...n,change:n.volume!==null&&n.previous!==null&&n.previous>0?(n.volume/n.previous-1)*100:null})),volume,change:volume!==null&&previous!==null&&previous>0?(volume/previous-1)*100:null,history,start:history[0]?.time??now-86400000,end:history.at(-1)?.time??now};
  }
  const day=86400000, today=Math.floor(now/day)*day;
  const sources=networks.map(n=>({chain:n.chain,points:new Map(n.history.filter(p=>Number.isFinite(p.time)&&Number.isFinite(p.volume)&&p.volume>=0&&p.time<today).map(p=>[Math.floor(p.time/day)*day,p.volume]))}));
  const latest=sources.map(n=>Math.max(...n.points.keys()));
  const end=latest.length&&latest.every(Number.isFinite)?Math.min(...latest):null;
  const dates=end===null?[]:Array.from({length:days},(_,i)=>end-(days-1-i)*day);
  const totals=(points:Map<number,number>,times:number[])=>times.length===days&&times.every(t=>points.has(t))?times.reduce((s,t)=>s+points.get(t)!,0):null;
  const result=sources.map(n=>{
    const volume=totals(n.points,dates), previous=totals(n.points,dates.map(t=>t-days*day));
    return {chain:n.chain,volume,previous,change:volume!==null&&previous!==null&&previous>0?(volume/previous-1)*100:null};
  });
  const complete=result.length>0&&result.every(n=>n.volume!==null);
  const volume=complete?result.reduce((s,n)=>s+n.volume!,0):null;
  const previous=complete&&result.every(n=>n.previous!==null)?result.reduce((s,n)=>s+n.previous!,0):null;
  return {networks:result,volume,change:volume!==null&&previous!==null&&previous>0?(volume/previous-1)*100:null,
    history:complete?dates.map(time=>({time,volume:sources.reduce((s,n)=>s+n.points.get(time)!,0)})):[],start:dates[0]??null,end};
}

export function hasHourlyCoverage(
  networks:{chain:string;volume:number|null;history:DailyVolume[]}[]|undefined,
  dailyNetworks:{chain:string;volume:number|null}[],
) {
  return dailyNetworks.length>0 && dailyNetworks.every(({chain,volume})=>{
    const hourly=networks?.find(n=>n.chain===chain);
    if (!hourly || hourly.volume===null || volume===null) return false;
    // The hourly and rolling windows differ slightly. Reject large provider discrepancies.
    return Number.isFinite(hourly.volume) && hourly.volume>=volume/4 && hourly.volume<=volume*4
      && hourly.history.length===24 && new Set(hourly.history.map(p=>p.time)).size===24;
  });
}
