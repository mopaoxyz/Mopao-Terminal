import {useState} from 'react';
import {useQueries,useQuery} from '@tanstack/react-query';
import {Link} from 'react-router-dom';
import {formatUnits} from 'viem';
import {useMopaoWallet} from '../lib/mopao-wallet';
import {EVM_LIMIT_CHAINS,isLimitChain} from '../lib/limit-orders';
import {portfolioPublicClient} from '../lib/portfolio-chain';
import {chainMeta} from '../lib/chains';
import {paymentAssets} from './PayFrom';
import {TokenIdentity} from './PortfolioLive';
import {tokenMetaQuery,useOrderLevels} from '../lib/limit-levels';
import {compactNumber,number} from './TerminalData';
import {cancelLimitOrder,limitRequest,type LimitOrder} from './SpotLimitPanel';

const ALL=['56','501','8453','1','4663','99901'];
type Row=LimitOrder&{chain:string;owner:string;buying:boolean;token:string;payment?:ReturnType<typeof paymentAssets>[number]};

const same=(chain:string,a:string,b:string)=>chain==='501'?a===b:a?.toLowerCase()===b?.toLowerCase();
function paymentFor(chain:string,mint:string){return paymentAssets(chain).find(a=>same(chain,a.address,mint)||(a.native&&same(chain,EVM_LIMIT_CHAINS[chain]?.wrapped??a.address,mint)));}
function toRow(chain:string,owner:string,order:LimitOrder):Row{
 const paysWith=paymentFor(chain,order.inputMint),buying=Boolean(paysWith);
 return {...order,chain,owner,buying,token:buying?order.outputMint:order.inputMint,payment:paysWith??paymentFor(chain,order.outputMint)};
}
const amount=(value:number)=>value.toLocaleString('en-US',{maximumSignificantDigits:7});

/** Every limit order of the signed-in wallet, across tokens and networks. */
export function PortfolioLimitOrders({chain,search}:{chain:string;search:string}){
 const wallet=useMopaoWallet(),[history,setHistory]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('');
 const chains=(chain==='all'?ALL:isLimitChain(chain)?[chain]:[]).filter(id=>id==='501'?wallet.solAddress:wallet.evmAddress);
 const orders=useQuery({queryKey:['portfolio-limit-orders',wallet.evmAddress,wallet.solAddress,chains.join(),history],enabled:wallet.authenticated&&chains.length>0,refetchInterval:20000,retry:1,queryFn:async()=>{
  const rows:Row[]=[],failed:string[]=[];let more=false;
  // One network at a time: the order providers rate-limit bursts.
  for(const id of chains){
   const owner=(id==='501'?wallet.solAddress:wallet.evmAddress)!;
   try{const page=await limitRequest<{orders:LimitOrder[];nextCursor?:string}>('orders?'+new URLSearchParams({chain:id,wallet:owner,history:String(history)}));rows.push(...page.orders.map(o=>toRow(id,owner,o)));more||=Boolean(page.nextCursor);}
   catch{failed.push(chainMeta(id).name);}
  }
  if(failed.length===chains.length)throw Error('Orders are temporarily unavailable.');
  return {rows,failed,more};
 }});
 const rows=orders.data?.rows??[];
 const tokens=[...new Map(rows.map(r=>[r.chain+':'+r.token,{chain:r.chain,address:r.token}])).values()];
 const metas=useQueries({queries:tokens.map(token=>tokenMetaQuery(token.chain,token.address))});
 // Logos: the market list covers tokens whose metadata has none.
 const marketChains=[...new Set(rows.map(r=>r.chain))];
 const markets=useQueries({queries:marketChains.map(id=>({queryKey:['limit-market-logos',id],staleTime:600000,retry:1,queryFn:async():Promise<{pools?:{base?:{address?:string;logo?:string|null}}[]}>=>{const r=await fetch('/api/markets?chain='+id);if(!r.ok)throw Error('Markets unavailable');return r.json();}}))});
 const logoOf=(row:Row)=>markets[marketChains.indexOf(row.chain)]?.data?.pools?.find(p=>p.base?.logo&&same(row.chain,p.base.address??'',row.token))?.base?.logo;
 const metaOf=(row:Row)=>metas[tokens.findIndex(t=>t.chain===row.chain&&t.address===row.token)]?.data;
 const query=search.trim().toLowerCase();
 const visible=rows.filter(r=>!query||r.token.toLowerCase().includes(query)||metaOf(r)?.symbol?.toLowerCase().includes(query));

 const levels=useOrderLevels(visible.map(r=>({chain:r.chain,token:r.token,buying:r.buying,makingAmount:r.makingAmount,takingAmount:r.takingAmount,paymentMint:r.buying?r.inputMint:r.outputMint,decimals:metaOf(r)?.decimals})));

 async function cancel(row:Row){setBusy(row.id);setError('');setMessage('');try{
  setMessage(await cancelLimitOrder(wallet,row.chain,row.owner,row.id,portfolioPublicClient(row.chain)));void orders.refetch();
 }catch(e){setError(e instanceof Error?e.message:'Could not cancel the order.');}finally{setBusy('');}}

 const empty=!wallet.authenticated?'Sign in to view your orders.':chain!=='all'&&!isLimitChain(chain)?'Limit orders are not available on this network yet.':orders.isLoading?'Loading orders…':orders.isError?'Orders are temporarily unavailable.':!visible.length?(history?'No order history':'No open orders'):'';

 return <div className="vault-orders">
  <div className="vault-orders-switch"><button type="button" aria-pressed={!history} onClick={()=>setHistory(false)}>Open</button><button type="button" aria-pressed={history} onClick={()=>setHistory(true)}>History</button></div>
  {error&&<p role="alert" className="trade-error">{error}</p>}{message&&<p role="status" className="trade-status">{message}</p>}
  {empty?<p className="vault-orders-empty">{empty}</p>:<div className="vault-table-wrap"><table className="pf-table vault-orders-table">
   <thead><tr><th>Token</th><th>Side</th><th>Amount</th><th>Limit Price</th><th>Total</th><th>Status</th><th aria-label="Actions"/></tr></thead>
   <tbody>{visible.map((row,index)=>{
    const level=levels[index],meta=metaOf(row),symbol=meta?.symbol??row.token.slice(0,6)+'…';
    let size='—',price='—',total='—';
    if(row.payment){
     const paid=Number(formatUnits(BigInt(row.buying?row.makingAmount:row.takingAmount),row.payment.decimals));
     total=amount(paid)+' '+row.payment.symbol;
     if(meta?.decimals!=null){
      const tokenAmount=Number(formatUnits(BigInt(row.buying?row.takingAmount:row.makingAmount),meta.decimals));
      size=amount(tokenAmount);if(tokenAmount>0)price=amount(paid/tokenAmount)+' '+row.payment.symbol;
     }
    }
    return <tr key={row.chain+row.id}>
     <td data-label="Token"><Link to={'/trade/spot/'+row.chain+'/'+row.token} className="vault-order-token" title={'Trade '+symbol+' on '+chainMeta(row.chain).name}><TokenIdentity chain={row.chain} address={row.token} symbol={symbol} showChain logoHint={logoOf(row)}/></Link></td>
     <td data-label="Side"><span className={'vault-order-pill '+(row.buying?'is-buy':'is-sell')}>{row.buying?'Buy':'Sell'}</span></td>
     <td data-label="Amount" className="pf-num">{size}</td>
     <td data-label="Limit Price" className="pf-num">{price}{level?.usd!=null&&<small className="vault-order-usd">≈ {number(level.usd,true)}{level.marketCap!=null&&' · MC '+compactNumber(level.marketCap,true)}</small>}</td>
     <td data-label="Total" className="pf-num">{total}</td>
     <td data-label="Status"><span className="vault-order-pill">{row.status}</span></td>
     <td className="vault-order-action">{row.canCancel&&<button type="button" className="vault-order-cancel" disabled={!!busy} onClick={()=>void cancel(row)}>{busy===row.id?'Cancelling…':'Cancel'}</button>}</td>
    </tr>;
   })}</tbody>
  </table></div>}
  {Boolean(orders.data?.failed.length)&&<p className="vault-orders-empty">Could not load: {orders.data!.failed.join(', ')}. Retrying automatically.</p>}
  {orders.data?.more&&<p className="vault-orders-empty">Showing the latest orders. Open a token to see older ones.</p>}
 </div>;
}
