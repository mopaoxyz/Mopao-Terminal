import {test} from 'node:test';
import assert from 'node:assert/strict';
import {volumePeriod,hasHourlyCoverage} from '../web/src/lib/home-volume';
const day=86400000,now=Date.UTC(2026,10,10,12),today=Date.UTC(2026,10,10);
const history=Array.from({length:62},(_,i)=>({time:today-i*day,volume:i===0?9999:i<=7?20:10}));
test('Timeframe totals exactly match displayed completed UTC days',()=>{
 const n=[{chain:'56',history}];const seven=volumePeriod(n,7,now),thirty=volumePeriod(n,30,now);
 assert.equal(seven.volume,140);assert.equal(seven.change,100);assert.equal(seven.history.length,7);assert.equal(seven.end,today-day);
 assert.equal(thirty.volume,370);assert.equal(thirty.history.length,30);assert.equal(seven.volume,seven.history.reduce((s,p)=>s+p.volume,0));
});
test('Network selection sums matching days and does not sum percentage changes',()=>{
 const p=volumePeriod([{chain:'56',history},{chain:'501',history:history.map(p=>({...p,volume:p.volume*2}))}],7,now);
 assert.equal(p.volume,420);assert.equal(p.change,100);assert.equal(p.networks.length,2);
});
test('Missing days stay unavailable rather than becoming zero or a shorter timeframe',()=>{
 const p=volumePeriod([{chain:'56',history:history.filter(p=>p.time!==today-3*day)}],7,now);
 assert.equal(p.volume,null);assert.deepEqual(p.history,[]);
 const prior=volumePeriod([{chain:'56',history:history.slice(0,8)}],7,now);
 assert.equal(prior.volume,140);assert.equal(prior.change,null);
});
test('Different reporting cutoffs use a common completed day on both chains',()=>{
 const p=volumePeriod([{chain:'56',history},{chain:'501',history:history.slice(2)}],7,now);
 assert.equal(p.end,today-2*day);assert.equal(p.history.length,7);
});

test('24H uses reported rolling totals, never invents hourly candles from daily history',()=>{const p=volumePeriod([{chain:'56',history,volume:200,previousVolume:100},{chain:'501',history,volume:100,previousVolume:100}],1,now);assert.equal(p.volume,300);assert.equal(p.change,50);assert.equal(p.networks[0].change,100);assert.deepEqual(p.history,[]);});

test('Hourly outage and incomplete network coverage trigger daily fallback',()=>{
 assert.equal(hasHourlyCoverage(undefined,['56']),false);
 const n={chain:'56',volume:24,history:Array.from({length:24},(_,i)=>({time:i*3600000,volume:1}))};
 assert.equal(hasHourlyCoverage([n],['56']),true);assert.equal(hasHourlyCoverage([n],['56','501']),false);
 assert.equal(hasHourlyCoverage([{...n,history:n.history.slice(1)}],['56']),false);
});
