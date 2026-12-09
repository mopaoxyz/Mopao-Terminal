import {poolPriceEvidence} from "./pool-analysis.js";
import {AI_CHAINS,dataServiceFetch,type AiChain} from "./data-service.js";
export async function mopaoCandleEvidence(input:{chain:AiChain;address:string;interval:'1m'|'5m'|'15m'|'1H'}){
 const chain=AI_CHAINS[input.chain];
 if(!(input.chain!=='sol'?/^0x[a-fA-F0-9]{40}$/:/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(input.address))throw Error('Valid token contract address required, not a pool address.');
 const r=await dataServiceFetch(`/api/trenches/candles?${new URLSearchParams({chain,address:input.address,bar:input.interval})}`,3102,20000);
 if(!r.ok)throw Error('Terminal candle history is temporarily unavailable. No entry levels were computed.');
 const data=await r.json() as {candles?:string[][]};
 const seconds=input.interval==='1H'?3600:parseInt(input.interval)*60;
 const now=Date.now();
 const candles=(data.candles||[]).filter(row=>Number(row[0])+seconds*1000<=now).map(row=>({time:new Date(Number(row[0])).toISOString(),open:Number(row[1]),high:Number(row[2]),low:Number(row[3]),close:Number(row[4]),volume:Number(row[6]||0)}));
 const evidence=poolPriceEvidence(candles,'USD');
 const ageSeconds=evidence.available?Math.floor((now-Date.parse(evidence.to))/1000):null;
 return{chain:input.chain,tokenAddress:input.address,interval:input.interval,source:'Mopao terminal candle feed',observedAt:new Date(now).toISOString(),closedCandlesOnly:true,ageSeconds,fresh:ageSeconds!==null&&ageSeconds>=0&&ageSeconds<=seconds*2+120,evidence,limitations:'Reference prices are observed candle levels, not guaranteed support/resistance. Token risk clear is not a safety guarantee. Snapshot volume does not establish volume growth. Slippage and executable price impact require an actual quote.'};
}
