/** Local Stock limit orders: signed by the user, hosted and settled by the orderbook. */
import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters, recoverTypedDataAddress, type Hex } from "viem";
import { STOCK_USDG, validateStockPair } from "./stock-swap.js";
export const LIMIT_CONTRACT = "0xcab2FA2eeab7065B45CBcF6E3936dDE2506b4f6C";
const ZERO = "0x0000000000000000000000000000000000000000";
const same=(a:unknown,b:unknown)=>typeof a==="string"&&typeof b==="string"&&a.toLowerCase()===b.toLowerCase();
const address=(v:unknown)=>typeof v==="string"&&/^0x[0-9a-f]{40}$/i.test(v)&&!same(v,ZERO);
const uint=(v:unknown)=>typeof v==="string"&&/^[1-9][0-9]{0,76}$/.test(v)&&BigInt(v)<2n**256n;
export interface LimitInput {maker:string;makerAsset:string;takerAsset:string;makingAmount:string;takingAmount:string;expiredAt:number}
export function validateLimitInput(v:any):LimitInput {
 if(!v||!address(v.maker)||!uint(v.makingAmount)||!uint(v.takingAmount))throw new Error("Invalid wallet or order amounts.");
 validateStockPair({sellToken:v.makerAsset,buyToken:v.takerAsset,sellAmount:v.makingAmount,taker:v.maker,slippageBps:100});
 if(!same(v.makerAsset,STOCK_USDG)&&!same(v.takerAsset,STOCK_USDG))throw new Error("Limit orders currently use USDG.");
 const now=Math.floor(Date.now()/1000);
 if(!Number.isInteger(v.expiredAt)||v.expiredAt<now+120||v.expiredAt>now+30*86400)throw new Error("Choose an expiry from 5 minutes to 30 days.");
 return {maker:v.maker,makerAsset:v.makerAsset,takerAsset:v.takerAsset,makingAmount:v.makingAmount,takingAmount:v.takingAmount,expiredAt:v.expiredAt};
}
async function request(path:string,body?:unknown) {
 const r=await fetch(`https://limit-order.kyberswap.com/${path}`,{method:body?"POST":"GET",headers:{"content-type":"application/json","x-client-id":"mopaoprotocol-preview",Origin:"http://localhost:5174"},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 const d=await r.json() as any;
 if(!r.ok||d.code!==0)throw new Error(typeof d.message==="string"?d.message:"Limit order service unavailable.");
 return d.data;
}
const orderFields=[['salt','uint256'],['makerAsset','address'],['takerAsset','address'],['maker','address'],['receiver','address'],['allowedSender','address'],['makingAmount','uint256'],['takingAmount','uint256'],['feeConfig','uint256'],['makerAssetData','bytes'],['takerAssetData','bytes'],['getMakerAmount','bytes'],['getTakerAmount','bytes'],['predicate','bytes'],['interaction','bytes']].map(([name,type])=>({name,type}));
export function validateLimitTypedData(d:any,r:LimitInput) {
 const m=d?.message;
 if(d?.primaryType!=="Order"||Number(d?.domain?.chainId)!==4663||d.domain.name!=="Kyber DSLO Protocol"||d.domain.version!=="1"||!same(d.domain.verifyingContract,LIMIT_CONTRACT)||JSON.stringify(d.types?.Order)!==JSON.stringify(orderFields))throw new Error("Unexpected limit order signing domain or schema.");
 for(const field of ['maker','makerAsset','takerAsset'] as const)if(!same(m?.[field],r[field]))throw new Error("Order token or wallet mismatch.");
 if(!same(m.receiver,r.maker)||!same(m.allowedSender,ZERO)||m.makingAmount!==r.makingAmount||m.takingAmount!==r.takingAmount||!uint(m.salt))throw new Error("Order amount or receiver mismatch.");
 if(m.makerAssetData!=="0x"||m.takerAssetData!=="0x"||m.interaction!=="0x")throw new Error("Unexpected limit order interaction.");
 // Pin the observed protocol fee configuration; do not accept arbitrary fee recipients/rates.
 if(m.feeConfig!==(same(r.makerAsset,STOCK_USDG)?"438547924641076891539823830296685607304846674995458":"6277102173934605404912680963031496712787962749310709508354"))throw new Error("Limit protocol fee configuration changed. Review required.");
 const encoded=encodeAbiParameters(parseAbiParameters('uint256,uint256'),[BigInt(r.makingAmount),BigInt(r.takingAmount)]).slice(2);
 if(m.getMakerAmount!==`0xf4a215c3${encoded}`||m.getTakerAmount!==`0x296637bf${encoded}`)throw new Error("Unexpected amount calculation.");
 if(!m.predicate?.startsWith('0x961d5b1e'))throw new Error("Unexpected order predicate.");
 const [targets,calls]=decodeAbiParameters(parseAbiParameters('address[],bytes[]'),`0x${m.predicate.slice(10)}`);
 if(targets.length!==2||calls.length!==2||targets.some(t=>!same(t,LIMIT_CONTRACT))||!calls[0].startsWith('0xcf6fc6e3')||!calls[1].startsWith('0x63592c2b'))throw new Error("Unexpected order validity checks.");
 const [maker]=decodeAbiParameters(parseAbiParameters('address,uint256'),`0x${calls[0].slice(10)}`);
 const [expiry]=decodeAbiParameters(parseAbiParameters('uint256'),`0x${calls[1].slice(10)}`);
 if(!same(maker,r.maker)||expiry!==BigInt(r.expiredAt))throw new Error("Order expiry or nonce owner mismatch.");
 return {domain:d.domain,types:{Order:d.types.Order},primaryType:'Order',message:m};
}
const pending=new Map<string,{at:number;body:any;typed:any;kind:'create'|'cancel'}>();
function remember(body:any,typed:any,kind:'create'|'cancel') {
 for(const [id,v]of pending)if(Date.now()-v.at>600000)pending.delete(id);
 if(pending.size>=200)throw new Error("Order review capacity reached. Retry shortly.");
 const id=crypto.randomUUID();pending.set(id,{at:Date.now(),body,typed,kind});return id;
}
export async function limitCommitment(maker:string,asset:string) {
 if(!address(maker))throw new Error("Invalid wallet.");
 validateStockPair({sellToken:asset,buyToken:same(asset,STOCK_USDG)?"0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec":STOCK_USDG,sellAmount:"1",taker:maker,slippageBps:100});
 const active=await request('read-ks/api/v1/orders/active-making-amount?'+new URLSearchParams({chainId:'4663',maker,makerAsset:asset}));
 if(!/^[0-9]+$/.test(active.activeMakingAmount))throw new Error("Open order balance unavailable.");
 return {committed:active.activeMakingAmount as string};
}
export async function prepareLimit(value:unknown, supplied?:{typed:any;active:any}) {
 const input=validateLimitInput(value);
 const body={...input,chainId:'4663',receiver:input.maker};
 const typed=validateLimitTypedData(supplied?.typed ?? await request('write/api/v1/orders/sign-message',body),input);
 const active=supplied?.active ?? await request('read-ks/api/v1/orders/active-making-amount?'+new URLSearchParams({chainId:'4663',maker:input.maker,makerAsset:input.makerAsset}));
 if(!/^[0-9]+$/.test(active.activeMakingAmount))throw new Error("Could not verify open order allowance.");
 const required=(BigInt(active.activeMakingAmount)+BigInt(input.makingAmount)).toString();
 return {id:remember({...body,salt:typed.message.salt},typed,'create'),typed,contract:LIMIT_CONTRACT,requiredAllowance:required,activeMakingAmount:active.activeMakingAmount};
}
export async function limitOrders(maker:string,status='active',page=1) {
 if(!address(maker)||!['active','closed','filled','cancelled','expired'].includes(status)||!Number.isInteger(page)||page<1||page>10000)throw new Error("Invalid order query.");
 const d=await request('read-ks/api/v1/orders?'+new URLSearchParams({chainId:'4663',maker,status,page:String(page),pageSize:'20'}));
 return {...d,orders:(d.orders??[]).filter((o:any)=>{try{validateStockPair({sellToken:o.makerAsset,buyToken:o.takerAsset,sellAmount:o.makingAmount,taker:maker,slippageBps:100});return same(o.maker,maker)&&same(o.contractAddress,LIMIT_CONTRACT)&&(same(o.makerAsset,STOCK_USDG)||same(o.takerAsset,STOCK_USDG));}catch{return false;}})};
}
export async function prepareCancel(maker:string,id:string,supplied?:any) {
 if(!address(maker)||!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id)))throw new Error("Invalid order cancellation.");
 // A cancel signature can only cancel orders belonging to the signing maker.
 const body={chainId:'4663',maker,orderIds:[Number(id)]};
 const d=supplied ?? await request('write/api/v1/orders/cancel-sign',body);
 const fields=[{name:'chainId',type:'string'},{name:'maker',type:'address'},{name:'orderIds',type:'uint64[]'}];
 if(d.primaryType!=='CancelOrder'||Number(d.domain?.chainId)!==4663||d.domain.name!=='Kyber Limit Order Protocol'||d.domain.version!=='1'||d.domain.verifyingContract!==undefined||JSON.stringify(d.types?.CancelOrder)!==JSON.stringify(fields)||!same(d.message?.maker,maker)||d.message.chainId!=='4663'||JSON.stringify(d.message.orderIds)!==JSON.stringify(body.orderIds))throw new Error("Unexpected cancellation message.");
 const typed={domain:d.domain,types:{CancelOrder:fields},primaryType:'CancelOrder',message:d.message};
 return {id:remember(body,typed,'cancel'),typed};
}
export async function submitLimit(id:string,signature:Hex,defer=false) {
 const draft=pending.get(id);
 if(!draft||Date.now()-draft.at>600000)throw new Error("Order review expired. Review again.");
 if(!/^0x[0-9a-f]{130}$/i.test(signature))throw new Error("Invalid wallet signature.");
 const signer=await recoverTypedDataAddress({...draft.typed,signature});
 if(!same(signer,draft.body.maker))throw new Error("Signature does not match the reviewed wallet.");
 if(draft.kind==='create'&&draft.body.expiredAt<=Date.now()/1000+30)throw new Error("Order expiry is too close. Review again.");
 if(defer)return {kind:draft.kind,providerBody:{...draft.body,signature}};
 const result=await request(draft.kind==='create'?'write/api/v1/orders':'write/api/v1/orders/cancel',{...draft.body,signature});
 pending.delete(id);return {kind:draft.kind,result};
}
