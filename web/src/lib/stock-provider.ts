/** Public provider APIs support browser CORS; MOPAO validates every signing payload server-side. */
import type { RobinhoodSwapQuote } from "./api";
const LIMIT="https://limit-order.kyberswap.com/";
const SWAP="https://aggregator-api.kyberswap.com/robinhood/api/v1/";
export async function stockProvider(path:string,body?:unknown,swap=false) {
 const r=await fetch((swap?SWAP:LIMIT)+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-client-id':'mopaoprotocol'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 const d=await r.json().catch(()=>({message:'Trading provider is temporarily unavailable.'}));
 if(!r.ok||d.code!==0||!d.data)throw new Error(d.message??'Trading provider request failed.');return d.data;
}
async function validate(path:string,body:unknown) {
 const r=await fetch('/api/stock-preview/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const d=await r.json().catch(()=>({message:'MOPAO validation connection interrupted.'}));if(!r.ok)throw new Error(d.message??'Signing payload validation failed.');return d;
}
export async function stockMarketQuote(args:{sellToken:string;buyToken:string;sellAmount:string;taker:string;slippageBps:number}):Promise<RobinhoodSwapQuote>{
 const started=Date.now(),payment=['0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','0x5fc5360d0400a0fd4f2af552add042d716f1d168'].includes(args.sellToken.toLowerCase());
 const route=await stockProvider('routes?'+new URLSearchParams({tokenIn:args.sellToken,tokenOut:args.buyToken,amountIn:args.sellAmount,origin:args.taker,feeAmount:'50',isInBps:'true',chargeFeeBy:payment?'currency_in':'currency_out',feeReceiver:'0x72528473B6a857B08950f4eA128E48ED1490DD0E'}),undefined,true);
 const built=await stockProvider('route/build',{routeSummary:route.routeSummary,sender:args.taker,recipient:args.taker,slippageTolerance:args.slippageBps,deadline:Math.floor(Date.now()/1000)+120,source:'mopaoprotocol'},true);
 const quote=await validate('swap/validate',{request:args,route,built}) as RobinhoodSwapQuote;
 if(Date.now()-started>10000)throw new Error('Quote expired while preparing. Please retry.');return {...quote,quotedAt:started};
}
export async function stockLimitApi(path:string,body?:any) {
 if(path.startsWith('orders?'))return stockProvider('read-ks/api/v1/'+path);
 if(path.startsWith('committed?')){const p=new URLSearchParams(path.slice(10));const d=await stockProvider('read-ks/api/v1/orders/active-making-amount?'+new URLSearchParams({chainId:'4663',maker:p.get('maker')??'',makerAsset:p.get('asset')??''}));if(!/^[0-9]+$/.test(d.activeMakingAmount))throw new Error('Open order balance unavailable.');return {committed:d.activeMakingAmount};}
 if(path==='prepare'){
 const original={chainId:'4663',maker:body.maker,receiver:body.maker,makerAsset:body.makerAsset,takerAsset:body.takerAsset,makingAmount:body.makingAmount,takingAmount:body.takingAmount,expiredAt:body.expiredAt};
 const typed=await stockProvider('write/api/v1/orders/sign-message',original);
 const active=await stockProvider('read-ks/api/v1/orders/active-making-amount?'+new URLSearchParams({chainId:'4663',maker:body.maker,makerAsset:body.makerAsset}));
 return validate('limit/prepare',{...body,providerData:{typed,active}});
 }
 if(path==='cancel'){
 const typed=await stockProvider('write/api/v1/orders/cancel-sign',{chainId:'4663',maker:body.maker,orderIds:[Number(body.orderId)]});return validate('limit/cancel',{...body,providerData:typed});
 }
 if(path==='submit'){
 const checked=await validate('limit/submit',{...body,direct:true});
 const result=await stockProvider(checked.kind==='create'?'write/api/v1/orders':'write/api/v1/orders/cancel',checked.providerBody);
 return {kind:checked.kind,result};
 }
 throw new Error('Unsupported Stock order action.');
}
