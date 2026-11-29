import test from 'node:test';

import assert from 'node:assert/strict';

import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';

import {createLimitService} from './spot-limit-service.mjs';

import {limitAmounts,targetLimitRate} from '../web/src/lib/limit-orders.ts';

const maker=privateKeyToAccount(generatePrivateKey()),other=privateKeyToAccount(generatePrivateKey());

const env={ONEINCH_API_KEY:'test-key',MOPAO_LIMIT_FEE_BPS:'60',MOPAO_LIMIT_BSC_RECIPIENT:other.address};

const input=()=>({chain:'56',wallet:maker.address,from:'0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',to:'0x55d398326f99059fF775485246999027B3197955',makingAmount:'1000000000000000000',takingAmount:'1000000000000000000000',expiresAt:Math.floor(Date.now()/1000)+3600});

const fees={protocolFeeReceiver:'0x90cbe4bdd538d6e9b379bff5fe72c3d67a521de5',extensionAddress:'0xc0dfdb9e7a392c3dbbe7c6fbe8fbc1789c9fe05e',feeBps:30,whitelistDiscountPercent:0,whitelist:{},source:'67c9e089'};

function mock(){const writes=[];const fetcher=async(url,options={})=>{if(url.includes('fee-info'))return Response.json(fees);if(url.includes('/order/'))return Response.json({data:{maker:maker.address,makerTraits:'0'}});if(url.includes('/address/'))return Response.json({items:[],meta:{hasMore:true,nextCursor:'next'}});if(url.includes('binance.org')){const i=JSON.parse(options.body);return Response.json({result:i.params[0].data.startsWith('0x70a08231')?'0x0':'0x'+(2n**255n).toString(16)});}writes.push(JSON.parse(options.body));return new Response(null,{status:201});};return {writes,fetcher};}

test('BSC unsigned order, exact signature submission and replay coalescing',async()=>{const m=mock(),service=createLimitService({env,fetcher:m.fetcher,riskCheck:async()=>{}});const p=await service.prepare(input());assert.equal(p.feeBps,60);assert.equal(p.steps.length,0);const signature=await maker.signTypedData(p.typedData);const [a,b]=await Promise.all([service.submit({id:p.id,signature}),service.submit({id:p.id,signature})]);assert.equal(a.orderHash,b.orderHash);assert.equal(m.writes.length,1);assert.ok(m.writes[0].data.extension.length>2);});

test('foreign signature, stale review and risk failures cannot submit orders',async()=>{const m=mock();let now=Date.now();const service=createLimitService({env,fetcher:m.fetcher,riskCheck:async()=>{},clock:()=>now});const p=await service.prepare(input());await assert.rejects(service.submit({id:p.id,signature:await other.signTypedData(p.typedData)}),/signer/);now+=241000;await assert.rejects(service.submit({id:p.id,signature:await maker.signTypedData(p.typedData)}),/expired/);assert.equal(m.writes.length,0);const denied=createLimitService({env,fetcher:m.fetcher,riskCheck:async()=>{throw Error('Risk blocked');}});await assert.rejects(denied.prepare(input()),/Risk blocked/);});

test('native BNB wrapping is explicit and cancellation uses protocol contract with owner check',async()=>{const m=mock(),service=createLimitService({env,fetcher:m.fetcher,riskCheck:async()=>{}});const p=await service.prepare({...input(),from:'0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'});assert.equal(p.steps[0].label,'Wrap BNB');assert.equal(p.steps[0].transaction.value,input().makingAmount);const tx=await service.cancel({chain:'56',wallet:maker.address,orderHash:'0x'+'a'.repeat(64)});assert.equal(tx.transaction.to,'0x111111125421ca6dc452d289314280a0f8842a65');await assert.rejects(service.cancel({chain:'56',wallet:other.address,orderHash:'0x'+'a'.repeat(64)}),/another wallet/);});

test('order history pagination and decimal target conversion are exact',async()=>{const m=mock(),service=createLimitService({env,fetcher:m.fetcher,riskCheck:async()=>{}});const list=await service.orders({chain:'56',wallet:maker.address});assert.equal(list.nextCursor,'next');assert.deepEqual(limitAmounts('buy','1','0.0000001',9,18),{makingAmount:'1000000000000000000',takingAmount:'10000000000000000'});assert.deepEqual(limitAmounts('sell','1.5','2',9,6),{makingAmount:'1500000000',takingAmount:'3000000'});assert.throws(()=>limitAmounts('buy','0','1',9,18));});

import {createHash} from 'node:crypto';

import {createRequire} from 'node:module';

const rw=createRequire(import.meta.url);

const {Keypair,PublicKey,VersionedTransaction,TransactionMessage,SystemProgram}=rw('@solana/web3.js');

const solMaker=await Keypair.generate(),solRecipient=await Keypair.generate(),solOther=await Keypair.generate();

const solEnv={JUPITER_API_KEY:'test-key',JUPITER_TRIGGER_REFERRAL_ACCOUNT:'5gyCskCPAUvH744bUxwDhh9oQ9U7rkKLpuoEPeLu7mar',MOPAO_SOLANA_FEE_RECIPIENT:solRecipient.publicKey.toBase58()};

const solInput=()=>({chain:'501',wallet:solMaker.publicKey.toBase58(),from:'So11111111111111111111111111111111111111112',to:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',makingAmount:'1000000000',takingAmount:'100000000',expiresAt:Math.floor(Date.now()/1000)+3600});

function solMock(wrongReceiver=false){

 const posted=[];const referralData=Buffer.concat([createHash('sha256').update('account:ReferralAccount').digest().subarray(0,8),(wrongReceiver?solOther:solRecipient).publicKey.toBuffer(),new PublicKey('45ruCyfdRkWpRNGEqWzjCiXRHkZs8WXCLQ67Pnpye7Hp').toBuffer()]);

 const connectionFactory=()=>({getAccountInfo:async key=>key.toBase58()===solEnv.JUPITER_TRIGGER_REFERRAL_ACCOUNT?{owner:new PublicKey('REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3'),data:new Uint8Array(referralData)}:{data:Buffer.alloc(165)}});

 const tx=new VersionedTransaction(new TransactionMessage({payerKey:solMaker.publicKey,recentBlockhash:solOther.publicKey.toBase58(),instructions:[SystemProgram.transfer({fromPubkey:solMaker.publicKey,toPubkey:solOther.publicKey,lamports:1})]}).compileToV0Message());

 const transaction=Buffer.from(tx.serialize()).toString('base64');

 const fetcher=async(url,options={})=>{if(url.includes('createOrder')){const body=JSON.parse(options.body);posted.push(body);return Response.json({transaction,requestId:'request',order:solOther.publicKey.toBase58()});}if(url.includes('getTriggerOrders'))return Response.json({orders:[{orderKey:solOther.publicKey.toBase58(),inputMint:solInput().from,outputMint:solInput().to,makingAmount:'1000000000',takingAmount:'100000000',status:'Active'}]});if(url.includes('cancelOrder'))return Response.json({transaction,requestId:'cancel'});if(url.includes('execute')){posted.push(JSON.parse(options.body));return Response.json({signature:'test-signature',status:'Success'});}throw Error('Unexpected test call');};

 return {connectionFactory,fetcher,posted};

}

test('Solana Trigger fee uses correct referral, signer and exact reviewed message; submit is idempotent',async()=>{

 const m=solMock();const service=createLimitService({env:solEnv,...m,riskCheck:async()=>{}});const p=await service.prepare(solInput());assert.equal(m.posted[0].params.feeBps,'60');assert.ok(m.posted[0].feeAccount);assert.equal(p.feeBps,60);

 const tampered=VersionedTransaction.deserialize(Buffer.from(p.transaction,'base64'));tampered.message.recentBlockhash=(await Keypair.generate()).publicKey.toBase58();await tampered.sign([solMaker]);await assert.rejects(service.submit({id:p.id,signedTransaction:Buffer.from(tampered.serialize()).toString('base64')}),/differs/);

 const tx=VersionedTransaction.deserialize(Buffer.from(p.transaction,'base64'));await assert.rejects(service.submit({id:p.id,signedTransaction:Buffer.from(tx.serialize()).toString('base64')}),/signature/);await tx.sign([solMaker]);const signedTransaction=Buffer.from(tx.serialize()).toString('base64');const a=await service.submit({id:p.id,signedTransaction});const b=await service.submit({id:p.id,signedTransaction});assert.equal(a.signature,b.signature);assert.equal(m.posted.length,2);

});

test('Solana rejects wrong fee beneficiary; cancel only builds a signed-user action for an owned active order',async()=>{

 const wrong=solMock(true);await assert.rejects(createLimitService({env:solEnv,...wrong,riskCheck:async()=>{}}).prepare(solInput()),/referral receiver/);

 const m=solMock(),service=createLimitService({env:solEnv,...m,riskCheck:async()=>{}});await assert.rejects(service.cancel({chain:'501',wallet:solMaker.publicKey.toBase58(),orderHash:(await Keypair.generate()).publicKey.toBase58()}),/not an active/);const p=await service.cancel({chain:'501',wallet:solMaker.publicKey.toBase58(),orderHash:solOther.publicKey.toBase58()});assert.ok(p.transaction);assert.equal(m.posted.length,0);

});


test('USD market-cap targets convert through supply and real payment price; missing data fails closed',()=>{
 assert.equal(targetLimitRate('mcap','100K','1000000000','100'),'0.000001');
 assert.equal(targetLimitRate('mcap','$1M','1000000000','500'),'0.000002');
 assert.equal(targetLimitRate('price','0.01',undefined,'100'),'0.0001');
 assert.throws(()=>targetLimitRate('mcap','100K',undefined,'100'),/supply/);
 assert.throws(()=>targetLimitRate('mcap','100K','1000000000',undefined),/price/);
 assert.throws(()=>targetLimitRate('mcap','0','1000000000','100'));
});

test('Base orders sign for chain 8453 and held or unsupported chains are rejected',async()=>{
 const m=mock(),service=createLimitService({env,riskCheck:async()=>{},fetcher:async(url,options)=>url.includes('base.org')?Response.json({result:'0x'+(2n**255n).toString(16)}):m.fetcher(url,options)});
 const p=await service.prepare({...input(),chain:'8453',from:'0x4200000000000000000000000000000000000006',to:'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'});
 assert.equal(Number(p.typedData.domain.chainId),8453);
 for(const chain of ['4663','99901'])await assert.rejects(service.prepare({...input(),chain}),/Invalid order wallet/);
});
