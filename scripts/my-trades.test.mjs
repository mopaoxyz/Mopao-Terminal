import test from 'node:test';
import assert from 'node:assert/strict';
import {averageEntry,candleIndex} from '../web/src/lib/my-trades.ts';

const trade=(side,amount,usd,time)=>({tx:side+time,side,amount,usd,time});

test('average entry follows buys, keeps its price through partial sells and resets after closing',()=>{
 assert.equal(averageEntry([trade('buy',10,10,1),trade('buy',10,30,2)]),2);
 assert.equal(averageEntry([trade('buy',10,10,1),trade('buy',10,30,2),trade('sell',5,50,3)]),2);
 assert.equal(averageEntry([trade('buy',10,10,1),trade('sell',10,20,2)]),null);
 assert.equal(averageEntry([trade('buy',10,10,1),trade('sell',10,20,2),trade('buy',2,8,3)]),4);
});

test('average entry is never guessed from an unpriced buy, and candles are matched by open time',()=>{
 assert.equal(averageEntry([trade('buy',10,null,1),trade('buy',10,30,2)]),null);
 assert.equal(averageEntry([]),null);
 assert.equal(candleIndex([100,160,220],165),1);
 assert.equal(candleIndex([100,160,220],99),-1);
 assert.equal(candleIndex([100,160,220],999),2);
});
