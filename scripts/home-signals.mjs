import {EVM_CHAINS} from '../shared/chains.mjs';
import {pathToFileURL} from 'node:url';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const file=process.env.HOME_SIGNALS_CACHE_FILE?pathToFileURL(process.env.HOME_SIGNALS_CACHE_FILE):new URL('../.cache/home-signals.json',import.meta.url);
const interval=5*60000;
const batchDelay=30*60000,dailyCalls=8,dailyCost=.02;
let state=null,inflight=null;
async function load(){if(state)return state;try{state=JSON.parse(await readFile(file,'utf8'));}catch{state={stories:[],lastAttempt:0,day:'',used:0};}state.snapshots??={};state.cooldowns??={};state.pending??={};return state;}
async function save(){const dir=new URL('.',file);await mkdir(dir,{recursive:true});const temp=new URL(file.href);temp.pathname+='.tmp';await writeFile(temp,JSON.stringify(state));await rename(temp,file);}
const money=n=>'$'+new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1}).format(n);
export function signalCandidates(pools,snapshots={},now=Date.now()){
 return pools.filter(p=>p.riskStatus==='clear'&&p.marketCap>0&&p.liquidity>=25000&&p.volume>=100000&&p.observedAt<=now&&now-p.observedAt<3600000).flatMap(p=>{
  const id=p.chain+':'+p.base.address,prev=snapshots[id],a=p.activity?.m5,b=p.activity?.h1;
  let kind,headline,detail,severity=1,comparison;
  if(prev&&prev.at<p.observedAt&&now-prev.at>=10*60000&&now-prev.at<=24*3600000&&prev.liquidity>=50000&&p.liquidity/prev.liquidity<=.8){
   const change=Math.round((p.liquidity/prev.liquidity-1)*100);kind='liquidity-decline';headline=p.base.symbol+' liquidity drops '+Math.abs(change)+'%';detail='Liquidity '+money(prev.liquidity)+' → '+money(p.liquidity)+' since the prior scan. Current 24h volume '+money(p.volume)+'.';severity=3;comparison={previousLiquidity:prev.liquidity,previousAt:prev.at,liquidityChange:change};
  }else if(a?.volume>=10000&&b?.volume>0&&a.buys>0&&a.sells>0&&a.buys+a.sells>=50&&a.volume/(b.volume/12)>=3&&a.volume/p.liquidity>=.2){
   const rate=Number((a.volume/(b.volume/12)).toFixed(1));kind='flow-depth';headline=p.base.symbol+' activity outpaces pool depth';detail='5m volume '+money(a.volume)+' is '+rate+'× its hourly average pace, against '+money(p.liquidity)+' liquidity. Both buys and sells are present.';severity=2;comparison={fiveMinuteVolume:a.volume,hourVolume:b.volume,paceMultiple:rate};
  }else if(p.volume>=1000000&&p.volume/p.liquidity>=20){
   const ratio=Number((p.volume/p.liquidity).toFixed(1));kind='turnover-depth';headline=p.base.symbol+' turnover outweighs available liquidity';detail='24h volume '+money(p.volume)+' is '+ratio+'× current liquidity of '+money(p.liquidity)+'. This is a depth/turnover observation, not proof of new capital or manipulation.';severity=2;comparison={turnoverMultiple:ratio};
  }else return [];
  return [{id,chain:p.chain,network:EVM_CHAINS[p.chain]?.name||'Solana',address:p.base.address,symbol:p.base.symbol,name:p.base.name,logo:p.base.logo,kind,headline,detail,severity,liquidity:p.liquidity,volume24h:p.volume,marketCap:p.marketCap,observedAt:p.observedAt,comparison}];
 }).sort((a,b)=>b.severity-a.severity||b.volume24h-a.volume24h);
}
export async function homeSignals(){const s=await load();return {stories:(s.stories||[]).filter(x=>Date.now()-Date.parse(x.at)<48*3600000),lastScanAt:s.lastScanAt||null,intervalMinutes:5,scanning:!!inflight};}
export async function scanHomeSignals(pools,{fetcher=fetch,now=Date.now(),force=false,manual=false}={}){
 if(inflight)return inflight;
 inflight=(async()=>{
  const s=await load();if(!force&&now-(s.lastScanAt?Date.parse(s.lastScanAt):0)<interval)return {status:'cached'};
  const detected=signalCandidates(pools,s.snapshots,now).filter(p=>now-(s.cooldowns[p.id+':'+p.kind]||0)>=24*3600000);
  for(const p of pools)if(p.riskStatus==='clear'&&p.observedAt<=now&&now-p.observedAt<3600000&&p.liquidity>0){const id=p.chain+':'+p.base.address,old=s.snapshots[id];if(!old||p.observedAt-old.at>=30*60000)s.snapshots[id]={liquidity:p.liquidity,at:p.observedAt};}
  s.snapshots=Object.fromEntries(Object.entries(s.snapshots).filter(([,v])=>now-v.at<7*86400000).slice(-2000));
  const keys=new Set(detected.map(p=>p.id+':'+p.kind));
  for(const [key,entry] of Object.entries(s.pending)){
   const latest=pools.find(p=>p.chain+':'+p.base.address===entry.candidate.id);
   const sustainedDrop=entry.candidate.kind==='liquidity-decline'&&latest?.liquidity<=entry.candidate.liquidity*1.05;
   if(now-entry.firstSeen>3600000||!latest||latest.riskStatus!=='clear'||now-latest.observedAt>3600000||(!keys.has(key)&&!sustainedDrop)||now-(s.cooldowns[key]||0)<24*3600000)delete s.pending[key];
  }
  for(const p of detected){const key=p.id+':'+p.kind;s.pending[key]={candidate:p,firstSeen:s.pending[key]?.firstSeen??now};}
  const candidates=Object.values(s.pending).map(p=>p.candidate).sort((a,b)=>b.severity-a.severity||b.volume24h-a.volume24h);
  s.lastScanAt=new Date(now).toISOString();await save();
  if(!candidates.length)return {status:'no-signal'};
  if(!force&&(now-s.lastAttempt<batchDelay||!Object.values(s.pending).some(p=>now-p.firstSeen>=batchDelay)))return {status:'batching'};
  const day=new Date(now).toISOString().slice(0,10);if(s.day!==day){s.day=day;s.used=0;s.manualUsed=0;s.cost=0;}
  if(manual?s.manualUsed>=1:s.used>=dailyCalls)return {status:'daily-cap'};
  if((s.cost||0)+.001>dailyCost)return {status:'cost-cap'};
  const key=process.env.OPENROUTER_API_KEY;if(!key)return {status:'missing-key'};
  const batch=candidates.slice(0,3);
  const model=process.env.HOME_SIGNALS_MODEL||'google/gemini-2.5-flash-lite';
  if(manual)s.manualUsed=(s.manualUsed||0)+1;else s.used++;s.lastAttempt=now;s.cost=(s.cost||0)+.001;await save();
  try{
   const response=await fetcher('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key,'X-Title':'Mopao Terminal'},body:JSON.stringify({model,max_tokens:900,temperature:.2,response_format:{type:'json_object'},messages:[{role:'system',content:'Explain each supplied market observation in English under55words each. Return JSON {"signals":[{"id":"exact supplied id","body":"one concise paragraph"}]}. ONLY explain supplied evidence and one uncertainty. No invented causes/news/numbers, no buy/sell advice or guarantees. Turnover is not net inflow or proof of manipulation; liquidity changes do not prove a rug. No tools. Include at most3signals.'},{role:'user',content:JSON.stringify(batch.map(p=>({id:p.id,kind:p.kind,evidence:p.detail,comparison:p.comparison})))}]}),signal:AbortSignal.timeout(30000)});
   const result=await response.json();if(Number.isFinite(Number(result.usage?.cost))){s.lastCost=Number(result.usage.cost);s.cost=Math.max(0,(s.cost||0)-.001)+s.lastCost;}if(!response.ok)throw Error('AI provider HTTP '+response.status);
   const raw=result.choices?.[0]?.message?.content?.trim();if(!raw||result.choices[0].finish_reason==='length')throw Error('Incomplete AI response');
   const parsed=JSON.parse(raw);if(!Array.isArray(parsed.signals))throw Error('Invalid batch');
   const stories=[],seen=new Set();
   for(const entry of parsed.signals.slice(0,3)){
    const p=batch.find(p=>p.id===entry.id);if(!p||seen.has(p.id)||typeof entry.body!=='string'||!entry.body.trim()||entry.body.length>1000)continue;
    seen.add(p.id);const fingerprint=createHash('sha256').update(p.id+':'+p.kind+':'+now).digest('hex');
    stories.push({id:'mopao-ai:'+fingerprint,type:'finding',category:'market',kicker:'Mopao Signal · '+p.network,headline:p.headline,deck:p.detail,body:entry.body,accent:p.kind==='liquidity-decline'?'down':'gold',subject:{type:'market_token',chain:p.chain,tokenAddress:p.address,symbol:p.symbol,imageUrl:p.logo},question:'Explain this observation: '+p.headline,at:new Date(now).toISOString(),severity:p.severity,evidence:p.comparison});
    s.cooldowns[p.id+':'+p.kind]=now;delete s.pending[p.id+':'+p.kind];
   }
   if(!stories.length)throw Error('No valid observations');
   s.stories=[...stories,...(s.stories||[])].slice(0,8);s.lastSuccess=new Date(now).toISOString();s.lastError=null;await save();return {status:'generated',stories:stories.length,model};
  }catch(error){s.lastError=String(error.message).slice(0,160);await save();return {status:'failed'};}
 })().finally(()=>{inflight=null;});return inflight;
}
export function startHomeSignals(getPools){
 if(process.env.MOPAO_HOME_SIGNALS!=='true')return;
 const run=()=>Promise.resolve(getPools()).then(p=>scanHomeSignals(p)).then(r=>console.log('Home signals:',r.status)).catch(()=>console.error('Home signal scan unavailable'));
 const first=setTimeout(run,8000);first.unref();const timer=setInterval(run,interval);timer.unref();
}
