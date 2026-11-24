import {formatUnits,parseUnits} from 'viem';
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
