import {Address,Bps,FeeTakerExt,LimitOrderWithFee,MakerTraits} from '@1inch/limit-order-sdk';

export const LIMIT_FEE_BPS=50;

// Server-owned fee policy; clients cannot supply or override the receiver.
export function buildEvmLimitOrder(input,feeInfo,env=process.env){
 const receiver=env.MOPAO_LIMIT_BSC_RECIPIENT;
 if(!/^0x[0-9a-f]{40}$/i.test(receiver||''))throw Error('Limit fee configuration unavailable');
 for(const value of [input.maker,input.makerAsset,input.takerAsset])if(!/^0x[0-9a-f]{40}$/i.test(value||''))throw Error('Invalid order address');
 if(input.makerAsset.toLowerCase()===input.takerAsset.toLowerCase())throw Error('Order assets must differ');
 for(const value of [input.makingAmount,input.takingAmount])if(!/^\d+$/.test(value||'')||BigInt(value)<=0n||BigInt(value)>=2n**256n)throw Error('Invalid order amount');
 const expiry=Number(input.expiresAt),now=Math.floor(Date.now()/1000);
 if(!Number.isSafeInteger(expiry)||expiry<=now||expiry>now+30*86400)throw Error('Invalid order expiry');
 const integrator=new FeeTakerExt.IntegratorFee(new Address(receiver),new Address(feeInfo.protocolFeeReceiver),new Bps(BigInt(LIMIT_FEE_BPS)),Bps.fromSharePercent(100));
 const resolver=new FeeTakerExt.ResolverFee(new Address(feeInfo.protocolFeeReceiver),new Bps(BigInt(feeInfo.feeBps)),Bps.fromPercent(feeInfo.whitelistDiscountPercent));
 const extension=FeeTakerExt.FeeTakerExtension.new(new Address(feeInfo.extensionAddress),new FeeTakerExt.Fees(resolver,integrator),Object.values(feeInfo.whitelist).map(v=>new Address(v)));
 // 1inch rejects "partial fills allowed, multiple fills disabled", which is the SDK default.
 const traits=MakerTraits.default().withExpiration(BigInt(expiry)).allowPartialFills().allowMultipleFills();
 if(input.unwrapNative)traits.enableNativeUnwrap();
 const order=LimitOrderWithFee.withRandomNonce({maker:new Address(input.maker),makerAsset:new Address(input.makerAsset),takerAsset:new Address(input.takerAsset),makingAmount:BigInt(input.makingAmount),takingAmount:BigInt(input.takingAmount)},extension,traits);
 if(feeInfo.source)order.setSource(feeInfo.source);
 return order;
}
