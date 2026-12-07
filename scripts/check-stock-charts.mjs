import {stockHistory} from '../src/services/stocks-preview.ts';
for(const s of ['GOOGL','META','AMD','NFLX','COIN']){try{const d=await stockHistory(s,'15m');console.log(JSON.stringify({symbol:s,candles:d.candles.length,pool:d.poolAddress}));}catch(e){console.log(s,e.message);process.exitCode=1;}}
