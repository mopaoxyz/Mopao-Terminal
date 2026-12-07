import {isEvm,isTradeChain,validAddress} from '../shared/chains.mjs';
import { createHmac } from 'node:crypto';
const cache = new Map();
export async function terminalData(chain, address, kind) {
 if (!isTradeChain(chain) || !validAddress(chain, address)) throw Error('Invalid token');
 const routes={stats:'/api/v6/dex/market/price-info',trades:'/api/v6/dex/market/trades',holders:'/api/v6/dex/market/token/holder',advanced:'/api/v6/dex/market/token/advanced-info'};
 if(!routes[kind])throw Error('Invalid data type');
 const key=[chain,address,kind].join(':');const old=cache.get(key);if(old&&Date.now()-old.time<(['holders','advanced'].includes(kind)?30000:5000))return old.data;
 const tokenContractAddress=isEvm(chain)?address.toLowerCase():address;
 const method=kind==='stats'?'POST':'GET';const payload=method==='POST'?JSON.stringify([{chainIndex:chain,tokenContractAddress}]):'';
 const path=routes[kind]+(method==='GET'?'?'+new URLSearchParams({chainIndex:chain,tokenContractAddress,limit:'50'}):'');
 const timestamp=new Date().toISOString();const response=await fetch('https://web3.okx.com'+path,{method,signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json','OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(timestamp+method+path+payload).digest('base64')},...(payload?{body:payload}:{})});
 const body=await response.json();if(body.code!=='0'||!body.data)throw Error('Token data unavailable');if(kind==='advanced'&&!Array.isArray(body.data))body.data=[body.data];if(!Array.isArray(body.data))throw Error('Token data unavailable');
 cache.set(key,{time:Date.now(),data:body.data});return body.data;
}
