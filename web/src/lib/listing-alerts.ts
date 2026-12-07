import {addressKey} from './chains';
import type { MarketPool } from "./market-explorer";
export function collectListingAlerts(pools:MarketPool[],seen:Set<string>,started:number,enabled:boolean,now=Date.now()){
 const result:MarketPool[]=[];
 for(const p of [...pools].sort((a,b)=>(a.discoveredAt||0)-(b.discoveredAt||0))){
 const id=p.chain+":"+addressKey(p.chain,p.base.address);
 if(seen.has(id))continue;
 // Incomplete data must be retried on a later refresh, not silently consumed.
 if(!Number.isFinite(p.discoveredAt)||!p.discoveredAt||p.discoveredAt>now)continue;
 if(p.discoveredAt<=started||!enabled||p.riskStatus==="blocked"){seen.add(id);continue;}
 if(!Number.isFinite(p.marketCap)||!(p.marketCap!>0))continue;
 seen.add(id);result.push(p);
 }
 return result;
}
