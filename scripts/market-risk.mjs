import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {okxPortfolioRequest} from './portfolio-provider.mjs';
import {liquidityReport} from './liquidity-report.mjs';
import {isEvm,EVM_CHAINS,EVM_NATIVE} from '../shared/chains.mjs';
import stockRegistry from '../shared/stock-registry.json' with {type:'json'};
const observations=new Map(),inflight=new Map(),queued=new Set(),queue=[];
const file='.cache/market-token-risk.json';let restored,working=false;
let riskRequestQueue=Promise.resolve(),lastRiskRequest=0;
async function fetchRiskData(fetcher,url){
 const task=riskRequestQueue.catch(()=>{}).then(async()=>{
  for(let attempt=0;attempt<2;attempt++){
   const delay=Math.max(0,2500-(Date.now()-lastRiskRequest));
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   lastRiskRequest=Date.now();
   const response=await fetcher(url,{signal:AbortSignal.timeout(12000)});
   const body=await response.json();
   if(Number(body.code)===4029||response.status===429){if(attempt===0){await new Promise(resolve=>setTimeout(resolve,5000));continue;}throw Error('Risk provider rate limited');}
   if(!response.ok||Number(body.code)!==1)throw Error('Risk data unavailable');
   return body;
  }
 });
 riskRequestQueue=task.then(()=>{},()=>{});return task;
}
const number=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const yes=v=>v===true||v===1||v==='1';
const no=v=>v===false||v===0||v==='0';
export function isConfirmedHoneypot(data){return yes(data?.is_honeypot)||yes(data?.cannot_sell_all)||(number(data?.sell_tax)!=null&&number(data.sell_tax)>=.99);}
export function assessMarketRisk(chain,data,advanced){
 const tags=Array.isArray(advanced?.tokenTags)?advanced.tokenTags:[];
 if(tags.includes('honeypot'))return {status:'blocked',reason:'provider_honeypot'};
 if(Number(advanced?.riskControlLevel)>=4)return {status:'blocked',reason:'provider_high_risk'};
 if(advanced?.stockProfile||tags.some(tag=>['rwaXstock','rwaOndo'].includes(tag)))return {status:'blocked',reason:'stock_instrument'};
 if(!data)return {status:'unknown',reason:'risk_data_unavailable'};
 if(isEvm(chain)){
  if(isConfirmedHoneypot(data))return {status:'blocked',reason:'sell_restricted'};
  if(no(data.is_honeypot)&&no(data.cannot_sell_all)&&number(data.sell_tax)!=null&&number(data.sell_tax)<.99)return {status:'clear',reason:'sell_checks_reported'};
  return {status:'unknown',reason:'sell_checks_incomplete'};
 }
 if(chain==='501'){
  if(yes(data.non_transferable)||String(data.default_account_state)==='2')return {status:'blocked',reason:'transfer_disabled'};
  if(Array.isArray(data.transfer_hook)&&data.transfer_hook.length)return {status:'blocked',reason:'transfer_hook_requires_review'};
  if(yes(data.freezable?.status)&&!yes(data.trusted_token))return {status:'blocked',reason:'untrusted_freeze_authority'};
  const fee=data.transfer_fee;
  if(fee&&Object.keys(fee).length)return {status:'unknown',reason:'transfer_fee_requires_review'};
  if(no(data.non_transferable)&&String(data.default_account_state)==='1'&&Array.isArray(data.transfer_hook)&&!data.transfer_hook.length&&no(data.transfer_hook_upgradable?.status)&&(no(data.freezable?.status)||yes(data.trusted_token)))return {status:'clear',reason:'transfer_checks_reported'};
  return {status:'unknown',reason:'transfer_checks_incomplete'};
 }
 return {status:'unknown',reason:'unsupported_chain'};
}
function normalized(chain,address){if(isEvm(chain))return address.toLowerCase()===EVM_NATIVE?EVM_CHAINS[chain].wrapped:address.toLowerCase();return address==='11111111111111111111111111111111'?'So11111111111111111111111111111111111111112':address;}
const key=(chain,address)=>chain+':'+normalized(chain,address);
const STOCK_TOKENS=new Set(stockRegistry.flatMap(stock=>stock.tokens.map(token=>key(token.chain,token.address))));
async function restore(){if(!restored)restored=(async()=>{try{for(const[k,v]of JSON.parse(await readFile(file,'utf8')))observations.set(k,v);}catch{/* no cache yet */}})();return restored;}
let saving=Promise.resolve();
async function persist(){saving=saving.catch(()=>{}).then(async()=>{await mkdir('.cache',{recursive:true});await writeFile(file+'.tmp',JSON.stringify([...observations]),'utf8');await rename(file+'.tmp',file);});return saving.catch(()=>{});}
export async function checkMarketRisk(chain,address,{fetcher=fetch,advancedRequest=okxPortfolioRequest}={}){
 await restore();address=normalized(chain,address);const id=key(chain,address),old=observations.get(id);
 if(old?.policy===2&&Date.now()-old.time<(old.status==='unknown'?60000:300000))return old;
 if(inflight.has(id))return inflight.get(id);
 const task=(async()=>{
  let data,advanced;
  const results=await Promise.allSettled([
   (async()=>{if(isEvm(chain)&&!EVM_CHAINS[chain].goplus)throw Error('GoPlus has no data for this network');const path=isEvm(chain)?'token_security/'+EVM_CHAINS[chain].goplus:'solana/token_security';const body=await fetchRiskData(fetcher,'https://api.gopluslabs.io/api/v1/'+path+'?contract_addresses='+address);return body.result?.[address];})(),
   advancedRequest('/api/v6/dex/market/token/advanced-info',{chainIndex:chain,tokenContractAddress:address}),
  ]);
  if(results[0].status==='fulfilled')data=results[0].value;
  if(results[1].status==='fulfilled'){const r=results[1].value;advanced=Array.isArray(r)?r[0]:r;}
  const result=assessMarketRisk(chain,data,advanced);
  // A provider outage never overwrites an existing verified decision.
  if(old?.policy===2&&((result.status==='unknown'&&!data)||(old.status==='blocked'&&result.status==='clear'&&(!data||!advanced))))return old;
  const observation={...result,blocked:result.status==='blocked',liquidity:liquidityReport(data),policy:2,time:Date.now()};observations.set(id,observation);await persist();return observation;
 })().finally(()=>inflight.delete(id));
 inflight.set(id,task);return task;
}
export function scheduleMarketRiskChecks(pools){
 for(const p of pools){const id=key(p.chain,p.base.address),old=observations.get(id);if(!queued.has(id)&&!(old?.policy===2&&Date.now()-old.time<(old.status==='unknown'?60000:300000))){queue.push({chain:p.chain,address:p.base.address});queued.add(id);}}
 if(working)return;working=true;
 void(async()=>{while(queue.length){const p=queue.shift(),id=key(p.chain,p.address);try{await checkMarketRisk(p.chain,p.address);}catch{/* pending remains hidden */}finally{queued.delete(id);}await new Promise(resolve=>setTimeout(resolve,650));}})().finally(()=>{working=false;});
}
export async function screenMarketRisks(pools,{strict=false,schedule=false}={}){
 await restore();if(strict||schedule)scheduleMarketRiskChecks(pools);
 const rows=pools.map(p=>{const risk=observations.get(key(p.chain,p.base.address));const status=risk?.policy===2?risk.status:risk?.blocked?'blocked':'unknown';return {...p,base:{...p.base,isHoneypot:status==='blocked'},riskStatus:status,riskCheckedAt:risk?.time??null};});
 return strict?rows.filter(p=>p.riskStatus==='clear'):rows;
}
export async function assertMarketTradable(chain,address){
 // Issuer stock tokens carry freeze and transfer controls by design, which the screening below reads as a scam
 // signal. Only the exact contracts in the registry skip it; they stay out of the crypto Spot lists.
 if(STOCK_TOKENS.has(key(chain,address)))return;
 await restore();
 const risk=observations.get(key(chain,address));
 if(risk?.status==='blocked'||risk?.blocked)throw Error('Token failed automated sell/transfer risk checks');
 // Missing screening is not a trading prerequisite. Refresh in the background;
 // keep existing confirmed blocks enforced even during provider outages.
 void checkMarketRisk(chain,address).catch(()=>{});
}
export async function reportedLiquidity(chain,address){const risk=await checkMarketRisk(chain,address);return {...(risk.liquidity||{burnedPercent:null,lockedPercent:null,scope:'reported_lp_holders'}),asOf:risk.time};}
