import {okxPortfolioRequest} from './portfolio-provider.mjs';
import {screenMarketRisks,scheduleMarketRiskChecks} from './market-risk.mjs';
export {isConfirmedHoneypot,screenMarketRisks} from './market-risk.mjs';
import {isEvm,addressKey,validAddress,dexscreenerNetwork} from '../shared/chains.mjs';
const jobs=new Map(),lastRun=new Map(),sourceStatus=new Map();
export const okxDiscoveryStatus=()=>Object.fromEntries(sourceStatus);
const key=(chain,address)=>chain+':'+addressKey(chain,address);
const num=v=>v==null||v===''||typeof v==='boolean'||!Number.isFinite(Number(v))?null:Number(v);
const valid=validAddress;
export function normalizeDexMarkets(pairs,chain,rankings=[]){
 const network=dexscreenerNetwork(chain),ranks=new Map(rankings.map(t=>[key(chain,t.tokenContractAddress),t]));
 return (Array.isArray(pairs)?pairs:[]).flatMap(p=>{
  const a=p.baseToken?.address,q=p.quoteToken?.address;
  if(p.chainId!==network||!valid(chain,a)||!valid(chain,q)||!(valid(chain,p.pairAddress)||(isEvm(chain)&&/^0x[0-9a-f]{64}$/i.test(p.pairAddress))))return [];
  const rank=ranks.get(key(chain,a)),cap=num(p.marketCap)??num(rank?.marketCap);
  if(!(cap>0))return []; // Neither missing cap nor FDV can qualify an asset.
  const stamp=num(p.pairCreatedAt);
  return [{id:key(chain,p.pairAddress),chain,address:p.pairAddress,name:p.baseToken.name||p.baseToken.symbol,marketSource:'okx-dexscreener',
   base:{address:a,name:p.baseToken.name||null,symbol:p.baseToken.symbol||null,logo:p.info?.imageUrl||rank?.tokenLogoUrl||null,coinId:null},
   quote:{address:q,name:p.quoteToken.name||null,symbol:p.quoteToken.symbol||null,logo:null,coinId:null},dex:p.dexId||'',price:num(p.priceUsd),change24h:num(p.priceChange?.h24),change6h:num(p.priceChange?.h6),marketCap:cap,fdv:num(p.fdv),volume:num(p.volume?.h24),liquidity:num(p.liquidity?.usd),createdAt:stamp&&Number.isFinite(new Date(stamp).getTime())?new Date(stamp).toISOString():null,listed:false,activity:Object.fromEntries(['m5','h1'].map(period=>[period,{volume:num(p.volume?.[period]),buys:num(p.txns?.[period]?.buys),sells:num(p.txns?.[period]?.sells),change:num(p.priceChange?.[period])}]))}];
 });
}
let okxQueue=Promise.resolve();
function ranking(chain,sortBy,timeFrame){
 const job=okxQueue.then(async()=>{const result=await okxPortfolioRequest('/api/v6/dex/market/token/toplist',{chains:chain,sortBy,timeFrame});await new Promise(resolve=>setTimeout(resolve,600));return result;});
 okxQueue=job.catch(()=>{});return job;
}
export function discoverOkxMarkets(chain,onPools,{fetcher=fetch}={}){
 if(jobs.has(chain))return jobs.get(chain);
 if(Date.now()-(lastRun.get(chain)||0)<60000)return Promise.resolve();
 const job=(async()=>{
  const candidates=new Map();
  const state={running:true,candidates:0,pools:0,successfulRankings:0,finishedAt:null};sourceStatus.set(chain,state);
  // Combine short-term trending, volume and market-cap lists. Each upstream
  // response has its own limit; the retained catalog has no total asset limit.
  for(const [sort,time] of [['2','1'],['5','2'],['5','4'],['6','4']]){
   try{const rows=await ranking(chain,sort,time);state.successfulRankings++;for(const t of rows)if(String(t.chainIndex)===chain&&valid(chain,t.tokenContractAddress)&&num(t.marketCap)>0)candidates.set(key(chain,t.tokenContractAddress),t);}catch{/* independent source fallback */}
  }
  state.candidates=candidates.size;
  const ranked=[...candidates.values()],network=dexscreenerNetwork(chain);
  for(let offset=0;offset<ranked.length;offset+=30){
   const batch=ranked.slice(offset,offset+30),addresses=batch.map(t=>t.tokenContractAddress);
   try{
    const response=await fetcher(`https://api.dexscreener.com/tokens/v1/${network}/${addresses.join(',')}`,{signal:AbortSignal.timeout(15000)});
    if(!response.ok)continue;const pairs=await response.json();
    let pools=normalizeDexMarkets(pairs,chain,batch);
    // Public EVM risk service: explicitly detected sell traps are excluded.
    // Missing risk data is never translated into a "safe" verdict.
    pools=await screenMarketRisks(pools);onPools(pools,Date.now());scheduleMarketRiskChecks(pools);state.pools+=pools.length;
   }catch{/* keep earlier admitted markets */}
   await new Promise(resolve=>setTimeout(resolve,250));
  }

  lastRun.set(chain,Date.now());state.running=false;state.finishedAt=Date.now();
 })().finally(()=>jobs.delete(chain));
 jobs.set(chain,job);return job;
}
