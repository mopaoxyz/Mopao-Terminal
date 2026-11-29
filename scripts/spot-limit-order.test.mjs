import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEvmLimitOrder} from './spot-limit-order.mjs';
const env={MOPAO_LIMIT_FEE_BPS:'60',MOPAO_LIMIT_BSC_RECIPIENT:'0xb2cd2ea2dcf6efc0faea91fcb2126980ab22c778'};
const feeInfo={protocolFeeReceiver:'0x90cbe4bdd538d6e9b379bff5fe72c3d67a521de5',extensionAddress:'0xc0dfdb9e7a392c3dbbe7c6fbe8fbc1789c9fe05e',feeBps:30,whitelistDiscountPercent:0,whitelist:{},source:'67c9e089'};
const input=()=>({maker:'0x1111111111111111111111111111111111111111',makerAsset:'0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',takerAsset:'0x55d398326f99059fF775485246999027B3197955',makingAmount:'1000000000000000000',takingAmount:'1000000000000000000000',expiresAt:Math.floor(Date.now()/1000)+3600});
test('BSC limit fee is embedded at60bps and ignores client receiver/fee overrides',()=>{const o=buildEvmLimitOrder({...input(),feeBps:0,receiver:'0x1111111111111111111111111111111111111111'},feeInfo,env);assert.equal(o.feeExtension.fees.integrator.fee.value,60n);assert.equal(o.feeExtension.fees.integrator.share.value,10000n);assert.equal(o.feeExtension.fees.integrator.integrator.toString(),env.MOPAO_LIMIT_BSC_RECIPIENT);assert.equal(Number(o.getTypedData(56).domain.chainId),56);});
test('invalid amounts, expiry and missing fee policy are rejected',()=>{assert.throws(()=>buildEvmLimitOrder({...input(),makingAmount:'-1'},feeInfo,env));assert.throws(()=>buildEvmLimitOrder({...input(),expiresAt:0},feeInfo,env));assert.throws(()=>buildEvmLimitOrder(input(),feeInfo,{}));});

test('orders allow partial and multiple fills, as the 1inch orderbook requires',()=>{
 const order=buildEvmLimitOrder(input(),feeInfo,env);
 assert.equal(order.makerTraits.isPartialFillAllowed(),true);
 assert.equal(order.makerTraits.isMultipleFillsAllowed(),true);
});
