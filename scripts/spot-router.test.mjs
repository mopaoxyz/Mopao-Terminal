import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {createSpotRouter, selectSpotQuote, validateSpotInput, routerAvailability} from './spot-router.mjs';
const requireWeb=createRequire(new URL('../web/package.json',import.meta.url));
const {Keypair,TransactionMessage,VersionedTransaction,SystemProgram}=requireWeb('@solana/web3.js');
const bs58=requireWeb('bs58').default;
const evm='0x'+'a'.repeat(40),recipient='0x'+'b'.repeat(40),native='0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',contract='0x'+'c'.repeat(40);
const SOL='So11111111111111111111111111111111111111112',USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const env={MOPAO_BSC_FEE_RECIPIENT:recipient,MOPAO_TRADE_FEE_BPS:'50',ZEROX_API_KEY:'test',OKX_API_KEY:'test',OKX_SECRET_KEY:'test',OKX_API_PASSPHRASE:'test'};
const input={chain:'56',from:native,to:evm,amount:'1000000000000000000',wallet:evm,slippage:'1',maxPriceImpact:'10'};
const response=body=>({ok:true,json:async()=>body});
function evmFetcher({badFee=false,failOKX=false,allowance=false}={}){
 const calls=[];
 const fetcher=async(url,opts={})=>{
  calls.push({url,opts});
  if(url.includes('basic-info'))return response({code:'0',data:[{tokenContractAddress:evm,decimal:'6',tokenSymbol:'TEST'}]});
  if(url.includes('price-info'))return response({code:'0',data:[{tokenContractAddress:evm,price:'1'},{tokenContractAddress:'0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',price:'100'}]});
  if(url.includes('api.0x.org'))return response({liquidityAvailable:true,sellToken:input.from,buyToken:evm,sellAmount:input.amount,buyAmount:'101000000',minBuyAmount:'99990000',fees:{integratorFee:badFee?null:{token:input.from,amount:(BigInt(input.amount)*50n/10000n).toString()}},totalNetworkFee:'20000000000000000',transaction:{to:contract,data:'0x1234',value:'0'},issues:{allowance:allowance?{spender:'0x0000000000001ff3684f28c67538d4d072c22734',actual:'0'}:null}});
  if(url.includes('/aggregator/swap?')){
   if(failOKX)throw Error('Provider down');
   return response({code:'0',data:[{routerResult:{fromToken:{tokenContractAddress:input.from},toToken:{tokenContractAddress:evm},fromTokenAmount:input.amount,toTokenAmount:'100000000',priceImpactPercent:'0.1',tradeFee:'0.1'},tx:{to:contract,from:evm,data:'0x1234',value:'0',minReceiveAmount:'99000000'}}]});
  }
  throw Error('Unexpected request');
 };
 return {fetcher,calls};
}
test('compares after fee-inclusive output and known gas, without modifying quotes',()=>{
 const quotes=[{provider:'A',outRaw:'101000000',outputDecimals:6,gasUsd:5},{provider:'B',outRaw:'100000000',outputDecimals:6,gasUsd:.1}];
 assert.equal(selectSpotQuote(quotes,{output:1}).provider,'B');assert.equal(quotes[0].provider,'A');
 assert.equal(selectSpotQuote(quotes,{output:1}).comparisonBasis,'net-after-estimated-gas');
});
test('unknown gas is not called a best-net comparison; large raw integers retain precision',()=>{
 const q=selectSpotQuote([{provider:'A',outRaw:'9007199254740993000',outputDecimals:18,gasUsd:null},{provider:'B',outRaw:'9007199254740993001',outputDecimals:18,gasUsd:null}]);
 assert.equal(q.provider,'B');assert.equal(q.comparisonBasis,'quoted-output');
});
test('invalid units, network, wallet and identical pair are rejected before providers',()=>{
 for(const change of [{amount:'0'},{amount:'1.1'},{chain:'137'},{wallet:'nope'},{to:native},{slippage:'16'}])assert.throws(()=>validateSpotInput({...input,...change}));
});
test('unconfigured providers are reported honestly',()=>{
 const state=routerAvailability({});assert.equal(state['56'].some(p=>p.configured),false);assert.equal(state['501'].some(p=>p.configured),false);
});
test('BSC quotes compare 0x and OKX with the same recipient and 50bps',async()=>{
 const {fetcher,calls}=evmFetcher();const router=createSpotRouter({riskCheck:async()=>{},env,fetcher});const q=await router.quote(input);
 assert.equal(q.provider,'OKX');assert.equal(q.feePercent,.5);assert.equal(q.compared.length,2);
 const z=new URL(calls.find(c=>c.url.includes('api.0x.org')).url);
 assert.equal(z.searchParams.get('swapFeeBps'),'50');assert.equal(z.searchParams.get('swapFeeRecipient'),recipient);
 const o=new URL(calls.find(c=>c.url.includes('/aggregator/swap?')).url);
 assert.equal(o.searchParams.get('feePercent'),'0.5');assert.equal(o.searchParams.get('fromTokenReferrerWalletAddress'),recipient);
 assert.equal(q.rate.amountOut,'100');assert.equal(q.rate.minAmountOut,'99');
});
test('missing integrator fee excludes 0x and provider failure falls back independently',async()=>{
 const q=await createSpotRouter({riskCheck:async()=>{},env,fetcher:evmFetcher({badFee:true}).fetcher}).quote(input);assert.equal(q.provider,'OKX');assert.deepEqual(q.unavailableProviders,['0x']);
 const q2=await createSpotRouter({riskCheck:async()=>{},env,fetcher:evmFetcher({failOKX:true}).fetcher}).quote(input);assert.equal(q2.provider,'0x');
 await assert.rejects(createSpotRouter({riskCheck:async()=>{},env,fetcher:evmFetcher({badFee:true,failOKX:true}).fetcher}).quote(input),/0x: .*fee.*; OKX: /); // refused, naming why each router failed
});
async function solSetup({wrongOwner=false,missingFee=false}={}){
 const wallet=await Keypair.generate(),beneficiary=(await Keypair.generate()).publicKey.toBase58(),referral=(await Keypair.generate()).publicKey.toBase58();
 const unsigned=new VersionedTransaction(new TransactionMessage({payerKey:wallet.publicKey,recentBlockhash:'11111111111111111111111111111111',instructions:[SystemProgram.transfer({fromPubkey:wallet.publicKey,toPubkey:wallet.publicKey,lamports:0})]}).compileToV0Message());
 const data=Buffer.concat([createHash('sha256').update('account:ReferralAccount').digest().subarray(0,8),bs58.decode(wrongOwner?referral:beneficiary),bs58.decode('DkiqsTrw1u1bYFumumC7sCG2S8K25qc2vemJFHyW2wJc')]);
 const solEnv={JUPITER_API_KEY:'test',JUPITER_REFERRAL_ACCOUNT:referral,MOPAO_SOLANA_FEE_RECIPIENT:beneficiary,MOPAO_TRADE_FEE_BPS:'50',OKX_API_KEY:'test',OKX_SECRET_KEY:'test',OKX_API_PASSPHRASE:'test'};
 let executed=0,now=100000;
 const fetcher=async(url,opts={})=>{
  if(url.includes('basic-info'))return response({code:'0',data:[{tokenContractAddress:USDC,decimal:'6',tokenSymbol:'USDC'}]});
  if(url.includes('price-info'))return response({code:'0',data:[{tokenContractAddress:USDC,price:'1'},{tokenContractAddress:SOL,price:'160'}]});
  if(url.includes('/aggregator/swap?'))throw Error('OKX temporarily unavailable');
  if(url.includes('/swap/v2/order?'))return response({transaction:Buffer.from(unsigned.serialize()).toString('base64'),requestId:'test-order',taker:wallet.publicKey.toBase58(),inputMint:SOL,outputMint:USDC,inAmount:'100000000',outAmount:'16000000',otherAmountThreshold:'15840000',referralAccount:missingFee?null:referral,feeBps:50,platformFee:{feeBps:50},feeMint:SOL,slippageBps:100,priceImpact:.1,signatureFeeLamports:5000,signatureFeePayer:wallet.publicKey.toBase58(),prioritizationFeeLamports:1000,prioritizationFeePayer:wallet.publicKey.toBase58(),rentFeeLamports:0,rentFeePayer:wallet.publicKey.toBase58()});
  if(url.includes('/swap/v2/execute')){executed++;return response({signature:'test-signature',status:'Success'});}
  const rpc=JSON.parse(opts.body);
  if(rpc.method==='getAccountInfo')return response({result:{value:{owner:'REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3',data:[data.toString('base64'),'base64']}}});
  if(rpc.method==='getTokenAccountsByOwner')return response({result:{value:[{account:{owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{info:{mint:SOL,owner:referral}}}}}]}});
  throw Error('Unexpected request');
 };
 const router=createSpotRouter({riskCheck:async()=>{},env:solEnv,fetcher,clock:()=>now});
 const request={chain:'501',from:SOL,to:USDC,wallet:wallet.publicKey.toBase58(),amount:'100000000',slippage:'1'};
 return {router,request,wallet,executed:()=>executed,expire:()=>now+=30000};
}
test('Jupiter validates referral beneficiary and rejects silent fee fallback',async()=>{
 for(const opts of [{wrongOwner:true},{missingFee:true}]){const s=await solSetup(opts);await assert.rejects(s.router.quote(s.request),/Jupiter: .*; OKX: /);assert.equal(s.executed(),0);}
});
test('Jupiter execute requires exact reviewed message and genuine user signature, and is idempotent',async()=>{
 const s=await solSetup(),q=await s.router.quote(s.request);
 assert.equal(q.execution,'jupiter');assert.equal(q.jupiterRequestId,undefined);assert.equal(q.feePercent,.5);
 const signed=VersionedTransaction.deserialize(Buffer.from(q.transaction,'base64'));
 await assert.rejects(s.router.execute({id:q.id,signedTransaction:q.transaction}),/signature/);
 await signed.sign([s.wallet]);const encoded=Buffer.from(signed.serialize()).toString('base64');
 const results=await Promise.all([s.router.execute({id:q.id,signedTransaction:encoded}),s.router.execute({id:q.id,signedTransaction:encoded})]);
 assert.equal(results[0].signature,'test-signature');assert.equal(s.executed(),1);
 const changed=VersionedTransaction.deserialize(Buffer.from(encoded,'base64'));changed.message.recentBlockhash=s.wallet.publicKey.toBase58();await changed.sign([s.wallet]);
 await assert.rejects(s.router.execute({id:q.id,signedTransaction:Buffer.from(changed.serialize()).toString('base64')}),/does not match/);
 s.expire();await assert.rejects(s.router.execute({id:q.id,signedTransaction:encoded}),/expired/);
});

test('Spot rejects blocked or unverified assets before requesting executable quotes', async()=>{
 for(const status of ['blocked','pending']){let fetched=false;const router=createSpotRouter({env,fetcher:async()=>{fetched=true;throw Error('Should not fetch');},riskCheck:async()=>{throw Error(status);}});await assert.rejects(router.quote(input),new RegExp(status));assert.equal(fetched,false);}
});

test('Solana prefers Jupiter within 0.5% of the best output even though its gas includes refundable rent', () => {
  const okx = {provider: 'OKX', outRaw: '1000000', minOutRaw: '990000', outputDecimals: 6, gasUsd: 0.0004};
  const near = selectSpotQuote([okx, {provider: 'Jupiter', outRaw: '999990', minOutRaw: '990000', outputDecimals: 6, gasUsd: 0.127}], {output: 1});
  assert.equal(near.provider, 'Jupiter');
  assert.equal(near.comparisonBasis, 'quoted-output');
  const far = selectSpotQuote([okx, {provider: 'Jupiter', outRaw: '990000', minOutRaw: '980000', outputDecimals: 6, gasUsd: 0.127}], {output: 1});
  assert.equal(far.provider, 'OKX');
});
