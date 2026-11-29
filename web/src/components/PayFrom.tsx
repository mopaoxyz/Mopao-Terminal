import { TradePhoneDialog, usePhoneTradeLayout } from './TradePhoneDialog';
import { chainMeta } from '../lib/chains';
import {useEffect,useRef,useState} from 'react';
import {useQueries,useQuery} from '@tanstack/react-query';
import {portfolioPublicClient} from '../lib/portfolio-chain';
import {formatUnits,type Address} from 'viem';
import {ChevronDown,Check} from 'lucide-react';
export type PaymentAsset={symbol:string;address:string;decimals:number;logo:string;native?:boolean};
const asset=(symbol:string,address:string,decimals:number):PaymentAsset=>({symbol,address,decimals,logo:'/payment-assets/'+symbol.toLowerCase()+'.png'});
const ETH=(chain:string):PaymentAsset=>({...asset('ETH','0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',18),native:true,logo:chain==='8453'?'/networks/base.png':chain==='4663'?'/networks/robinhood.png':'/networks/ethereum.png'});
const EVM_PAYMENTS:Record<string,PaymentAsset[]>={
 '1':[ETH('1'),asset('USDC','0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',6),asset('USDT','0xdac17f958d2ee523a2206206994597c13d831ec7',6)],
 '8453':[ETH('8453'),asset('USDC','0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',6)],
 '4663':[ETH('4663'),asset('USDG','0x5fc5360d0400a0fd4f2af552add042d716f1d168',6)],
 '99901':[{...asset('HYPE','0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',18),native:true,logo:'/networks/elysium.png'},asset('USDC','0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65',6)],
};
export function paymentAssets(chain:string):PaymentAsset[]{if(EVM_PAYMENTS[chain])return EVM_PAYMENTS[chain];return chain==='501'?[
 {...asset('SOL','So11111111111111111111111111111111111111112',9),native:true,logo:'/networks/solana.png'},
 asset('USDC','EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',6),asset('USDT','Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',6),asset('USD1','USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB',6)
 ]:[{...asset('BNB','0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',18),native:true,logo:'/networks/bsc.svg'},asset('USDC','0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',18),asset('USDT','0x55d398326f99059ff775485246999027b3197955',18),asset('USD1','0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d',18),asset('ASTER','0x000ae314e2a2172a039b26378814c252734f556a',18)];}
const balanceAbi=[{type:'function',name:'balanceOf',stateMutability:'view',inputs:[{name:'owner',type:'address'}],outputs:[{type:'uint256'}]}] as const;
function balanceOptions(chain:string,wallet:string|undefined,asset:PaymentAsset,client:ReturnType<typeof portfolioPublicClient>,enabled=true){return {queryKey:['payment-balance',chain,wallet,asset.address],enabled:Boolean(wallet&&enabled),queryFn:async()=>{if(!wallet)throw Error('Wallet required');if(chain==='501'){const r=await fetch(`/api/trenches/balance?wallet=${encodeURIComponent(wallet)}&address=${asset.address}`);if(!r.ok)throw Error('Balance unavailable');const b=await r.json();return String(asset.native?b.nativeAmount:b.tokenAmount);}if(!client)throw Error('RPC unavailable');return String(asset.native?await client.getBalance({address:wallet as Address}):await client.readContract({address:asset.address as Address,abi:balanceAbi,functionName:'balanceOf',args:[wallet as Address]}));},staleTime:10000,refetchInterval:15000,retry:1};}
export function usePaymentBalance(chain:string,wallet:string|undefined,asset:PaymentAsset){const client=portfolioPublicClient(chain);return useQuery(balanceOptions(chain,wallet,asset,client));}
export function PayFrom({chain,wallet,value,onChange,busy,side='buy'}:{side?:'buy'|'sell';chain:string;wallet:string|undefined;value:PaymentAsset;onChange:(asset:PaymentAsset)=>void;busy:boolean}){
 const phone=usePhoneTradeLayout();
 const [open,setOpen]=useState(false);const box=useRef<HTMLDivElement>(null);const assets=paymentAssets(chain);const client=portfolioPublicClient(chain);const balances=useQueries({queries:assets.map(a=>balanceOptions(chain,wallet,a,client,open))});
 useEffect(()=>{if(!open||phone)return;function close(e:PointerEvent){if(!box.current?.contains(e.target as Node))setOpen(false);}function key(e:KeyboardEvent){if(e.key==='Escape')setOpen(false);}document.addEventListener('pointerdown',close);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',key);};},[open,phone]);
 useEffect(()=>setOpen(false),[chain]);
 const options = <div role="listbox" aria-label={side==='sell'?'Receive asset':'Payment asset'}>{assets.map((a,i)=><button type="button" role="option" aria-selected={a.address===value.address} disabled={busy} key={a.address} onClick={()=>{onChange(a);setOpen(false);}}><img src={a.logo} alt=""/><strong>{a.symbol}</strong><span>{balances[i].data!==undefined?Number(formatUnits(BigInt(balances[i].data!),a.decimals)).toLocaleString('en-US',{maximumFractionDigits:6}):wallet?(balances[i].isLoading?'…':'—'):'—'}</span>{a.address===value.address&&<Check size={11}/>}</button>)}</div>;
 return <div className="pay-from" ref={box}><button className="pay-from-trigger" type="button" aria-label={(side==='sell'?'Receive in ':'Pay from ')+value.symbol} aria-haspopup={phone ? "dialog" : "listbox"} aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}><img src={value.logo} alt=""/><span className="pay-from-symbol">{value.symbol}</span><ChevronDown size={11}/></button>
 {open&&(phone ? <TradePhoneDialog title={side==='sell'?'Receive in':'Pay from'} onClose={()=>setOpen(false)}><div className="pay-from-menu trade-phone-payment">{options}</div></TradePhoneDialog> : <div className="pay-from-menu"><header>{side==='sell'?'RECEIVE IN':'PAY FROM'} <span>{chainMeta(chain).name}</span></header>{options}</div>)}</div>;
}
