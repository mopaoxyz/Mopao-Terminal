import { callContext, onCall } from "../cmc/http.js";
import * as cmc from "../cmc/endpoints.js";
import { pickSectors } from "./market.js";
import { pools, type RobinhoodPool } from "./gecko.js";
const usd=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:2}).format(n);
const pct=(n:number)=>`${n>=0?"+":""}${n.toFixed(2)}%`;
const clean=(s:string)=>s.replace(/[^a-z0-9 .&_-]/gi,"").slice(0,32);
interface Inputs {global:cmc.GlobalMetrics;fear:cmc.FearGreed|null;alt:cmc.AltcoinSeason|null;liquidations:cmc.Liquidations|null;coins:cmc.Coin[];sectors:cmc.Category[];pools:RobinhoodPool[]}
export function formatDataBrief(d:Inputs,now=Date.now()) {
 const g=d.global,observed=Date.parse(g.last_updated??"");
 if(!Number.isFinite(observed)||now-observed>30*60000||observed>now+60000||!Number.isFinite(g.total_market_cap)||!Number.isFinite(g.total_volume_24h))throw new Error("Fresh global market data is unavailable; previous brief retained.");
 const globalMove=g.total_market_cap_yesterday_percentage_change;
 const backdrop=`## Market backdrop
**${usd(g.total_market_cap)} global crypto market cap**
${globalMove!=null?pct(globalMove)+" over 24h; ":""}${usd(g.total_volume_24h)} in 24h volume. BTC dominance is ${g.btc_dominance.toFixed(2)}%.${d.fear?` Fear & Greed: ${d.fear.value} (${clean(d.fear.value_classification)}).`:""} Snapshot: ${g.last_updated}.`;
 const distinct=new Map<string,RobinhoodPool>();
 for(const p of [...d.pools].sort((a,b)=>(b.volume24hUsd??0)-(a.volume24hUsd??0))){const time=Date.parse(p.dataUpdatedAt??"");if(!Number.isFinite(time)||now-time>30*60000||p.priceChange24hPct==null||p.liquidityUsd==null||p.liquidityUsd<5000||!p.volume24hUsd)continue;const id=p.baseToken.address.toLowerCase();if(!distinct.has(id))distinct.set(id,p);}
 const chain=[...distinct.values()].slice(0,3);
 const liquid=d.coins.filter(c=>c.quote.percent_change_24h!=null&&(c.quote.volume_24h??0)>=5000000).sort((a,b)=>Math.abs(b.quote.percent_change_24h!)-Math.abs(a.quote.percent_change_24h!)).slice(0,3);
 const moves=chain.length?`## Movers that matter
**Robinhood activity across ${chain.length} liquid markets**
`+chain.map(p=>`${clean(p.baseToken.symbol??p.name)} ${pct(p.priceChange24hPct!)} over 24h, ${usd(p.volume24hUsd!)} volume and ${usd(p.liquidityUsd!)} liquidity.`).join(' '):`## Movers that matter
**Global movers in the tracked liquid universe**
`+(liquid.length?liquid.map(c=>`${clean(c.symbol)} ${pct(c.quote.percent_change_24h!)} over 24h, with ${usd(c.quote.volume_24h!)} volume.`).join(' '):'Fresh mover data is unavailable.');
 const sectors=pickSectors(d.sectors).filter(s=>s.avg_price_change!=null&&Number.isFinite(s.avg_price_change)).sort((a,b)=>b.avg_price_change!-a.avg_price_change!).slice(0,3);
 const sectorText=`## Sector rotation
**${sectors.length?clean(sectors[0].name)+" leads tracked sector performance":"Sector comparison unavailable"}**
`+(sectors.length?sectors.map(s=>`${clean(s.name)}: ${pct(s.avg_price_change!)} average price change.`).join(' '):'No fresh sector comparison is available.')+(d.alt?` Altcoin Season Index: ${d.alt.altcoin_index}/100.`:'');
 const l=d.liquidations;
 const risk=`## Leverage and risk
**${l?usd(l.total_liquidations_24h)+" liquidated over 24h":"Aggregate liquidation data unavailable"}**
`+(l?`Long liquidations: ${usd(l.long_liquidations_24h)}; shorts: ${usd(l.short_liquidations_24h)}. These are aggregate derivatives liquidations, not Robinhood pool metrics.`:'Pool liquidity does not establish derivatives risk or executable slippage.');
 const watch=`## Watch list
**Watch liquidity, breadth and execution**
`+(chain.length?chain.map(p=>`- ${clean(p.baseToken.symbol??p.name)}: ${usd(p.liquidityUsd!)} pool liquidity; compare a live quote before sizing an order.`).join('\n'):`- BTC dominance: ${g.btc_dominance.toFixed(2)}%; monitor changes in market concentration.
- Verify fresh token candles and a live quote before choosing trade levels.`);
 return {text:[backdrop,moves,sectorText,risk,watch].join('\n\n'),sourceUpdatedAt:g.last_updated!};
}
export async function generateDataBrief() {
 const runId=crypto.randomUUID();let calls=0,credits=0;
 const off=onCall(r=>{if(r.runId===runId){calls++;credits+=r.creditCount;}});
 try{return await callContext.run({runId},async()=>{
  const [global,fear,alt,liquidations,coins,sectors,chain]=await Promise.all([cmc.globalMetrics(),cmc.fearGreedLatest().catch(()=>null),cmc.altcoinSeason().catch(()=>null),cmc.liquidations().catch(()=>null),cmc.listings({limit:100}).catch(()=>[]),cmc.categories({limit:500}).catch(()=>[]),pools(1).then(p=>p.pools).catch(()=>[])]);
  return {...formatDataBrief({global,fear,alt,liquidations,coins,sectors,pools:chain}),calls,credits};
 });}finally{off();}
}
