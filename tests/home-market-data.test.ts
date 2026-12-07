import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore sidecar module
import {normalizeHomeNetwork} from '../scripts/home-market-data.mjs';
const now=1800000000000;
const protocol=(name:string,category:string,volume:number,extra={})=>({name,category,total24h:volume,logo:'https://icons.llamao.fi/icons/protocols/'+name,...extra});
test('Home keeps authoritative chain totals and excludes double-counted app rankings',()=>{
  const n=normalizeHomeNetwork({total24h:1000,total48hto24h:800,total7d:6000,protocols:[protocol('Orca','Dexs',400),protocol('Pump','Launchpad',200),protocol('Wallet','Trading App',900),protocol('Duplicate','Dexs',800,{doublecounted:true})]},'501',now);
  assert.equal(n.volume,1000);assert.equal(n.previousVolume,800);assert.equal(n.volume7d,6000);
  assert.deepEqual(n.protocols.map((p:any)=>p.name),['Orca','Pump']);assert.equal(n.protocols[1].launchpad,true);
});
test('Missing statistics stay unknown, zero and negative daily changes remain valid',()=>{
  const n=normalizeHomeNetwork({total24h:0,change_1d:0,protocols:[protocol('Flap','Launchpad',20,{change_1d:-15})]},'56',now);
  assert.equal(n.volume,0);assert.equal(n.change,0);assert.equal(n.volume7d,null);assert.equal(n.previousVolume,null);assert.equal(n.protocols[0].change,-15);
});
test('History is sorted, bounded and excludes future and malformed observations',()=>{
  const history=Array.from({length:20},(_,i)=>[Math.floor(now/1000)-i*86400,i*100]);
  const n=normalizeHomeNetwork({total24h:1,protocols:[],totalDataChart:[...history,[now/1000+100,99],['bad',4],[1,null]]},'56',now);
  assert.equal(n.history.length,20);assert.equal(n.history.at(-1).time,now);assert.ok(n.history.every((p:any,i:number)=>!i||p.time>n.history[i-1].time));
});
test('Invalid upstream totals fail instead of manufacturing network activity',()=>{
  assert.throws(()=>normalizeHomeNetwork({total24h:null,protocols:[]},'56',now));
  const n=normalizeHomeNetwork({total24h:50,protocols:[protocol('Bad','Dexs',20,{logo:'https://example.com/fake.svg'})]},'56',now);
  assert.equal(n.protocols[0].logo,null);
});
