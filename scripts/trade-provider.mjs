import { createHmac,randomUUID } from 'node:crypto';
import { tradeConfiguration } from './trade-config.mjs';
import {parseUnits} from 'viem';
import {EVM_CHAINS,isTradeChain,validAddress,feeRecipientKey} from '../shared/chains.mjs';
import {buildCurveQuote} from './curve-trade.mjs';
// EVM: native launchpad / Uniswap V4 routes first (they reach curve tokens aggregators don't), then OKX, then the
// Spot router (0x / OKX / KyberSwap) on the explorer server. Each router verifies the Mopao fee itself.
async function nativeEvmQuote(input,config,recipient){
 const q=await buildCurveQuote({...input,feeBps:config.feeBps,recipient});
 if(!q)return null;
 const token=q.side==='buy'?input.to:input.from;
 let decimals=18;
 if(q.side==='buy'){const r=await fetch(EVM_CHAINS[input.chain].rpc(process.env),{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(8000),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_call',params:[{to:token,data:'0x313ce567'},'latest']})}).then(r=>r.json()).catch(()=>null);const d=Number(BigInt(r?.result||'0x12'));if(Number.isInteger(d)&&d<=36)decimals=d;}
 return {resolvedSlippage:q.resolvedSlippage,id:randomUUID(),chain:input.chain,provider:'Mopao · '+q.route,venue:q.venue,expiresAt:Date.now()+20000,feePercent:config.feePercent,feeInline:q.feeInline,
  routerResult:{fromTokenAmount:input.amount,toTokenAmount:q.amountOut,minReceiveAmount:q.minOut,toToken:{decimal:String(decimals)}},
  transaction:q.transaction,approval:q.approvals[0],approvals:q.approvals,feeTransfer:q.feeTransfer};
}
async function spotRouterQuote(input){
 const r=await fetch('http://127.0.0.1:3104/api/markets/trade-quote',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify(input)});
 const q=await r.json();if(!r.ok||!q.transaction)throw Error(q.error||'Spot router unavailable');return q;
}
async function fallbackSolanaQuote(input){
 const native=['So11111111111111111111111111111111111111112','11111111111111111111111111111111'].includes(input.from);
 let decimals=9;
 if(!native){const r=await fetch('https://data.solanatracker.io/tokens/'+input.from,{headers:{'x-api-key':process.env.SOLANA_TRACKER_API_KEY},signal:AbortSignal.timeout(10000)});const b=await r.json();decimals=Number(b.token?.decimals);if(!r.ok||!Number.isInteger(decimals)||decimals<0||decimals>18)throw Error('Token precision unavailable for alternate route');}
 const response=await fetch('http://127.0.0.1:3104/api/markets/trade-quote',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({...input,amount:parseUnits(input.amount,decimals).toString()})});
 const quote=await response.json();if(!response.ok||!quote.transaction)throw Error(quote.error||'Alternate route unavailable');return quote;
}
const address=validAddress;
export async function buildTradeQuote(input){
 const {chain,from,to,amount,wallet,slippage}=input;const priorityFee=String(input.priorityFee??'0.000005');const maxPriceImpact=String(input.maxPriceImpact??'10');if(!Number.isFinite(Number(priorityFee))||Number(priorityFee)<0||Number(priorityFee)>0.1||!Number.isFinite(Number(maxPriceImpact))||Number(maxPriceImpact)<=0||Number(maxPriceImpact)>50)throw Error('Invalid execution settings');
 if(!isTradeChain(chain)||!address(chain,from)||!address(chain,to)||!address(chain,wallet)||!/^\d+(\.\d+)?$/.test(amount)||Number(amount)<=0||(slippage!=="auto"&&(!Number.isFinite(Number(slippage))||Number(slippage)<=0||Number(slippage)>15)))throw Error('Invalid trade request');
 const config=tradeConfiguration(),recipient=config.recipients[feeRecipientKey(chain)];
 if(!recipient)throw Error('Fee recipient is not configured');
 if(chain==='501'){
  const params=new URLSearchParams({from,to,fromAmount:amount,payer:wallet,slippage:String(slippage),fee:`${recipient}:${config.feePercent}`,feeType:'add',txVersion:'v0',priorityFee});
  let response,body;
  try{
   response=await fetch('https://swap-v2.solanatracker.io/swap?'+params,{headers:{'x-api-key':process.env.SOLANA_TRACKER_API_KEY},signal:AbortSignal.timeout(20000)});
   body=await response.json();
  }catch{
   return await fallbackSolanaQuote(input);
  }
  if(!response.ok||!body.txn){
   try{return await fallbackSolanaQuote(input);}catch(error){
    throw Error('Solana Tracker could not build this swap. Alternate route: '+String(error.message||'unavailable').slice(0,240));
   }
   const detail=typeof body.error==='string'?body.error:typeof body.message==='string'?body.message:typeof body.error?.message==='string'?body.error.message:'';
   if(response.status===401||response.status===403)throw Error('Solana trading provider authentication failed.');
   if(response.status===429)throw Error('Solana trading provider is busy. Try again shortly.');
   throw Error(detail?('Solana route: '+detail.slice(0,220)):'No executable route is available for this token and amount.');
  }
  const resolvedSlippage=slippage==='auto'?(1-Number(body.rate?.minAmountOut)/Number(body.rate?.amountOut))*100:Number(slippage);if(!Number.isFinite(resolvedSlippage)||resolvedSlippage<0||resolvedSlippage>15.001)throw Error('Auto slippage exceeds 15% or could not be verified');return {resolvedSlippage,id:randomUUID(),chain,provider:'Solana Tracker',expiresAt:Date.now()+20000,feePercent:config.feePercent,providerFeePercent:0.5,rate:body.rate,transaction:body.txn};
 }
 if(!/^\d+$/.test(amount))throw Error('EVM amount must use token base units');
 let nativeError;
 try{const q=await nativeEvmQuote(input,config,recipient);if(q)return q;}catch(e){nativeError=e;}
 try{return await okxEvmQuote(input,config,recipient);}catch(okxError){
  try{return await spotRouterQuote(input);}catch{throw nativeError||okxError;}
 }
}
async function okxEvmQuote(input,config,recipient){
 const {chain,from,to,amount,wallet,slippage}=input;const maxPriceImpact=String(input.maxPriceImpact??'10');
 const params=new URLSearchParams({chainIndex:chain,fromTokenAddress:from,toTokenAddress:to,amount,userWalletAddress:wallet,slippagePercent:String(slippage),feePercent:String(config.feePercent),fromTokenReferrerWalletAddress:recipient,priceImpactProtectionPercent:maxPriceImpact});
 if(slippage==='auto'){params.set('slippagePercent','1');params.set('autoSlippage','true');params.set('maxAutoSlippagePercent','15');}const path='/api/v6/dex/aggregator/swap?'+params,timestamp=new Date().toISOString();
 const response=await fetch('https://web3.okx.com'+path,{signal:AbortSignal.timeout(20000),headers:{'OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(timestamp+'GET'+path).digest('base64')}});
 const body=await response.json();if(body.code!=='0'||!body.data?.[0]?.tx)throw Error(body.code==='82004'?'This launchpad does not support the Mopao fee on this route':`No executable ${EVM_CHAINS[chain].name} route available with the Mopao fee`);
 const result=body.data[0];if(result.tx.from?.toLowerCase()!==wallet.toLowerCase()||!/^0x[a-fA-F0-9]{40}$/.test(result.tx.to)||!/^0x[a-fA-F0-9]+$/.test(result.tx.data))throw Error('Invalid transaction response');
 const resolvedSlippage=slippage==='auto'?Number(result.tx.slippagePercent):Number(slippage);if(slippage==='auto'&&(!Number.isFinite(resolvedSlippage)||resolvedSlippage<=0||resolvedSlippage>15))throw Error('Auto slippage limit could not be verified');let approval;
 if(from.toLowerCase()!=='0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'){
  const approvePath='/api/v6/dex/aggregator/approve-transaction?'+new URLSearchParams({chainIndex:chain,tokenContractAddress:from,approveAmount:amount});const at=new Date().toISOString();
  const ar=await fetch('https://web3.okx.com'+approvePath,{signal:AbortSignal.timeout(15000),headers:{'OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':at,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(at+'GET'+approvePath).digest('base64')}});const ab=await ar.json();const a=ab.data?.[0];
  if(ab.code!=='0'||!/^0x[a-fA-F0-9]{40}$/.test(a?.dexContractAddress))throw Error('Token approval route unavailable');
  const spender=a.dexContractAddress;
  const rpc=await fetch(EVM_CHAINS[chain].rpc(process.env),{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_call',params:[{to:from,data:'0xdd62ed3e'+wallet.slice(2).padStart(64,'0')+spender.slice(2).padStart(64,'0')},'latest']})});const allowance=await rpc.json();if(allowance.error||!allowance.result)throw Error('Could not check token allowance');
  if(BigInt(allowance.result)<BigInt(amount))approval={to:from,data:'0x095ea7b3'+spender.slice(2).padStart(64,'0')+BigInt(amount).toString(16).padStart(64,'0')};
 }
 return {resolvedSlippage,id:randomUUID(),chain,provider:'OKX',expiresAt:Date.now()+20000,feePercent:config.feePercent,routerResult:result.routerResult,transaction:result.tx,approval};
}
