import {test} from "node:test";
import assert from "node:assert/strict";
import {selectMarketMover,type MarketMover} from "../web/src/lib/market-movers.ts";
import {evaluate,readAlerts,writeAlerts} from "../web/src/lib/alerts.ts";
const now=Date.now();
const row=(key:string,change:number,extra:Partial<MarketMover>={}):MarketMover=>({key,symbol:key,change,volume:100000,updatedAt:new Date(now).toISOString(),href:"/robinhood/pool/"+key,liquidity:10000,...extra});
test("movers rank actual changes, deduplicate tokens and reject stale/illiquid data",()=>{
 const rows=[row("PINNED",1),row("UP",20),row("UP",200,{volume:1}),row("DOWN",-30),row("STALE",500,{updatedAt:new Date(now-31*60000).toISOString()}),row("TINY",900,{liquidity:1}),row("MISSING",999,{volume:null})];
 assert.equal(selectMarketMover(rows,"top_gainer",10,now)?.key,"UP");
 assert.equal(selectMarketMover(rows,"top_loser",10,now)?.key,"DOWN");
 assert.equal(selectMarketMover(rows,"top_gainer",50,now),undefined);
});
test("automatic movers honor hourly and per-asset six-hour cooldown across refresh",()=>{
 const storage=new Map<string,string>();Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v)}});
 const realNow=Date.now;let time=now;Date.now=()=>time;
 try{
 writeAlerts([{id:"rule",kind:"top_gainer",scope:"robinhood",op:"above",value:10,createdAt:new Date(now).toISOString()}]);
 const evaluateRows=(rows:MarketMover[])=>evaluate({prices:new Map(),robinhoodMovers:rows.map(r=>({...r,updatedAt:new Date(time).toISOString()}))});
 assert.equal(evaluateRows([row("A",20)]).length,1);assert.equal(evaluateRows([row("B",30)]).length,0);
 time+=3600001;assert.equal(evaluateRows([row("A",20)]).length,0);assert.equal(evaluateRows([row("B",30)]).length,1);
 assert.equal(readAlerts()[0].lastNotifiedAt,time);
 time+=6*3600000;assert.equal(evaluateRows([row("A",20)]).length,1);
 writeAlerts([{id:"price",kind:"price",scope:"stock",assetKey:"stock:NVDA",symbol:"NVDA",op:"above",value:200,createdAt:new Date(time).toISOString()}]);
 assert.equal(evaluate({prices:new Map(),assetPrices:new Map([["stock:NVDA",NaN]])}).length,0);
 assert.equal(evaluate({prices:new Map(),assetPrices:new Map([["stock:NVDA",201]])}).length,1);
 assert.equal(evaluate({prices:new Map(),assetPrices:new Map([["stock:NVDA",202]])}).length,0);
 }finally{Date.now=realNow;}
});
