import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isStockQuestion,stockCandleEvidence,stockAnalysisEnabled} from '../src/agent/stock-analysis.js';
import {createTools} from '../src/agent/tools.js';
test('Stock questions resolve stock context without matching ordinary crypto questions',()=>{
 for(const q of ['Analyze NVDA on Robinhood Chain','risiko saham Tesla','Stock Token AAPL entry','GOOGL entry','META outlook','AMD risk','NFLX analysis','COIN price','Analyze Coinbase','Google momentum']) assert.equal(isStockQuestion(q),true);
 for(const q of ['Analyze MOPAO','BTC top gainers','Robinhood new listings','Which coin should I research?']) assert.equal(isStockQuestion(q),false);
});
test('Stock evidence uses actual dated token candles',()=>{
 const evidence=stockCandleEvidence([{time:Date.UTC(2026,10,2,0),open:100,high:105,low:98,close:104,volume:1},{time:Date.UTC(2026,10,2,1),open:104,high:108,low:102,close:106,volume:2}]);
 assert.equal(evidence.available,true);if(!evidence.available)return;
 assert.equal(evidence.candleCount,2);assert.ok(Math.abs(evidence.returnPct-6)<1e-9);assert.equal(evidence.observedLow.price,98);assert.equal(evidence.to,'2026-11-02T01:00:00.000Z');
 assert.equal(stockCandleEvidence([]).available,false);
});
test('Stock analysis tools respect the production release gate',()=>{
 const prev=process.env.NODE_ENV,worker=process.env.MOPAO_WORKERS,flag=process.env.STOCK_ENABLED;delete process.env.STOCK_ENABLED;
 try{process.env.NODE_ENV='development';delete process.env.MOPAO_WORKERS;assert.equal(stockAnalysisEnabled(),true);assert.ok(createTools(()=>{}).some(t=>t.name==='get_stock_analysis'));
 process.env.NODE_ENV='production';assert.equal(stockAnalysisEnabled(),false);assert.ok(!createTools(()=>{}).some(t=>t.name==='get_stock_analysis'));
 process.env.STOCK_ENABLED='1';assert.equal(stockAnalysisEnabled(),true);process.env.NODE_ENV='development';process.env.MOPAO_WORKERS='1';assert.equal(stockAnalysisEnabled(),true);
 }finally{if(flag===undefined)delete process.env.STOCK_ENABLED;else process.env.STOCK_ENABLED=flag;if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;if(worker===undefined)delete process.env.MOPAO_WORKERS;else process.env.MOPAO_WORKERS=worker;}
});
