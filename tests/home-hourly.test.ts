import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore server module
import {normalizeHourly} from '../scripts/home-hourly.mjs';
import {volumePeriod} from '../web/src/lib/home-volume';
const hour=3600000,end=Date.UTC(2026,10,10,0);
const rows=['Binance Smart Chain','Solana'].flatMap(name=>Array.from({length:48},(_,i)=>({Pair:{Market:{Network:name}},Block:{Bucket:new Date(end-(48-i)*hour).toISOString()},volume:String(i>=24?20:10),trades:'5'})));
test('Real hourly totals and chart share exactly the same 24 buckets',()=>{
 const d=normalizeHourly(rows,end);assert.equal(d.networks[0].history.length,24);assert.equal(d.networks[0].volume,480);assert.equal(d.networks[0].previousVolume,240);
 const p=volumePeriod(d.networks.map((n:any)=>({...n,hourlyHistory:n.history})),1,end);assert.equal(p.volume,960);assert.equal(p.change,100);assert.equal(p.history.length,24);assert.equal(p.history.reduce((s,n)=>s+n.volume,0),p.volume);
});
test('Missing data never becomes an invented zero hour',()=>{const d=normalizeHourly(rows.slice(1,47),end);assert.equal(d.networks[0].volume,null);assert.equal(d.networks[1].history.length,0);});
test('Invalid and duplicate buckets are rejected',()=>{assert.throws(()=>normalizeHourly([...rows,rows[0]],end));assert.throws(()=>normalizeHourly([{...rows[0],volume:'invalid'}],end));});
