export interface MarketMover { key:string; symbol:string; change:number; updatedAt:string; href:string; liquidity?:number|null; volume?:number|null }
export function selectMarketMover(rows:MarketMover[],direction:"top_gainer"|"top_loser",threshold:number,now:number){
 const dedup=new Map<string,MarketMover>();
 for(const r of rows){const age=now-Date.parse(r.updatedAt);if(!Number.isFinite(age)||age< -60000||age>30*60000||!Number.isFinite(r.change)||r.volume==null||r.volume<=0||(r.liquidity!==undefined&&(r.liquidity==null||r.liquidity<5000)))continue;
 const old=dedup.get(r.key);if(!old||(r.volume??0)>(old.volume??0))dedup.set(r.key,r);
 }
 return [...dedup.values()].filter(r=>direction==="top_gainer"?r.change>=threshold:r.change<=-threshold).sort((a,b)=>direction==="top_gainer"?b.change-a.change:a.change-b.change)[0];
}
export const MOVER_COOLDOWN=6*60*60*1000;
