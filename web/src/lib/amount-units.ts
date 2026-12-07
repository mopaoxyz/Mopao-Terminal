import {parseUnits,formatUnits} from 'viem';
export function usdToNative(amount:string,price:string,decimals:number){if(!/^\d+(\.\d+)?$/.test(amount)||!/^\d+(\.\d+)?$/.test(price)||Number(price)<=0)throw Error('Conversion unavailable');const usd=parseUnits(amount,18),rate=parseUnits(price,18);if(rate<=0n)throw Error('Conversion unavailable');return formatUnits(usd*10n**BigInt(decimals)/rate,decimals);}
export function nativeToUsd(amount:string,price:string,decimals:number){return formatUnits(parseUnits(amount,decimals)*parseUnits(price,18)/10n**BigInt(decimals),18);}
