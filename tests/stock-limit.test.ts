import { test } from 'node:test';
import assert from 'node:assert/strict';
import {encodeAbiParameters,parseAbiParameters} from 'viem';
import {validateLimitInput,validateLimitTypedData,LIMIT_CONTRACT} from '../src/services/stock-limit.js';
const maker='0x72528473B6a857B08950f4eA128E48ED1490DD0E';
const input={maker,makerAsset:'0x5fc5360d0400a0fd4f2af552add042d716f1d168',takerAsset:'0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec',makingAmount:'10000000',takingAmount:'50000000000000000',expiredAt:Math.floor(Date.now()/1000)+3600};
const fields=[['salt','uint256'],['makerAsset','address'],['takerAsset','address'],['maker','address'],['receiver','address'],['allowedSender','address'],['makingAmount','uint256'],['takingAmount','uint256'],['feeConfig','uint256'],['makerAssetData','bytes'],['takerAssetData','bytes'],['getMakerAmount','bytes'],['getTakerAmount','bytes'],['predicate','bytes'],['interaction','bytes']].map(([name,type])=>({name,type}));
function fixture(){const a=encodeAbiParameters(parseAbiParameters('uint256,uint256'),[BigInt(input.makingAmount),BigInt(input.takingAmount)]).slice(2);return {primaryType:'Order',domain:{name:'Kyber DSLO Protocol',version:'1',chainId:4663,verifyingContract:LIMIT_CONTRACT},types:{Order:fields},message:{salt:'1',maker,makerAsset:input.makerAsset,takerAsset:input.takerAsset,receiver:maker,allowedSender:'0x0000000000000000000000000000000000000000',makingAmount:input.makingAmount,takingAmount:input.takingAmount,feeConfig:'438547924641076891539823830296685607304846674995458',makerAssetData:'0x',takerAssetData:'0x',interaction:'0x',getMakerAmount:'0xf4a215c3'+a,getTakerAmount:'0x296637bf'+a,predicate:'0x961d5b1e'+encodeAbiParameters(parseAbiParameters('address[],bytes[]'),[[LIMIT_CONTRACT,LIMIT_CONTRACT],['0xcf6fc6e3'+encodeAbiParameters(parseAbiParameters('address,uint256'),[maker,0n]).slice(2),'0x63592c2b'+encodeAbiParameters(parseAbiParameters('uint256'),[BigInt(input.expiredAt)]).slice(2)]]).slice(2)}};}
test('limit orders only allow verified Stock/USDG, positive amounts and bounded expiry',()=>{
 assert.equal(validateLimitInput(input).makingAmount,input.makingAmount);
 for(const x of [{makingAmount:'0'},{takingAmount:'-1'},{makerAsset:maker},{makerAsset:'0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'},{expiredAt:1},{expiredAt:Math.floor(Date.now()/1000)+31*86400}])assert.throws(()=>validateLimitInput({...input,...x}));
});
test('typed limit order locks receiver, assets, amounts, chain, calculations, expiry and fee',()=>{
 assert.equal(validateLimitTypedData(fixture(),input).message.maker,maker);
 for(const x of [{receiver:input.takerAsset},{maker:input.takerAsset},{takingAmount:'1'},{interaction:'0x1234'},{feeConfig:'0'},{predicate:'0x'},{getMakerAmount:'0x'},{allowedSender:maker}]){const d=fixture();Object.assign(d.message,x);assert.throws(()=>validateLimitTypedData(d,input));}
 const d=fixture();d.domain.chainId=1;assert.throws(()=>validateLimitTypedData(d,input));
 assert.throws(()=>validateLimitTypedData(fixture(),{...input,expiredAt:input.expiredAt+1}));
});
