import {useEffect,useRef,useState,type ReactNode} from 'react';

import {useQuery,useQueryClient} from '@tanstack/react-query';

import {usePublicClient} from 'wagmi';

import {formatUnits,type Address,type Hex} from 'viem';

import {ArrowUpRight,Check,ChevronDown,LoaderCircle,RefreshCw} from 'lucide-react';

import {useMopaoWallet} from '../lib/mopao-wallet';

import {PayFrom,paymentAssets,usePaymentBalance,type PaymentAsset} from './PayFrom';

import {TradeBalanceSlider} from './TradeBalanceSlider';

import {limitAmounts,targetLimitRate} from '../lib/limit-orders';
import {useTerminalData,type MarketStats,number} from './TerminalData';

type Tx={to:Address;data:Hex;value:string};

type Prepared={id:string;chain:string;provider:string;typedData?:Record<string,unknown>;steps?:{label:string;transaction:Tx}[];transaction?:string;setup?:boolean;orderHash?:string;feeBps:number;minimumReceive?:string};

type LimitResult={signature?:string;orderHash?:string;status:string;setup?:boolean};

async function request<T>(path:string,input?:unknown):Promise<T>{const r=await fetch('/api/markets/limit/'+path,input?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:undefined);const body=await r.json();if(!r.ok)throw Error(body.error||'Limit order unavailable.');return body;}

const encode=(bytes:Uint8Array)=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));

const decode=(data:string)=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));



function LimitExpiry({value,onChange,disabled}:{value:string;onChange:(value:string)=>void;disabled:boolean}){
 const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null);
 const options=[['3600','1 Hour'],['86400','24 Hours'],['604800','7 Days'],['2592000','30 Days']];
 useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);root.current?.querySelector<HTMLButtonElement>('.spot-expiry-trigger')?.focus();}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};},[open]);
 return <div className="spot-expiry-menu" ref={root}><button type="button" className="spot-expiry-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label="Order Expiry" disabled={disabled} onClick={()=>setOpen(!open)}>{options.find(option=>option[0]===value)?.[1]}<ChevronDown size={12}/></button>{open&&<div className="spot-expiry-options" role="listbox" aria-label="Order Expiry" onKeyDown={event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const items=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=option]'));const current=items.indexOf(document.activeElement as HTMLButtonElement);items[(current+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}}}>{options.map(([id,label])=><button key={id} role="option" aria-selected={value===id} onClick={()=>{onChange(id);setOpen(false);root.current?.querySelector<HTMLButtonElement>('.spot-expiry-trigger')?.focus();}}>{label}{value===id&&<Check size={12}/>}</button>)}</div>}</div>;
}

export function SpotLimitPanel({chain,address,symbol,decimals,market,onBusy,initialSide='buy',renderAction=(action:ReactNode)=>action}:{chain:string;address:string;symbol:string;decimals:number;market?:MarketStats;onBusy?:(busy:boolean)=>void;initialSide?:'buy'|'sell';renderAction?:(action:ReactNode)=>ReactNode}){

 const wallet=useMopaoWallet(),owner=chain==='501'?wallet.solAddress:wallet.evmAddress;

 const client=usePublicClient({chainId:56}),cache=useQueryClient();

 const [side,setSide]=useState(initialSide),[amount,setAmount]=useState(''),[price,setPrice]=useState(''),[expiry,setExpiry]=useState('86400'),[payment,setPayment]=useState<PaymentAsset>(paymentAssets(chain)[0]);

 const [review,setReview]=useState<Prepared|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');

 const asset=side==='buy'?payment:{symbol,address,decimals,logo:''};

 const [targetMode,setTargetMode]=useState<'price'|'mcap'>('mcap');
 const paymentAddress=payment.native&&chain==='56'?'0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c':payment.address;
 const paymentMarket=useTerminalData<MarketStats>(chain,paymentAddress,'stats');
 const balance=usePaymentBalance(chain,owner,asset);

 useEffect(()=>{onBusy?.(busy);return()=>onBusy?.(false);},[busy,onBusy]);

 const status=useQuery({queryKey:['limit-status'],queryFn:()=>request<Record<string,{configured:boolean;provider:string}>>('status'),staleTime:60000,retry:1});

 useEffect(()=>{setReview(null);setError('');setMessage('');},[chain,address,owner,side,amount,price,expiry,payment.address,targetMode]);

 async function prepare(){if(!owner)return;setBusy(true);setError('');setMessage('');try{

  const rate=targetLimitRate(targetMode,price,market?.circSupply,paymentMarket.data?.[0]?.price);
  const amounts=limitAmounts(side,amount,rate,decimals,payment.decimals);

  if(balance.data!=null&&BigInt(amounts.makingAmount)>BigInt(balance.data))throw Error('Insufficient '+asset.symbol+' balance.');

  const data=await request<Prepared>('prepare',{chain,wallet:owner,from:side==='buy'?payment.address:address,to:side==='buy'?address:payment.address,...amounts,expiresAt:Math.floor(Date.now()/1000)+Number(expiry)});

  if(data.feeBps!==60||data.chain!==chain)throw Error('Order fee verification failed.');setReview(data);

 }catch(e){setError(e instanceof Error?e.message:'Could not prepare the order.');}finally{setBusy(false);}}

 async function confirm(){if(!review||!owner)return;setBusy(true);setError('');try{

  if(chain==='56'){

   if(!review.typedData||String((review.typedData.message as {maker?:string})?.maker).toLowerCase()!==owner.toLowerCase())throw Error('Order wallet does not match.');

   for(const step of review.steps||[]){setMessage(step.label+' — confirm in your wallet.');const hash=await wallet.sendEvm({...step.transaction,value:BigInt(step.transaction.value)});const receipt=await client!.waitForTransactionReceipt({hash});if(receipt.status!=='success')throw Error(step.label+' reverted.');}

   setMessage('Sign the limit order in your wallet.');const signature=await wallet.signEvmOrder(review.typedData);

   const result=await request<LimitResult>('submit',{id:review.id,signature});setMessage('Limit order placed. It remains open until filled, cancelled, or expired.');if(!result.orderHash)throw Error('Order confirmation unavailable. Check Open Orders before retrying.');

  }else{

   if(!review.transaction)throw Error('Order transaction unavailable.');

   const signed=await wallet.signSol(decode(review.transaction));const result=await request<LimitResult>('submit',{id:review.id,signedTransaction:encode(signed)});

   setMessage(result.setup?'Fee account setup submitted. Wait for confirmation, then review the order again.':'Order transaction submitted. Status will appear under Open Orders.');

  }

  setReview(null);void cache.invalidateQueries({queryKey:['spot-limit-orders']});void balance.refetch();

 }catch(e){setError(e instanceof Error?e.message:'Order was not placed.');setMessage('');setReview(null);}finally{setBusy(false);}}

 const balanceRaw=balance.data==null?null:BigInt(balance.data);

 return <div className="spot-limit-panel" data-side={side}><div className="trade-sides">{(['buy','sell'] as const).map(s=><button key={s} disabled={busy} aria-pressed={side===s} onClick={()=>{setSide(s);setAmount('');}}>{s==='buy'?'Buy':'Sell'}</button>)}</div>

 <div className="trade-balance-row"><label htmlFor="limit-amount">{side==='buy'?'Pay With':'Sell '+symbol}</label><span>Available <b>{balance.data==null?'—':Number(formatUnits(BigInt(balance.data),asset.decimals)).toLocaleString('en-US',{maximumFractionDigits:6})}</b></span></div>

 <div className="trade-amount"><input id="limit-amount" inputMode="decimal" placeholder="0.00" disabled={busy} value={amount} onChange={e=>setAmount(e.target.value)}/><PayFrom chain={chain} wallet={owner} side={side} value={payment} busy={busy} onChange={setPayment}/></div>

 <TradeBalanceSlider chain={chain} side={side} balance={balanceRaw} decimals={asset.decimals} amount={amount} onAmount={setAmount} busy={busy}/>

 <div className="spot-target-tabs" role="tablist" aria-label="Limit Target">{(['price','mcap'] as const).map(mode=><button key={mode} role="tab" disabled={busy} aria-selected={targetMode===mode} onClick={()=>{setTargetMode(mode);setPrice('');}}>{mode==='price'?'Price':'Market Cap'}</button>)}</div>
 <label className="spot-limit-field" htmlFor="limit-price"><span>{targetMode==='mcap'?'Target Market Cap':'Target Price'}<small>Current {number(targetMode==='mcap'?market?.marketCap:market?.price,true)}</small></span><div><b>$</b><input id="limit-price" autoComplete="off" inputMode={targetMode==='mcap'?'text':'decimal'} placeholder={targetMode==='mcap'?'Enter Market Cap':'Enter Price'} disabled={busy} value={price} onChange={e=>setPrice(e.target.value)}/><span className="spot-target-currency">USD</span></div></label>

 <div className="spot-limit-expiry"><span>Expires In</span><LimitExpiry value={expiry} onChange={setExpiry} disabled={busy}/></div>

 {review&&<div className="spot-limit-review"><strong>{review.setup?'Set Up Fee Account':'Review Limit Order'}</strong>{review.minimumReceive&&<div>Minimum Received <b>{Number(formatUnits(BigInt(review.minimumReceive),side==='buy'?decimals:payment.decimals)).toLocaleString('en-US',{maximumSignificantDigits:8})} {side==='buy'?symbol:payment.symbol}</b></div>}<details><summary>Order Details<ChevronDown size={12}/></summary><div>Execution <b>{review.provider}</b></div><div>Service Fee <b>0.6% on Fill</b></div>{targetMode==='mcap'&&<p>Market cap is converted to a fixed token rate at review. USD value can change before the order fills.</p>}{review.steps?.map((s,i)=><div key={i}>{s.label}<span>Wallet Confirmation</span></div>)}<p>{review.setup?'A one-time on-chain account is required to receive the order fee. Account rent and network fees apply.':chain==='56'?'Funds stay in your wallet. Keep the order balance available. Approval, wrapping, and cancellation can require network fees.':'Order funds are held by the Trigger program until execution or cancellation. Network fees and account rent apply.'}</p></details>{renderAction(<button className="trade-primary" disabled={busy} onClick={()=>void confirm()}>{busy?<><LoaderCircle size={14}/> Confirming…</>:review.setup?'Set Up Account':'Place '+(side==='buy'?'Buy':'Sell')+' Order'}</button>)}</div>}

 {!review&&renderAction(<button className="trade-primary" disabled={busy||(!!owner&&(!status.data?.[chain]?.configured||!amount||!price))} onClick={()=>owner?void prepare():void wallet.login()}>{busy?<><LoaderCircle size={14}/> Preparing…</>:!owner?'Sign In to Trade':'Review Limit '+(side==='buy'?'Buy':'Sell')}</button>)}

 {status.isError&&<p className="trade-error">Order service unavailable. Try again shortly.</p>}{status.data&&!status.data[chain]?.configured&&<p className="trade-error">Limit orders are not configured for this network.</p>}

 {error&&<p role="alert" className="trade-error">{error}</p>}{message&&<p role="status" className="trade-status">{message}</p>}

 </div>;

}



type LimitOrder={id:string;inputMint:string;outputMint:string;makingAmount:string;takingAmount:string;remainingAmount?:string;createdAt?:string;status:string;canCancel:boolean};

export function SpotOpenOrders({chain,address,symbol,decimals,compact=false}:{chain:string;address:string;symbol:string;decimals:number;compact?:boolean}){

 const wallet=useMopaoWallet(),owner=chain==='501'?wallet.solAddress:wallet.evmAddress,client=usePublicClient({chainId:56});

 const [history,setHistory]=useState(false),[cursor,setCursor]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('');

 useEffect(()=>{setCursor('');setError('');setMessage('');},[chain,address,owner,history]);

 const equals=(a:string,b:string)=>chain==='501'?a===b:a?.toLowerCase()===b?.toLowerCase();
 const describe=(o:LimitOrder)=>{const buying=equals(o.outputMint,address),paymentMint=buying?o.inputMint:o.outputMint;const payment=paymentAssets(chain).find(a=>equals(a.address,paymentMint)||(a.native&&chain==='56'&&paymentMint?.toLowerCase()==='0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'));if(!payment)return {buying,amount:'—',price:'—',pair:symbol};try{const tokenAmount=Number(formatUnits(BigInt(buying?o.takingAmount:o.makingAmount),decimals)),paymentAmount=Number(formatUnits(BigInt(buying?o.makingAmount:o.takingAmount),payment.decimals));return {buying,amount:tokenAmount.toLocaleString('en-US',{maximumSignificantDigits:7}),price:tokenAmount>0?(paymentAmount/tokenAmount).toLocaleString('en-US',{maximumSignificantDigits:7}):'—',pair:symbol+' / '+payment.symbol};}catch{return {buying,amount:'—',price:'—',pair:symbol};}};
 const query=useQuery({queryKey:['spot-limit-orders',chain,owner,address,history,cursor],enabled:!!owner,queryFn:()=>request<{orders:LimitOrder[];nextCursor?:string}>('orders?'+new URLSearchParams({chain,wallet:owner!,token:address,history:String(history),cursor})),refetchInterval:10000,retry:1});

 async function cancel(id:string){if(!owner)return;setBusy(id);setError('');setMessage('');try{

  const order=await request<{chain:string;id?:string;transaction:Tx|string}>('cancel',{chain,wallet:owner,orderHash:id,cursor});

  if(chain==='56'){const tx=order.transaction as Tx;const hash=await wallet.sendEvm({...tx,value:BigInt(tx.value)});const receipt=await client!.waitForTransactionReceipt({hash});if(receipt.status!=='success')throw Error('Cancellation reverted.');setMessage('Order cancellation confirmed.');}

  else{const signed=await wallet.signSol(decode(order.transaction as string));await request('submit',{id:order.id,signedTransaction:encode(signed)});setMessage('Cancellation submitted. Waiting for confirmation.');}

  void query.refetch();

 }catch(e){setError(e instanceof Error?e.message:'Could not cancel the order.');}finally{setBusy('');}}

 return <section className={"spot-open-orders"+(compact?" spot-orders-compact":"")}><header><div><button aria-pressed={!history} onClick={()=>setHistory(false)}>Open Orders</button><button aria-pressed={history} onClick={()=>setHistory(true)}>Order History</button></div><button aria-label="Refresh Orders" disabled={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw size={12}/></button></header>

 {error&&<p role="alert" className="trade-error">{error}</p>}{message&&<p role="status" className="trade-status">{message}</p>}

 {!owner?<p className="terminal-empty">Sign in to view your orders.</p>:query.isLoading?<p className="terminal-empty">Loading orders…</p>:query.isError?<p className="terminal-empty">Orders are temporarily unavailable. <button onClick={()=>void query.refetch()}>Retry</button></p>:<>{compact?<div className="spot-order-cards">{query.data?.orders.map(o=>{const info=describe(o);return <article key={o.id}><header><strong>{info.pair}</strong><span className={info.buying?'terminal-up':'terminal-down'}>{info.buying?'Buy':'Sell'}</span></header><dl><div><dt>Amount</dt><dd>{info.amount}</dd></div><div><dt>Limit Price</dt><dd>{info.price}</dd></div></dl><footer><span>{o.status}</span>{o.canCancel&&<button disabled={!!busy} onClick={()=>void cancel(o.id)}>{busy===o.id?'Cancelling…':'Cancel'}</button>}</footer></article>;})}</div>:<div className="spot-orders-scroll"><table><thead><tr><th>Order</th><th>Side</th><th>Amount</th><th>Limit Price</th><th>Created</th><th>Status</th><th/></tr></thead><tbody>{query.data?.orders.map(o=>{const info=describe(o);return <tr key={o.id}><td><a href={chain==='56'?'https://app.1inch.io/#/56/limit-order':'https://jup.ag/limit'} target="_blank" rel="noopener noreferrer">{info.pair} · {o.id.slice(0,7)}…{o.id.slice(-4)}<ArrowUpRight size={11}/></a></td><td className={info.buying?'terminal-up':'terminal-down'}>{info.buying?'Buy':'Sell'}</td><td>{info.amount}</td><td>{info.price}</td><td>{o.createdAt?new Date(/^\d+$/.test(o.createdAt)?Number(o.createdAt)*(Number(o.createdAt)<1e12?1000:1):o.createdAt).toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—'}</td><td>{o.status}</td><td>{o.canCancel&&<button disabled={!!busy} onClick={()=>void cancel(o.id)}>{busy===o.id?'Cancelling…':'Cancel'}</button>}</td></tr>;})}</tbody></table></div>}{!query.data?.orders.length&&<p className="terminal-empty">{history?'No Order History':'No Open Orders'}</p>}{query.data?.nextCursor&&<button className="spot-orders-more" onClick={()=>setCursor(query.data!.nextCursor!)}>Next Page</button>}</>}

 </section>;

}

