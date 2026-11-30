import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {decodeFunctionData,erc20Abi} from 'viem';
import {createLimitService} from './spot-limit-service.mjs';
import {KYBER_CONTRACT} from './spot-limit-kyber.mjs';

const maker=privateKeyToAccount(generatePrivateKey()),treasury=privateKeyToAccount(generatePrivateKey()).address;
const env={MOPAO_LIMIT_BSC_RECIPIENT:treasury};
const USDC='0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65',WHYPE='0xba876237b0f021a6c6d852d6c26e107997cc5e81',NATIVE='0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const input=()=>({chain:'99901',wallet:maker.address,from:USDC,to:WHYPE,makingAmount:'1000000',takingAmount:'1000000000000000000',expiresAt:Math.floor(Date.now()/1000)+3600});
const types={EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}],
 Order:[{name:'salt',type:'uint256'},{name:'maker',type:'address'},{name:'receiver',type:'address'},{name:'makerAsset',type:'address'},{name:'takerAsset',type:'address'},{name:'allowedSender',type:'address'},{name:'makingAmount',type:'uint256'},{name:'takingAmount',type:'uint256'},{name:'interaction',type:'bytes'}]};
const ok=data=>Response.json({code:0,message:'Succeeded',data});

function mock(tamper={}){
 const posted=[];
 const fetcher=async(url,options={})=>{
  if(url.includes('active-making-amount'))return ok({activeMakingAmount:'0'});
  if(url.endsWith('sign-message')){const body=JSON.parse(options.body);return ok({types,primaryType:'Order',domain:{name:'Kyber DSLO Protocol',version:'1',chainId:99901,verifyingContract:KYBER_CONTRACT},
   message:{salt:'7',maker:body.maker,receiver:body.maker,makerAsset:body.makerAsset,takerAsset:body.takerAsset,allowedSender:'0x0000000000000000000000000000000000000000',makingAmount:body.makingAmount,takingAmount:body.takingAmount,interaction:'0x',...tamper}});}
  if(url.endsWith('/write/api/v1/orders')){posted.push(JSON.parse(options.body));return ok({id:42});}
  if(url.includes('/read-ks/api/v1/orders?'))return ok({orders:[{id:42,makerAsset:USDC,takerAsset:WHYPE,makingAmount:'1000000',takingAmount:'5',filledMakingAmount:'400000',status:'partially_filled',createdAt:1,contractAddress:KYBER_CONTRACT}],pagination:{hasMore:false}});
  if(url.includes('cancel-batch-orders'))return ok({encodedData:'0xabcdef'});
  return Response.json({result:'0x0'});
 };
 return {posted,fetcher};
}
const service=m=>createLimitService({env,fetcher:m.fetcher,riskCheck:async()=>{}});

test('Elysium order carries a 0.6% fee transfer to the Mopao receiver and submits the signed order once',async()=>{
 const m=mock(),s=service(m),p=await s.prepare(input());
 assert.equal(p.provider,'KyberSwap');
 assert.deepEqual(p.steps.map(step=>step.label),['Approve Token']);
 const fee=decodeFunctionData({abi:erc20Abi,data:p.feeTransaction.data});
 assert.equal(p.feeTransaction.to,USDC);assert.deepEqual(fee.args,[treasury,6000n]);
 const {EIP712Domain,...signTypes}=p.typedData.types;
 const signature=await maker.signTypedData({...p.typedData,types:signTypes});
 const [a,b]=await Promise.all([s.submit({id:p.id,signature}),s.submit({id:p.id,signature})]);
 assert.equal(a.orderHash,'42');assert.equal(b.orderHash,'42');assert.equal(m.posted.length,1);assert.equal(m.posted[0].salt,'7');
});

test('Elysium native HYPE wraps first and pays the fee in HYPE',async()=>{
 const p=await service(mock()).prepare({...input(),from:NATIVE,to:USDC,makingAmount:'1000000000000000000'});
 assert.deepEqual(p.steps.map(step=>step.label),['Wrap HYPE','Approve Token']);
 assert.deepEqual(p.feeTransaction,{to:treasury,data:'0x',value:'6000000000000000'});
});

test('Elysium rejects a provider order that differs from the request',async()=>{
 for(const tamper of [{receiver:treasury},{takingAmount:'1'},{makerAsset:WHYPE}])
  await assert.rejects(service(mock(tamper)).prepare(input()),/different order/);
});

test('Elysium lists remaining size and cancels only an owned active order on-chain',async()=>{
 const s=service(mock()),list=await s.orders({chain:'99901',wallet:maker.address});
 assert.equal(list.orders[0].remainingAmount,'600000');assert.equal(list.orders[0].status,'Partially Filled');
 const cancel=await s.cancel({chain:'99901',wallet:maker.address,orderHash:'42'});
 assert.deepEqual(cancel.transaction,{to:KYBER_CONTRACT,data:'0xabcdef',value:'0'});
 await assert.rejects(s.cancel({chain:'99901',wallet:maker.address,orderHash:'43'}),/not an active order/);
});
