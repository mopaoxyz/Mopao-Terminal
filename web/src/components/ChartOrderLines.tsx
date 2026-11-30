import {useEffect,useState,type RefObject} from 'react';
import {useQuery} from '@tanstack/react-query';
import {LineStyle,type IPriceLine,type ISeriesApi} from 'lightweight-charts';
import {useMopaoWallet} from '../lib/mopao-wallet';
import {isLimitChain} from '../lib/limit-orders';
import {useOrderLevels,useTokenMeta} from '../lib/limit-levels';
import {limitRequest,type LimitOrder} from './SpotLimitPanel';

/** Dashed lines on the chart at the wallet's open limit orders for this token. Renders nothing itself. */
export function ChartOrderLines({chain,address,series,multiplier,showCap}:{chain:string;address:string;series:RefObject<ISeriesApi<'Candlestick'>|null>;multiplier:number;showCap:boolean}){
 const wallet=useMopaoWallet(),owner=chain==='501'?wallet.solAddress:wallet.evmAddress,supported=Boolean(owner)&&isLimitChain(chain);
 // Same key as the Open Orders panel, so both share one request.
 const query=useQuery({queryKey:['spot-limit-orders',chain,owner,address,false,''],enabled:supported,refetchInterval:10000,retry:1,queryFn:()=>limitRequest<{orders:LimitOrder[];nextCursor?:string}>('orders?'+new URLSearchParams({chain,wallet:owner!,token:address,history:'false',cursor:''}))});
 const orders=query.data?.orders??[],meta=useTokenMeta(chain,address,supported&&orders.length>0);
 const same=(a:string)=>chain==='501'?a===address:a?.toLowerCase()===address.toLowerCase();
 const levels=useOrderLevels(orders.map(o=>{const buying=same(o.outputMint);return {chain,token:address,buying,makingAmount:o.makingAmount,takingAmount:o.takingAmount,paymentMint:buying?o.inputMint:o.outputMint,decimals:meta.data?.decimals};}));
 // In market-cap mode the candles are price x supply, so the line uses the same multiplier.
 const lines=orders.flatMap((o,i)=>{const usd=levels[i]?.usd;return usd==null||(showCap&&multiplier===1)?[]:[{price:usd*multiplier,buying:same(o.outputMint)}];});
 const signature=JSON.stringify(lines);
 // The chart is created by the parent's effect, which runs after this one on first mount: wait a frame.
 const [ready,setReady]=useState(false);
 useEffect(()=>{const frame=requestAnimationFrame(()=>setReady(true));return()=>cancelAnimationFrame(frame);},[]);
 useEffect(()=>{
  const target=series.current;if(!target)return;
  const drawn:IPriceLine[]=(JSON.parse(signature) as typeof lines).map(line=>target.createPriceLine({price:line.price,color:line.buying?'#1c9a55':'#d6453f',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:true,title:line.buying?'Limit Buy':'Limit Sell'}));
  return()=>{for(const line of drawn){try{target.removePriceLine(line);}catch{/* chart already disposed */}}};
 },[signature,series,ready]);
 return null;
}
