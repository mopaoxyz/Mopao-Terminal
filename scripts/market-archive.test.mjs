import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createMarketArchive} from './market-archive.mjs';
const pool = {id:'56:pool', chain:'56', address:'pool', base:{address:'token'}, marketCap:2000000, liquidity:200000, volume:50000, price:1};
function setup(t) {const dir=mkdtempSync(join(tmpdir(),'mopao-market-')); t.after(()=>rmSync(dir,{recursive:true,force:true})); const file=join(dir,'archive.json'); return {file, store:createMarketArchive(file)};}
test('retains admitted listings when discovery is empty and across restarts', t=>{
 const {store,file}=setup(t); store.remember([pool],1000); store.remember([],2000);
 assert.equal(createMarketArchive(file).list('56').length,1);
 assert.equal(store.list('501').length,0);
 assert.equal(store.list('56')[0].discoveredAt,1000);
});
test('rejects dust and unavailable caps on admission without substituting FDV', t=>{
 const {store}=setup(t);
 for(const invalid of [{marketCap:null,fdv:999999},{marketCap:0},{marketCap:100},{marketCap:24999},{liquidity:4999},{volume:999},{liquidity:10},{volume:0}]) store.remember([{...pool,...invalid}],1000);
 assert.equal(store.list('56').length,0);
});
test('ordinary declines and missing readings do not delist or reset discovery', t=>{
 const {store}=setup(t); store.remember([pool],1000);
 store.remember([{...pool, marketCap:10000, volume:0, liquidity:4000}],2000);
 store.remember([{...pool, marketCap:null, volume:null, liquidity:null}],3000);
 assert.equal(store.list('56')[0].marketCap,10000);
 assert.equal(store.list('56')[0].discoveredAt,1000);
 assert.equal(store.list('56')[0].marketCapAsOf,2000);
});
test('zero or extreme liquidity collapse requires a second confirmed observation', t=>{
 for(const liquidity of [0,100]) {
  const {store}=setup(t);store.remember([pool],1000);
  store.remember([{...pool,liquidity}],2000);
  assert.equal(store.list('56').length,1);
  store.remember([{...pool,liquidity}],63000);
  assert.equal(store.list('56').length,0);
 }
});
test('a recovered liquidity reading cancels a suspected collapse', t=>{
 const {store}=setup(t); store.remember([pool],1000);
 store.remember([{...pool,liquidity:0}],2000); store.remember([pool],63000);
 assert.equal(store.list('56').length,1);
});

test('admits from $20K liquidity (raised from $5K on 2026-11-12) without requiring million-dollar assets', t=>{
 const {store}=setup(t);store.remember([{...pool,marketCap:25000,liquidity:19999,volume:1000}],1000);
 assert.equal(store.list('56').length,0);
 store.remember([{...pool,marketCap:25000,liquidity:20000,volume:1000}],2000);
 assert.equal(store.list('56').length,1);
});
test('70K to 1K needs fresh confirmation; small declines, nulls and cache replays never delist', t=>{
 const {store}=setup(t);store.remember([{...pool,liquidity:70000}],1000);
 store.remember([{...pool,liquidity:65000}],2000);assert.equal(store.list('56').length,1);
 store.remember([{...pool,liquidity:1000}],3000);assert.equal(store.list('56').length,1);
 store.remember([{...pool,liquidity:1000}],3000);assert.equal(store.list('56').length,1);
 store.remember([{...pool,liquidity:null}],64000);assert.equal(store.list('56').length,1);
 store.remember([{...pool,liquidity:1000}],65000);assert.equal(store.list('56').length,0);
});

test('seed restores missing markets once and never overwrites newer records',t=>{
 const {file}=setup(t),seed=file+'.seed',pool=(id,price)=>({id,chain:'56',address:id,base:{address:id},price});
 writeFileSync(file,JSON.stringify({version:1,records:[{pool:pool('a',2),discoveredAt:1,observedAt:1}]}));
 writeFileSync(seed,JSON.stringify({version:1,records:[{pool:pool('a',1),discoveredAt:1,observedAt:1},{pool:pool('b',1),discoveredAt:1,observedAt:1}]}));
 const first=createMarketArchive(file,seed).list('56');
 assert.deepEqual(first.map(p=>p.id+':'+p.price).sort(),['a:2','b:1']);
 writeFileSync(file,JSON.stringify({version:1,records:[]}));
 assert.equal(createMarketArchive(file,seed).list('56').length,0);
});
