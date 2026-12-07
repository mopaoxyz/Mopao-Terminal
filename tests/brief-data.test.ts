import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatDataBrief} from '../src/services/brief-data.js';
const now=Date.now();const sample={global:{total_market_cap:2600000000000,total_volume_24h:48000000000,btc_dominance:60,eth_dominance:10,total_market_cap_yesterday_percentage_change:-.3,last_updated:new Date(now).toISOString()},fear:{value:35,value_classification:'Fear'},alt:null,liquidations:null,coins:[],sectors:[],pools:[]};
test('data brief has five truthful sections and does not substitute a pinned token for global analysis',()=>{
 const d=formatDataBrief(sample,now);assert.equal((d.text.match(/^## /gm)??[]).length,5);assert.match(d.text,/\$2.6T/);assert.match(d.text,/-0.30%/);assert.match(d.text,/liquidation data unavailable/);assert.doesNotMatch(d.text,/MOPAO surges|no slippage|high liquidity mitigates/i);assert.equal(d.sourceUpdatedAt,sample.global.last_updated);
});
test('stale or missing source timestamps cannot be relabelled as a fresh brief',()=>{
 assert.throws(()=>formatDataBrief({...sample,global:{...sample.global,last_updated:new Date(now-86400000).toISOString()}},now),/Fresh global/);
 assert.throws(()=>formatDataBrief({...sample,global:{...sample.global,last_updated:undefined}},now),/Fresh global/);
});
