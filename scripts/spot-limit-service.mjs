import {randomUUID,createPublicKey,createHash,verify} from 'node:crypto';
import {createRequire} from 'node:module';
import {encodeFunctionData,verifyTypedData} from 'viem';
import {getLimitOrderContract} from '@1inch/limit-order-sdk';
import {buildEvmLimitOrder,LIMIT_FEE_BPS} from './spot-limit-order.mjs';
import {assertMarketTradable} from './market-risk.mjs';
import {EVM_CHAINS} from '../shared/chains.mjs';
import {createKyberLimit,KYBER_CHAIN} from './spot-limit-kyber.mjs';
const requireWeb=createRequire(new URL('../web/package.json',import.meta.url));
const requireServer=createRequire(import.meta.url);
const {PublicKey,VersionedTransaction,Connection,TransactionMessage}=requireServer('@solana/web3.js');
const bs58=requireWeb('bs58').default;
// 1inch Orderbook chains. One EVM fee receiver serves all of them.
// Keep in step with EVM_LIMIT_CHAINS in web/src/lib/limit-orders.ts. Elysium has no 1inch orderbook, so it goes to KyberSwap.
const EVM_LIMIT=['56','1','8453','4663'];
const NATIVE='0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',SOL='So11111111111111111111111111111111111111112';
const referralProgram=new PublicKey('REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3');
const triggerProject='45ruCyfdRkWpRNGEqWzjCiXRHkZs8WXCLQ67Pnpye7Hp';
const valid=(chain,a)=>typeof a==='string'&&(EVM_LIMIT.includes(chain)||chain===KYBER_CHAIN?/^0x[0-9a-f]{40}$/i:/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(a);
const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const approveAbi=[{type:'function',name:'approve',inputs:[{name:'spender',type:'address'},{name:'amount',type:'uint256'}],outputs:[{type:'bool'}],stateMutability:'nonpayable'}];
const cancelAbi=[{type:'function',name:'cancelOrder',inputs:[{name:'makerTraits',type:'uint256'},{name:'orderHash',type:'bytes32'}],outputs:[],stateMutability:'nonpayable'}];
export function createLimitService({env=process.env,fetcher=fetch,riskCheck=assertMarketTradable,clock=Date.now,connectionFactory=url=>new Connection(url)}={}){
 const prepared=new Map();
 const store=record=>{for(const [id,v]of prepared)if(v.expiresAt<clock())prepared.delete(id);if(prepared.size>=500)throw Error('Limit order service is busy');const id=randomUUID();prepared.set(id,{...record,expiresAt:clock()+240000});return id;};
 async function json(url,options={}){const r=await fetcher(url,{...options,signal:AbortSignal.timeout(18000)});const text=await r.text();let body;try{body=text?JSON.parse(text):{};}catch{throw Error('Order provider returned an invalid response');}if(!r.ok||body?.error)throw Error(String(body.description||body.message||body.error?.message||body.error||'Order provider unavailable').slice(0,240));return body;}
 const inch=(chain,path,options={})=>{if(!env.ONEINCH_API_KEY)throw Error('Limit orders are not configured');return json('https://api.1inch.com/orderbook/v4.1/'+chain+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.ONEINCH_API_KEY}});};
 const jup=(path,options={})=>{if(!env.JUPITER_API_KEY)throw Error('Solana limit orders are not configured');return json('https://api.jup.ag/trigger/v1/'+path,{...options,headers:{'Content-Type':'application/json','x-api-key':env.JUPITER_API_KEY}});};
 // Elysium's public endpoints refuse some callers, so try the next one before giving up.
 const rpcUrls=chain=>[EVM_CHAINS[chain].rpc(env),...(chain===KYBER_CHAIN?['https://elysium-rpc.publicnode.com','https://elysium.drpc.org']:[])];
 async function rpc(chain,method,params){
  for(const url of rpcUrls(chain)){
   try{const d=await json(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});if(d.result!=null)return d.result;}
   catch(error){console.warn('[limit] rpc failed',chain,new URL(url).host,error.message);}
  }
  throw Error(EVM_CHAINS[chain].name+' network unavailable');
 }
 const ethCall=(chain,to,data)=>rpc(chain,'eth_call',[{to,data},'latest']);
 const kyber=createKyberLimit({env,json,ethCall,store});
 function checkWallet(chain,wallet){if(![...EVM_LIMIT,KYBER_CHAIN,'501'].includes(chain)||!valid(chain,wallet))throw Error('Invalid order wallet');}
 function validate(input){checkWallet(input.chain,input.wallet);if(![input.from,input.to].every(a=>valid(input.chain,a))||input.from===input.to)throw Error('Invalid order assets');for(const amount of[input.makingAmount,input.takingAmount])if(typeof amount!=='string'||!/^\d{1,78}$/.test(amount)||BigInt(amount)<=0n||BigInt(amount)>=2n**256n)throw Error('Invalid order amount');const expiry=Number(input.expiresAt);if(!Number.isSafeInteger(expiry)||expiry<=clock()/1000+30||expiry>clock()/1000+30*86400)throw Error('Invalid order expiry');}
 function status(){return {...Object.fromEntries(EVM_LIMIT.map(chain=>[chain,{configured:Boolean(env.ONEINCH_API_KEY&&env.MOPAO_LIMIT_BSC_RECIPIENT),provider:'1inch'}])),[KYBER_CHAIN]:{configured:kyber.configured(),provider:'KyberSwap'},'501':{configured:Boolean(env.JUPITER_API_KEY&&env.JUPITER_TRIGGER_REFERRAL_ACCOUNT&&env.MOPAO_SOLANA_FEE_RECIPIENT),provider:'Jupiter Trigger'},feeBps:LIMIT_FEE_BPS};}
 async function prepare(input){
  validate(input);const {chain,wallet}=input;
  await Promise.all([input.from,input.to].filter(a=>a!==NATIVE).map(a=>riskCheck(chain,a)));
  if(chain===KYBER_CHAIN)return kyber.prepare(input);
  if(EVM_LIMIT.includes(chain)){
   const {wrapped,native}=EVM_CHAINS[chain],from=same(input.from,NATIVE)?wrapped:input.from,to=same(input.to,NATIVE)?wrapped:input.to;
   if(same(from,to))throw Error('Choose different assets');
   const spender=getLimitOrderContract(Number(chain)),steps=[];
   if(same(input.from,NATIVE)){
    const held=BigInt(await ethCall(chain,wrapped,'0x70a08231'+wallet.slice(2).padStart(64,'0'))),needed=BigInt(input.makingAmount)-held;
    if(needed>0n)steps.push({label:'Wrap '+native,transaction:{to:wrapped,data:'0xd0e30db0',value:String(needed)}});
   }
   const allowance=BigInt(await ethCall(chain,from,'0xdd62ed3e'+wallet.slice(2).padStart(64,'0')+spender.slice(2).padStart(64,'0')));
   if(allowance<BigInt(input.makingAmount)){
    if(allowance>0n)steps.push({label:'Reset Token Approval',transaction:{to:from,data:encodeFunctionData({abi:approveAbi,functionName:'approve',args:[spender,0n]}),value:'0'}});
    steps.push({label:'Approve Token',transaction:{to:from,data:encodeFunctionData({abi:approveAbi,functionName:'approve',args:[spender,BigInt(input.makingAmount)]}),value:'0'}});
   }
   const feeInfo=await inch(chain,'/fee-info?'+new URLSearchParams({makerAsset:from,takerAsset:to,makerAmount:input.makingAmount,takerAmount:input.takingAmount}));
   const order=buildEvmLimitOrder({...input,maker:wallet,makerAsset:from,takerAsset:to,unwrapNative:same(input.to,NATIVE)},feeInfo,env);
   const typedData=order.getTypedData(Number(chain)),hash=order.getOrderHash(Number(chain));
   const id=store({chain,wallet,order,typedData,hash,input});
   return {id,chain,provider:'1inch',typedData,steps,orderHash:hash,feeBps:LIMIT_FEE_BPS,expiresAt:input.expiresAt,minimumReceive:input.takingAmount};
  }
  const connection=connectionFactory(env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com');
  const referral=new PublicKey(env.JUPITER_TRIGGER_REFERRAL_ACCOUNT||''),account=await connection.getAccountInfo(referral,'confirmed');
  const referralData=Buffer.from(account?.data||[]);
  const discriminator=createHash('sha256').update('account:ReferralAccount').digest().subarray(0,8);
  if(!account||!account.owner.equals(referralProgram)||referralData.length<72||!referralData.subarray(0,8).equals(discriminator)||new PublicKey(referralData.subarray(8,40)).toBase58()!==env.MOPAO_SOLANA_FEE_RECIPIENT||new PublicKey(referralData.subarray(40,72)).toBase58()!==triggerProject)throw Error('Trigger referral receiver does not match the configured wallet');
  const outputMint=new PublicKey(input.to),[feeAccount]=PublicKey.findProgramAddressSync([Buffer.from('referral_ata'),referral.toBuffer(),outputMint.toBuffer()],referralProgram);
  if(!await connection.getAccountInfo(feeAccount,'confirmed')){
   const {ReferralProvider}=await import('@jup-ag/referral-sdk');
   const provider=new ReferralProvider(connection);
   const {tx}=await provider.initializeReferralTokenAccount({payerPubKey:new PublicKey(wallet),referralAccountPubKey:referral,mint:outputMint});
   const block=await connection.getLatestBlockhash('confirmed');
   const transaction=new VersionedTransaction(new TransactionMessage({payerKey:new PublicKey(wallet),recentBlockhash:block.blockhash,instructions:tx.instructions}).compileToV0Message());
   const encoded=Buffer.from(transaction.serialize()).toString('base64'),id=store({chain,wallet,transaction:encoded,action:'setup'});
   return {id,chain,provider:'Jupiter Trigger',setup:true,transaction:encoded,feeBps:LIMIT_FEE_BPS};
  }
  const result=await jup('createOrder',{method:'POST',body:JSON.stringify({inputMint:input.from,outputMint:input.to,maker:wallet,payer:wallet,params:{makingAmount:input.makingAmount,takingAmount:input.takingAmount,expiredAt:String(input.expiresAt),feeBps:String(LIMIT_FEE_BPS)},computeUnitPrice:'auto',feeAccount:feeAccount.toBase58(),wrapAndUnwrapSol:true})});
  if(!result.transaction||!result.requestId||!result.order)throw Error('Invalid Trigger order response');
  const id=store({chain,wallet,transaction:result.transaction,requestId:result.requestId,orderKey:result.order,action:'create'});
  return {id,chain,provider:'Jupiter Trigger',transaction:result.transaction,orderHash:result.order,feeBps:LIMIT_FEE_BPS,expiresAt:input.expiresAt,minimumReceive:input.takingAmount};
 }
 async function submit({id,signature,signedTransaction}){
  const record=prepared.get(id);if(!record||record.expiresAt<=clock())throw Error('Order review expired. Review again');
  if(record.chain===KYBER_CHAIN)return kyber.submit(record,signature);
  if(EVM_LIMIT.includes(record.chain)){
   if(typeof signature!=='string'||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error('Invalid order signature');
   if(!await verifyTypedData({...record.typedData,address:record.wallet,signature}))throw Error('Order signer does not match your wallet');
   if(!record.task)record.task=(async()=>{await inch(record.chain,'/',{method:'POST',body:JSON.stringify({orderHash:record.hash,signature,data:{...record.order.build(),extension:record.order.extension.encode()}})});return {orderHash:record.hash,status:'Open'};})();
   return record.task;
  }
  if(typeof signedTransaction!=='string'||signedTransaction.length>20000)throw Error('Invalid signed order');
  const signed=VersionedTransaction.deserialize(Buffer.from(signedTransaction,'base64')),original=VersionedTransaction.deserialize(Buffer.from(record.transaction,'base64'));
  const message=Buffer.from(signed.message.serialize());if(!message.equals(Buffer.from(original.message.serialize())))throw Error('Signed transaction differs from the reviewed order');
  const signer=signed.message.staticAccountKeys.slice(0,signed.message.header.numRequiredSignatures).findIndex(a=>a.toBase58()===record.wallet);
  const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),bs58.decode(record.wallet)]),format:'der',type:'spki'});
  if(signer<0||!verify(null,message,key,signed.signatures[signer]))throw Error('Invalid wallet signature');
  if(!record.task)record.task=(async()=>{
   if(record.action==='setup'){
    const c=connectionFactory(env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com');const signature=await c.sendRawTransaction(Buffer.from(signedTransaction,'base64'),{skipPreflight:false,maxRetries:2});
    return {signature,status:'Fee Account Setup',setup:true};
   }
   const result=await jup('execute',{method:'POST',body:JSON.stringify({signedTransaction,requestId:record.requestId})});if(!result.signature||result.status==='Failed')throw Error('Order transaction failed. Check wallet activity before retrying');return {signature:result.signature,orderHash:record.orderKey,status:record.action==='cancel'?'Cancellation Submitted':'Order Submitted'};
  })();return record.task;
 }
 async function orders({chain,wallet,history=false,cursor='',token=''}){
  checkWallet(chain,wallet);if(cursor.length>1000)throw Error('Invalid order cursor');
  if(chain===KYBER_CHAIN)return kyber.orders({wallet,history,cursor,token});
  if(EVM_LIMIT.includes(chain)){
   const r=await inch(chain,'/address/'+wallet+'?'+new URLSearchParams({limit:'50',statuses:history?'3':'1,2',...(cursor?{cursor}:{}),sortBy:'createDateTime'}));
   const list=Array.isArray(r)?r:r.items||r.data||[];
   return {orders:list.filter(o=>!token||[o.data?.makerAsset,o.data?.takerAsset].some(a=>same(a,token))).map(o=>({id:o.orderHash,inputMint:o.data?.makerAsset,outputMint:o.data?.takerAsset,makingAmount:o.data?.makingAmount,takingAmount:o.data?.takingAmount,remainingAmount:o.remainingMakerAmount,createdAt:o.createDateTime,status:history?(BigInt(o.remainingMakerAmount||'0')===0n?'Filled / Closed':'Closed'):o.orderInvalidReason?.length?'Pending':'Open',canCancel:!history})),nextCursor:(r.meta?.hasMore??list.length>=50)?r.meta?.nextCursor||r.nextCursor||null:null};
  }
  const r=await jup('getTriggerOrders?'+new URLSearchParams({user:wallet,orderStatus:history?'history':'active',page:cursor||'1'}));
  return {orders:(r.orders||[]).filter(o=>!token||o.inputMint===token||o.outputMint===token).map(o=>({id:o.orderKey||o.orderPubkey||o.order,inputMint:o.inputMint,outputMint:o.outputMint,makingAmount:o.makingAmount,takingAmount:o.takingAmount,remainingAmount:o.remainingMakingAmount,createdAt:o.createdAt,status:o.status||o.orderStatus||(history?'Closed':'Open'),canCancel:!history})),nextCursor:r.hasMoreData?String(Number(cursor||1)+1):null};
 }
 async function cancel({chain,wallet,orderHash,cursor=''}){
  checkWallet(chain,wallet);
  if(chain===KYBER_CHAIN)return kyber.cancel({wallet,orderHash});
  if(EVM_LIMIT.includes(chain)){
   if(!/^0x[0-9a-f]{64}$/i.test(orderHash||''))throw Error('Invalid order');
   const order=await inch(chain,'/order/'+orderHash);if(!same(order.data?.maker,wallet))throw Error('Order belongs to another wallet');
   if(!/^\d+$/.test(order.data?.makerTraits||''))throw Error('Order details unavailable');
   return {chain,transaction:{to:getLimitOrderContract(Number(chain)),data:encodeFunctionData({abi:cancelAbi,functionName:'cancelOrder',args:[BigInt(order.data.makerTraits),orderHash]}),value:'0'}};
  }
  if(!valid('501',orderHash))throw Error('Invalid order');
  const found=await orders({chain,wallet,cursor});if(!found.orders.some(o=>o.id===orderHash))throw Error('Order is not an active order for this wallet');
  const result=await jup('cancelOrder',{method:'POST',body:JSON.stringify({maker:wallet,order:orderHash,computeUnitPrice:'auto'})});
  if(!result.transaction||!result.requestId)throw Error('Invalid cancellation response');
  const id=store({chain,wallet,transaction:result.transaction,requestId:result.requestId,orderKey:orderHash,action:'cancel'});return {id,chain,transaction:result.transaction};
 }
 return {status,prepare,submit,orders,cancel};
}
export const limitService=createLimitService();
