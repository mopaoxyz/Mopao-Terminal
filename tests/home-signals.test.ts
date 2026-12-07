import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
// @ts-ignore server module
import {signalCandidates} from '../scripts/home-signals.mjs';
const now=Date.now();const base={riskStatus:'clear',chain:'56',base:{address:'0x1',symbol:'TEST',name:'Test',logo:'https://example.com/logo.png'},marketCap:1000000,liquidity:100000,volume:300000,change24h:70,observedAt:now};
test('A trending price move alone does not call for AI',()=>{assert.equal(signalCandidates([base],{},now).length,0);});
test('Liquidity decline requires an earlier real snapshot',()=>{const p={...base,liquidity:70000};assert.equal(signalCandidates([p],{},now).length,0);const result=signalCandidates([p],{'56:0x1':{liquidity:100000,at:now-3600000}},now);assert.equal(result[0].kind,'liquidity-decline');assert.equal(result[0].comparison.liquidityChange,-30);});
test('Flow/depth signal requires both trading sides and a measured rate baseline',()=>{const p={...base,activity:{m5:{volume:30000,buys:40,sells:20},h1:{volume:60000}}};assert.equal(signalCandidates([p],{},now)[0].kind,'flow-depth');assert.equal(signalCandidates([{...p,activity:{...p.activity,m5:{volume:30000,buys:60,sells:0}}}],{},now).length,0);});
test('Shared cache, cooldown and failed-call cap prevent repeated AI expense',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mopao-signals-'));process.env.HOME_SIGNALS_CACHE_FILE=join(dir,'signals.json');const previous=process.env.OPENROUTER_API_KEY;process.env.OPENROUTER_API_KEY='test-only';
 try{
 // Unique module instance isolates this test from pure detector imports.
 // @ts-ignore module query
 const {scanHomeSignals,homeSignals}=await import('../scripts/home-signals.mjs?budget-test');
 let calls=0;const success=async()=>{calls++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({signals:['0x1','0x2','0x3'].map(address=>({id:'56:'+address,body:'High turnover does not establish net inflows.'}))})}}]}));};
 const p={...base,volume:3000000};assert.equal((await scanHomeSignals([base],{now,fetcher:success})).status,'no-signal');assert.equal(calls,0);
 const batch=[p,{...p,base:{...p.base,address:'0x2'}},{...p,base:{...p.base,address:'0x3'}}];
 assert.equal((await scanHomeSignals(batch,{now:now+5*60000,fetcher:success})).status,'batching');assert.equal(calls,0);
 assert.equal((await scanHomeSignals(batch,{now:now+35*60000,fetcher:success})).status,'generated');assert.equal((await homeSignals()).stories.length,3);assert.equal((await homeSignals()).stories[0].subject.type,'market_token');
 assert.equal((await scanHomeSignals([p],{now:now+1,fetcher:success})).status,'cached');assert.equal((await scanHomeSignals([p],{now,force:true,fetcher:success})).status,'no-signal');assert.equal(calls,1);
 const failure=async()=>{calls++;return new Response('{}',{status:503});};
 for(const address of ['0x4','0x5','0x6','0x7','0x8','0x9','0x10'])await scanHomeSignals([{...p,base:{...p.base,address}}],{now,force:true,fetcher:failure});
 assert.equal((await scanHomeSignals([{...p,base:{...p.base,address:'0x11'}}],{now,force:true,fetcher:success})).status,'daily-cap');assert.equal(calls,8);assert.equal((await homeSignals()).stories.length,3);
 }finally{if(previous===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=previous;delete process.env.HOME_SIGNALS_CACHE_FILE;await rm(dir,{recursive:true,force:true});}
});
