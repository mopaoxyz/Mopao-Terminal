import test from 'node:test';
import assert from 'node:assert/strict';
import {assessMarketRisk,assertMarketTradable} from './market-risk.mjs';
import stockRegistry from '../shared/stock-registry.json' with {type:'json'};
const evm={is_honeypot:'0',cannot_sell_all:'0',sell_tax:'0'};
const sol={non_transferable:'0',default_account_state:'1',transfer_hook:[],transfer_hook_upgradable:{status:'0'},freezable:{status:'0'},transfer_fee:{}};
test('BSC requires explicit sellability checks; unknown or incomplete data cannot pass',()=>{
 assert.equal(assessMarketRisk('56',evm,{}).status,'clear');
 for(const data of [undefined,{}, {is_honeypot:'0'}, {...evm,sell_tax:''}])assert.equal(assessMarketRisk('56',data,{riskControlLevel:'1'}).status,'unknown');
 for(const data of [{...evm,is_honeypot:'1'},{...evm,cannot_sell_all:'1'},{...evm,sell_tax:'1'}])assert.equal(assessMarketRisk('56',data,{}).status,'blocked');
});
test('provider honeypot and high-risk tags veto other positive data on either chain',()=>{
 for(const chain of ['56','501'])for(const risk of [{tokenTags:['honeypot']},{riskControlLevel:'4'},{riskControlLevel:'5'}])assert.equal(assessMarketRisk(chain,chain==='56'?evm:sol,risk).status,'blocked');
});
test('Solana rejects nontransferable/frozen accounts and hooks; incomplete checks stay pending',()=>{
 assert.equal(assessMarketRisk('501',sol,{}).status,'clear');
 for(const data of [{...sol,non_transferable:'1'},{...sol,default_account_state:'2'},{...sol,transfer_hook:[{program:'unknown'}]},{...sol,freezable:{status:'1'},trusted_token:0}])assert.equal(assessMarketRisk('501',data,{}).status,'blocked');
 for(const data of [undefined,{}, {...sol,non_transferable:undefined},{...sol,transfer_fee:{current_fee:{rate:10}}}])assert.equal(assessMarketRisk('501',data,{}).status,'unknown');
});
test('trusted issuer freeze controls do not misclassify supported stablecoins as honeypots',()=>{
 assert.equal(assessMarketRisk('501',{...sol,freezable:{status:'1'},trusted_token:1},{}).status,'clear');
});
test('stock instruments remain excluded even if technically transferable',()=>{
 assert.equal(assessMarketRisk('501',sol,{stockProfile:{stockCode:'NVDA'}}).status,'blocked');
});

test('registry stock contracts may trade despite issuer controls',async()=>{
 const token=stockRegistry.find(stock=>stock.ticker==='NVDA').tokens.find(entry=>entry.chain==='56');
 await assert.doesNotReject(assertMarketTradable('56',token.address));
 await assert.doesNotReject(assertMarketTradable('56',token.address.toLowerCase()));
 for(const stock of stockRegistry)for(const entry of stock.tokens)await assert.doesNotReject(assertMarketTradable(entry.chain,entry.address));
});
