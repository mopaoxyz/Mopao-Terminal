import {test} from "node:test";
import assert from "node:assert/strict";
import {collectListingAlerts} from "../web/src/lib/listing-alerts";
import type {MarketPool} from "../web/src/lib/market-explorer";
const pool=(address:string,time:number,cap:number|null=30000)=>({chain:"56",base:{address},discoveredAt:time,marketCap:cap}) as MarketPool;
test("all simultaneous arrivals are retained in chronological order without duplicate pools",()=>{const seen=new Set<string>();assert.deepEqual(collectListingAlerts([pool("B",130),pool("A",120),pool("A",120)],seen,100,true,200).map(p=>p.base.address),["A","B"]);assert.equal(collectListingAlerts([pool("A",120)],seen,100,true,200).length,0);});
test("incomplete market cap is retried when data arrives",()=>{const seen=new Set<string>();assert.equal(collectListingAlerts([pool("A",120,null)],seen,100,true,200).length,0);assert.equal(collectListingAlerts([pool("A",120)],seen,100,true,200).length,1);});
test("old listings and events while disabled stay silent",()=>{const seen=new Set<string>();assert.equal(collectListingAlerts([pool("OLD",90),pool("OFF",120)],seen,100,false,200).length,0);assert.equal(collectListingAlerts([pool("OFF",120)],seen,100,true,200).length,0);});
