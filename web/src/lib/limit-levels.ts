// What an open limit order means in dollars. Orders are fixed in the payment asset (HYPE, ETH, USDC...),
// so the USD price and market cap move with that asset and are shown as approximations.
import {useQueries,useQuery} from '@tanstack/react-query';
import {formatUnits} from 'viem';
import {terminalDataQuery,type MarketStats} from '../components/TerminalData';
import {paymentAssets} from '../components/PayFrom';
import {EVM_LIMIT_CHAINS} from './limit-orders';

const same=(chain:string,a:string,b:string)=>chain==='501'?a===b:a?.toLowerCase()===b?.toLowerCase();
const STABLES=new Set(['USDC','USDT','USD1','USDG']);

export function limitPayment(chain:string,mint:string){
 return paymentAssets(chain).find(a=>same(chain,a.address,mint)||(a.native&&same(chain,EVM_LIMIT_CHAINS[chain]?.wrapped??a.address,mint)));
}

export type LevelOrder={chain:string;token:string;buying:boolean;makingAmount:string;takingAmount:string;paymentMint:string;decimals?:number};
export type OrderLevel={usd:number|null;marketCap:number|null};

/** USD price and market cap per order, in the same order as the input. Unknown values stay null. */
export function useOrderLevels(orders:LevelOrder[]):OrderLevel[]{
 // One stats request per asset: the payment assets (for their USD price) and the tokens (for supply).
 const wanted=new Map<string,{chain:string;address:string}>();
 const paymentKey=(o:LevelOrder)=>{const p=limitPayment(o.chain,o.paymentMint);if(!p)return null;const address=p.native?EVM_LIMIT_CHAINS[o.chain]?.wrapped??p.address:p.address;return {key:o.chain+':'+address,address,payment:p};};
 for(const o of orders){const p=paymentKey(o);if(p)wanted.set(p.key,{chain:o.chain,address:p.address});wanted.set(o.chain+':'+o.token,{chain:o.chain,address:o.token});}
 const keys=[...wanted.keys()];
 const stats=useQueries({queries:[...wanted.values()].map(a=>({...terminalDataQuery<MarketStats>(a.chain,a.address,'stats'),staleTime:15000,refetchInterval:30000}))});
 const statsOf=(key:string)=>stats[keys.indexOf(key)]?.data?.[0];
 return orders.map(o=>{
  const p=paymentKey(o);
  if(!p||o.decimals==null)return {usd:null,marketCap:null};
  const tokens=Number(formatUnits(BigInt(o.buying?o.takingAmount:o.makingAmount),o.decimals));
  const paid=Number(formatUnits(BigInt(o.buying?o.makingAmount:o.takingAmount),p.payment.decimals));
  const paymentUsd=Number(statsOf(p.key)?.price)||(STABLES.has(p.payment.symbol)?1:0);
  if(!(tokens>0)||!(paymentUsd>0))return {usd:null,marketCap:null};
  const usd=paid/tokens*paymentUsd,supply=Number(statsOf(o.chain+':'+o.token)?.circSupply);
  return {usd,marketCap:supply>0?usd*supply:null};
 });
}

export type TokenMeta={symbol?:string;logo?:string|null;decimals?:number};
export const tokenMetaQuery=(chain:string,address:string)=>({queryKey:['limit-token',chain,address],staleTime:3600000,retry:1,queryFn:async():Promise<TokenMeta>=>{const r=await fetch('/api/trenches/quote?'+new URLSearchParams({chain,address}));if(!r.ok)throw Error('Token unavailable');return (await r.json())??{};}});
export const useTokenMeta=(chain:string,address:string,enabled:boolean)=>useQuery({...tokenMetaQuery(chain,address),enabled});
