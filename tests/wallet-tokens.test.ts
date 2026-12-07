import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanCatalogBalances} from '../src/services/wallet.js';
const holder='0x72528473B6a857B08950f4eA128E48ED1490DD0E';
const assets=[{address:'0x1111111111111111111111111111111111111111',name:'Stock',symbol:'STK',iconUrl:null,priceUsd:200,kind:'stock' as const},{address:'0x2222222222222222222222222222222222222222',name:'Token',symbol:'TOK',iconUrl:null,priceUsd:null}];
const hex=(v:bigint)=>'0x'+v.toString(16).padStart(64,'0');
test('catalog scan reads exact ERC20 balances and prices stocks without treating unknown price as zero',async()=>{
 let pass=0;const read=async()=>pass++===0?[hex(699641356130655n),hex(1000000n)]:[hex(18n),hex(6n)];
 const d=await scanCatalogBalances(holder,assets,[],read);
 assert.equal(d.tokens.find(t=>t.symbol==='STK')?.balance,'0.000699641356130655');assert.equal(d.tokens.find(t=>t.symbol==='STK')?.kind,'stock');assert.equal(d.tokens.find(t=>t.symbol==='TOK')?.valueUsd,null);assert.equal(d.partial,false);
});
test('failed reads retain previous holdings but confirmed zero removes sold holdings',async()=>{
 const previous={...assets[0],decimals:18,balance:'1',valueUsd:200};
 let pass=0;const d=await scanCatalogBalances(holder,assets,[previous],async()=>pass++===0?[null,hex(0n)]:[]);
 assert.equal(d.tokens[0].balance,'1');assert.equal(d.partial,true);
 const cleared=await scanCatalogBalances(holder,assets,[previous],async()=>[hex(0n),hex(0n)]);assert.equal(cleared.tokens.length,0);
});
test('total RPC failure is an unavailable scan rather than an empty portfolio',async()=>{
 await assert.rejects(scanCatalogBalances(holder,assets,[],async()=>[null,null]),/temporarily unavailable/);
});
