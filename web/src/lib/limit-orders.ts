import {formatUnits,parseUnits} from 'viem';
// Limit order contract (1inch unless noted) and wrapped native per EVM chain (Robinhood has its own deployment).
const ONEINCH_V4='0x111111125421ca6dc452d289314280a0f8842a65';
export const EVM_LIMIT_CHAINS:Record<string,{contract:string;wrapped:string}>={
  '56':{contract:ONEINCH_V4,wrapped:'0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'},
  '1':{contract:ONEINCH_V4,wrapped:'0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'},
  '8453':{contract:ONEINCH_V4,wrapped:'0x4200000000000000000000000000000000000006'},
  '4663':{contract:'0x5a705de8982235a7fa45bb83dcacf03a211389c7',wrapped:'0x0bd7d308f8e1639fab988df18a8011f41eacad73'},
  // Elysium has no 1inch orderbook: KyberSwap's limit order contract.
  '99901':{contract:'0x2c1cd24649c30a3048bd0d58802e601f858e835a',wrapped:'0xba876237b0f021a6c6d852d6c26e107997cc5e81'},
};
export const isLimitChain=(chain:string)=>chain==='501'||Object.hasOwn(EVM_LIMIT_CHAINS,chain);
export function targetLimitRate(mode:'price'|'mcap',target:string,supply:string|undefined,paymentUsd:string|undefined){
  const match=target.trim().replace(/,/g,'').match(/^\$?\s*(\d+(?:\.\d{1,18})?)\s*([kmb])?$/i);
  if(!match)throw Error('Enter a valid target, such as 100K or 1M.');
  const value=parseUnits(match[1],18)*({k:1000n,m:1000000n,b:1000000000n}[match[2]?.toLowerCase() as 'k'|'m'|'b']??1n);
  const decimal=(v:string|undefined,label:string)=>{if(!v||!/^\d+(\.\d{1,18})?$/.test(v)||parseUnits(v,18)<=0n)throw Error(label+' is unavailable. Try again when market data refreshes.');return parseUnits(v,18);};
  const payment=decimal(paymentUsd,'Payment asset price'),scale=10n**18n;
  const rate=mode==='mcap'?value*scale*scale/(decimal(supply,'Circulating supply')*payment):value*scale/payment;
  if(value<=0n||rate<=0n)throw Error('Target is too small. Enter a higher value.');
  return formatUnits(rate,18);
}
export function limitAmounts(side:'buy'|'sell',amount:string,price:string,tokenDecimals:number,paymentDecimals:number){
  if(!/^\d+(\.\d+)?$/.test(amount)||!/^\d+(\.\d{1,18})?$/.test(price))throw Error('Enter a valid amount and limit price.');
  const scale=10n**18n,rate=parseUnits(price,18);
  const making=parseUnits(amount,side==='buy'?paymentDecimals:tokenDecimals);
  if(rate<=0n||making<=0n)throw Error('Amount and limit price must be greater than zero.');
  const numerator=side==='buy'?making*10n**BigInt(tokenDecimals)*scale:making*rate*10n**BigInt(paymentDecimals);
  const denominator=side==='buy'?10n**BigInt(paymentDecimals)*rate:10n**BigInt(tokenDecimals)*scale;
  const taking=(numerator+denominator-1n)/denominator;
  if(making>=2n**256n||taking<=0n||taking>=2n**256n)throw Error('Order amount is out of range.');
  return {makingAmount:making.toString(),takingAmount:taking.toString()};
}
