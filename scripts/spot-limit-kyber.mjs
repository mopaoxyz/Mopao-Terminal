// Elysium limit orders on the KyberSwap orderbook (1inch has none there).
// Kyber sets its own taker fee and receiver, so Mopao's 0.5% is a separate transfer the user's wallet
// sends after the order is accepted. It is not refunded on cancel or expiry; the panel says so.
import {LIMIT_FEE_BPS} from './spot-limit-order.mjs';
import {encodeFunctionData,verifyTypedData} from 'viem';
import {EVM_CHAINS} from '../shared/chains.mjs';

export const KYBER_CHAIN='99901';
export const KYBER_CONTRACT='0x2c1cd24649c30a3048bd0d58802e601f858e835a';
// Receiver Kyber puts in orders that pay out native HYPE; the real receiver is encoded in `interaction`.
const UNWRAPPER='0x37334cd06dfecd2e9b3937a6da17853d637a5b94';
const NATIVE='0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ZERO='0x0000000000000000000000000000000000000000';
const FEE_BPS=BigInt(LIMIT_FEE_BPS);
const API='https://limit-order.kyberswap.com';
const abi=[
 {type:'function',name:'approve',inputs:[{name:'spender',type:'address'},{name:'amount',type:'uint256'}],outputs:[{type:'bool'}],stateMutability:'nonpayable'},
 {type:'function',name:'transfer',inputs:[{name:'to',type:'address'},{name:'amount',type:'uint256'}],outputs:[{type:'bool'}],stateMutability:'nonpayable'},
];
const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const word=address=>address.slice(2).toLowerCase().padStart(64,'0');

export function createKyberLimit({env,json,ethCall,store}){
 const recipient=()=>{const value=env.MOPAO_LIMIT_BSC_RECIPIENT;if(!/^0x[0-9a-f]{40}$/i.test(value||''))throw Error('Limit fee configuration unavailable');return value;};
 async function api(path,body){
  const result=await json(API+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  if(result.code!==0)throw Error(String(result.message||'Order provider unavailable').slice(0,240));
  return result.data;
 }
 const configured=()=>/^0x[0-9a-f]{40}$/i.test(env.MOPAO_LIMIT_BSC_RECIPIENT||'');

 async function prepare(input){
  const {wallet}=input,{wrapped}=EVM_CHAINS[KYBER_CHAIN],receiver=recipient();
  const nativeIn=same(input.from,NATIVE),nativeOutput=same(input.to,NATIVE);
  const makerAsset=nativeIn?wrapped:input.from,takerAsset=nativeOutput?wrapped:input.to;
  if(same(makerAsset,takerAsset))throw Error('Choose different assets');
  const making=BigInt(input.makingAmount),fee=making*FEE_BPS/10000n;
  // Open orders selling the same asset share one balance and one approval.
  const active=BigInt((await api('/read-ks/api/v1/orders/active-making-amount?'+new URLSearchParams({chainId:KYBER_CHAIN,makerAsset,maker:wallet}))).activeMakingAmount||'0');
  const steps=[];
  if(nativeIn){
   const held=BigInt(await ethCall(KYBER_CHAIN,wrapped,'0x70a08231'+word(wallet))),needed=making+active-held;
   if(needed>0n)steps.push({label:'Wrap HYPE',transaction:{to:wrapped,data:'0xd0e30db0',value:String(needed)}});
  }
  const allowance=BigInt(await ethCall(KYBER_CHAIN,makerAsset,'0xdd62ed3e'+word(wallet)+word(KYBER_CONTRACT)));
  if(allowance<making+active){
   const approve=amount=>({to:makerAsset,data:encodeFunctionData({abi,functionName:'approve',args:[KYBER_CONTRACT,amount]}),value:'0'});
   if(allowance>0n)steps.push({label:'Reset Token Approval',transaction:approve(0n)});
   steps.push({label:'Approve Token',transaction:approve(making+active)});
  }
  const body={chainId:KYBER_CHAIN,makerAsset,takerAsset,maker:wallet,makingAmount:input.makingAmount,takingAmount:input.takingAmount,expiredAt:Number(input.expiresAt),nativeOutput};
  const typedData=await api('/write/api/v1/orders/sign-message',body),{domain,message}=typedData;
  // Never hand the wallet an order that differs from the one the user asked for.
  const payout=nativeOutput?same(message?.receiver,UNWRAPPER)&&String(message.interaction).toLowerCase().includes(wallet.slice(2).toLowerCase()):same(message?.receiver,wallet)&&message.interaction==='0x';
  if(Number(domain?.chainId)!==Number(KYBER_CHAIN)||!same(domain.verifyingContract,KYBER_CONTRACT)||!same(message.maker,wallet)||!same(message.makerAsset,makerAsset)||!same(message.takerAsset,takerAsset)
   ||message.makingAmount!==input.makingAmount||message.takingAmount!==input.takingAmount||!same(message.allowedSender,ZERO)||!payout)throw Error('Order provider returned a different order');
  const feeTransaction=fee===0n?null:nativeIn?{to:receiver,data:'0x',value:String(fee)}:{to:makerAsset,data:encodeFunctionData({abi,functionName:'transfer',args:[receiver,fee]}),value:'0'};
  const id=store({chain:KYBER_CHAIN,wallet,typedData,body,input});
  return {id,chain:KYBER_CHAIN,provider:'KyberSwap',typedData,steps,feeTransaction,feeBps:Number(FEE_BPS),expiresAt:input.expiresAt,minimumReceive:input.takingAmount};
 }

 async function submit(record,signature){
  if(typeof signature!=='string'||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error('Invalid order signature');
  const {EIP712Domain:_,...types}=record.typedData.types;
  if(!await verifyTypedData({...record.typedData,types,address:record.wallet,signature}))throw Error('Order signer does not match your wallet');
  if(!record.task)record.task=(async()=>{
   const data=await api('/write/api/v1/orders',{...record.body,salt:record.typedData.message.salt,signature});
   const orderId=data?.id??data?.orderId;
   if(orderId==null)throw Error('Order confirmation unavailable. Check Open Orders before retrying.');
   return {orderHash:String(orderId),status:'Open'};
  })();
  return record.task;
 }

 const page=(wallet,history,number)=>api('/read-ks/api/v1/orders?'+new URLSearchParams({chainId:KYBER_CHAIN,maker:wallet,status:history?'closed':'active',page:String(number),pageSize:'50'}));
 const label={open:'Open',partially_filled:'Partially Filled',cancelling:'Cancelling',filled:'Filled',cancelled:'Cancelled',expired:'Expired'};
 async function orders({wallet,history=false,cursor='',token=''}){
  const number=Math.max(1,Number(cursor)||1),data=await page(wallet,history,number);
  const list=(data.orders||[]).filter(o=>!token||same(o.makerAsset,token)||same(o.takerAsset,token));
  return {orders:list.map(o=>({id:String(o.id),inputMint:o.makerAsset,outputMint:o.takerAsset,makingAmount:o.makingAmount,takingAmount:o.takingAmount,remainingAmount:String(BigInt(o.makingAmount)-BigInt(o.filledMakingAmount||'0')),createdAt:String(o.createdAt),status:label[o.status]||o.status,canCancel:!history&&o.status!=='cancelling'})),nextCursor:data.pagination?.hasMore?String(number+1):null};
 }

 // On-chain cancel: it takes effect immediately, unlike Kyber's gasless one.
 async function cancel({wallet,orderHash}){
  if(!/^\d{1,15}$/.test(orderHash||''))throw Error('Invalid order');
  let found;
  for(let number=1;number<=5&&!found;number++){const data=await page(wallet,false,number);found=(data.orders||[]).find(o=>String(o.id)===orderHash);if(!data.pagination?.hasMore)break;}
  if(!found)throw Error('Order is not an active order for this wallet');
  if(!same(found.contractAddress,KYBER_CONTRACT))throw Error('Order details unavailable');
  const data=await api('/read-ks/api/v1/encode/cancel-batch-orders',{orderIds:[Number(orderHash)]});
  if(!/^0x[0-9a-f]+$/i.test(data?.encodedData||''))throw Error('Invalid cancellation response');
  return {chain:KYBER_CHAIN,transaction:{to:KYBER_CONTRACT,data:data.encodedData,value:'0'}};
 }

 return {configured,prepare,submit,orders,cancel};
}
