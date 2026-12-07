import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDexMarkets,isConfirmedHoneypot} from './market-okx-discovery.mjs';
import {primaryMarketPools} from '../shared/market-assets.mjs';
const address='0x'+'a'.repeat(40),quote='0x'+'b'.repeat(40),pool='0x'+'c'.repeat(40);
const pair={chainId:'bsc',pairAddress:pool,baseToken:{address,symbol:'TEST',name:'Test'},quoteToken:{address:quote,symbol:'USDT'},priceUsd:'1',marketCap:250000,fdv:9999999,liquidity:{usd:50000},volume:{h24:10000},priceChange:{h24:5}};
test('OKX discoveries require actual pair identity and a reported cap; FDV never substitutes',()=>{
 assert.equal(normalizeDexMarkets([pair],'56').length,1);
 assert.equal(normalizeDexMarkets([{...pair,marketCap:null}],'56').length,0);
 assert.equal(normalizeDexMarkets([{...pair,marketCap:null}],'56',[{tokenContractAddress:address,marketCap:'300000'}])[0].marketCap,300000);
 assert.equal(normalizeDexMarkets([pair],'501').length,0);
 assert.equal(normalizeDexMarkets([{...pair,pairAddress:'invalid'}],'56').length,0);
});
test('honeypot status is explicit, and blocks every pool for the matching contract',()=>{
 assert.equal(isConfirmedHoneypot({is_honeypot:'1'}),true);
 assert.equal(isConfirmedHoneypot({cannot_sell_all:'1'}),true);
 assert.equal(isConfirmedHoneypot({sell_tax:'1'}),true);
 assert.equal(isConfirmedHoneypot({}),false);
 const p=normalizeDexMarkets([pair],'56')[0];
 assert.equal(primaryMarketPools([p,{...p,id:'second',base:{...p.base,isHoneypot:true}}]).length,0);
});
test('one verified contract identity propagates across providers without duplicating rows',()=>{
 const p=normalizeDexMarkets([pair],'56')[0];
 const rows=primaryMarketPools([p,{...p,id:'gecko',base:{...p.base,coinId:'real-token'}}]);
 assert.equal(rows.length,1);assert.equal(rows[0].base.coinId,'real-token');
});
