import {useEffect,useRef,useState,type ReactNode} from 'react';

import {useQuery,useQueryClient} from '@tanstack/react-query';



import {formatUnits,type Address,type Hex} from 'viem';

import {ArrowUpRight,Check,ChevronDown,LoaderCircle,RefreshCw} from 'lucide-react';

import {useMopaoWallet} from '../lib/mopao-wallet';

import {PayFrom,paymentAssets,usePaymentBalance,type PaymentAsset} from './PayFrom';

import {TradeBalanceSlider} from './TradeBalanceSlider';

import {EVM_LIMIT_CHAINS,limitAmounts,targetLimitRate} from '../lib/limit-orders';
import {portfolioPublicClient} from '../lib/portfolio-chain';
import {limitPayment,useOrderLevels} from '../lib/limit-levels';
import {compactNumber} from './TerminalData';
import {useTerminalData,type MarketStats,number} from './TerminalData';

type Tx={to:Address;data:Hex;value:string};

type Prepared={id:string;chain:string;provider:string;typedData?:Record<string,unknown>;steps?:{label:string;transaction:Tx}[];transaction?:string;setup?:boolean;orderHash?:string;feeBps:number;minimumReceive?:string;feeTransaction?:Tx|null};

type LimitResult={signature?:string;orderHash?:string;status:string;setup?:boolean};

export async function limitRequest<T>(path:string,input?:unknown):Promise<T>{const r=await fetch('/api/markets/limit/'+path,input?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:undefined);const body=await r.json();if(!r.ok)throw Error(body.error||'Limit order unavailable.');return body;}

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

 const evm=EVM_LIMIT_CHAINS[chain],kyber=chain==='99901',client=portfolioPublicClient(chain),cache=useQueryClient();

 const [side,setSide]=useState(initialSide),[amount,setAmount]=useState(''),[price,setPrice]=useState(''),[expiry,setExpiry]=useState('86400'),[payment,setPayment]=useState<PaymentAsset>(paymentAssets(chain)[0]);

 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');

 const asset=side==='buy'?payment:{symbol,address,decimals,logo:''};

 const [targetMode,setTargetMode]=useState<'price'|'mcap'>('mcap');
 const paymentAddress=payment.native&&evm?evm.wrapped:payment.address;
 const paymentMarket=useTerminalData<MarketStats>(chain,paymentAddress,'stats');
 const balance=usePaymentBalance(chain,owner,asset);

 useEffect(()=>{onBusy?.(busy);return()=>onBusy?.(false);},[busy,onBusy]);

 const status=useQuery({queryKey:['limit-status'],queryFn:()=>limitRequest<Record<string,{configured:boolean;provider:string}>>('status'),staleTime:60000,retry:1});

 useEffect(()=>{setError('');setMessage('');},[chain,address,owner,side,amount,price,expiry,payment.address,targetMode]);

 // One click: build the order, sign it quietly and place it. The button is the only confirmation.
 function amountsNow(){return limitAmounts(side,amount,targetLimitRate(targetMode,price,market?.circSupply,paymentMarket.data?.[0]?.price),decimals,payment.decimals);}

 async function buildOrder(wallet_:string){
  const amounts=amountsNow();
  const needed=BigInt(amounts.makingAmount)+(kyber?BigInt(amounts.makingAmount)*50n/10000n:0n);
  if(balance.data!=null&&needed>BigInt(balance.data))throw Error('Insufficient '+asset.symbol+' balance'+(kyber?' for the order plus the 0.5% fee.':'.'));
  const data=await limitRequest<Prepared>('prepare',{chain,wallet:wallet_,from:side==='buy'?payment.address:address,to:side==='buy'?address:payment.address,...amounts,expiresAt:Math.floor(Date.now()/1000)+Number(expiry)});
  if(data.feeBps!==50||data.chain!==chain)throw Error('Order fee verification failed.');
  return data;
 }

 async function payPlacementFee(order:Prepared){
  const tx=order.feeTransaction;if(!tx)return;
  // The server names the receiver; the amount may never exceed 0.5% of this order.
  const charged=tx.data==='0x'?BigInt(tx.value):tx.data.startsWith('0xa9059cbb')?BigInt('0x'+tx.data.slice(-64)):null;
  if(charged==null||charged>BigInt(amountsNow().makingAmount)*50n/10000n)throw Error('Order fee verification failed.');
  const hash=await wallet.sendEvm({...tx,value:BigInt(tx.value),chainId:Number(chain)},true);const receipt=await client!.waitForTransactionReceipt({hash});if(receipt.status!=='success')throw Error('Fee transfer reverted.');
 }

 async function execute(order:Prepared){
  if(evm){
   if(!order.typedData||String((order.typedData.message as {maker?:string})?.maker).toLowerCase()!==owner!.toLowerCase())throw Error('Order wallet does not match.');
   for(const step of order.steps||[]){setMessage(step.label+'…');const hash=await wallet.sendEvm({...step.transaction,value:BigInt(step.transaction.value),chainId:Number(chain)},true);const receipt=await client!.waitForTransactionReceipt({hash});if(receipt.status!=='success')throw Error(step.label+' reverted.');}
   setMessage('Placing your limit order…');const signature=await wallet.signEvmOrder(order.typedData);
   const result=await limitRequest<LimitResult>('submit',{id:order.id,signature});if(!result.orderHash)throw Error('Order confirmation unavailable. Check Open Orders before retrying.');
   // After acceptance only, so a rejected order costs no fee. A failed transfer does not undo the order.
   await payPlacementFee(order).catch(()=>{});
  }else{
   if(!order.transaction)throw Error('Order transaction unavailable.');
   const signed=await wallet.signSol(decode(order.transaction),true);await limitRequest<LimitResult>('submit',{id:order.id,signedTransaction:encode(signed)});
  }
 }

 async function place(){if(!owner)return;setBusy(true);setError('');setMessage('Placing your limit order…');try{
  let order=await buildOrder(owner);
  if(order.setup){
   // First order for this output token: create the fee account once, wait for it, then place the order.
   setMessage('Setting up the fee account…');await execute(order);
   for(let attempt=0;attempt<8&&order.setup;attempt++){await new Promise(done=>setTimeout(done,4000));order=await buildOrder(owner);}
   if(order.setup)throw Error('The fee account is still confirming. Try again in a moment.');
  }
  await execute(order);
  setMessage(evm?'Limit order placed. It remains open until filled, cancelled, or expired.':'Order submitted. Status will appear under Open Orders.');
  void cache.invalidateQueries({queryKey:['spot-limit-orders']});void balance.refetch();
 }catch(e){setError(e instanceof Error?e.message:'Order was not placed.');setMessage('');}finally{setBusy(false);}}

 let minimumReceive:string|null=null;
 try{if(amount&&price)minimumReceive=amountsNow().takingAmount;}catch{/* incomplete input */}

 const balanceRaw=balance.data==null?null:BigInt(balance.data);

 return <div className="spot-limit-panel" data-side={side}><div className="trade-sides">{(['buy','sell'] as const).map(s=><button key={s} disabled={busy} aria-pressed={side===s} onClick={()=>{setSide(s);setAmount('');}}>{s==='buy'?'Buy':'Sell'}</button>)}</div>

 <div className="trade-balance-row"><label htmlFor="limit-amount">{side==='buy'?'Pay With':'Sell '+symbol}</label><span>Available <b>{balance.data==null?'—':Number(formatUnits(BigInt(balance.data),asset.decimals)).toLocaleString('en-US',{maximumFractionDigits:6})}</b></span></div>

 <div className="trade-amount"><input id="limit-amount" inputMode="decimal" placeholder="0.00" disabled={busy} value={amount} onChange={e=>setAmount(e.target.value)}/><PayFrom chain={chain} wallet={owner} side={side} value={payment} busy={busy} onChange={setPayment}/></div>

 <TradeBalanceSlider chain={chain} side={side} balance={balanceRaw} decimals={asset.decimals} amount={amount} onAmount={setAmount} busy={busy}/>

 <div className="spot-target-tabs" role="tablist" aria-label="Limit Target">{(['price','mcap'] as const).map(mode=><button key={mode} role="tab" disabled={busy} aria-selected={targetMode===mode} onClick={()=>{setTargetMode(mode);setPrice('');}}>{mode==='price'?'Price':'Market Cap'}</button>)}</div>
 <label className="spot-limit-field" htmlFor="limit-price"><span>{targetMode==='mcap'?'Target Market Cap':'Target Price'}<small>Current {number(targetMode==='mcap'?market?.marketCap:market?.price,true)}</small></span><div><b>$</b><input id="limit-price" autoComplete="off" inputMode={targetMode==='mcap'?'text':'decimal'} placeholder={targetMode==='mcap'?'Enter Market Cap':'Enter Price'} disabled={busy} value={price} onChange={e=>setPrice(e.target.value)}/><span className="spot-target-currency">USD</span></div></label>

 <div className="spot-limit-expiry"><span>Expires In</span><LimitExpiry value={expiry} onChange={setExpiry} disabled={busy}/></div>

 {minimumReceive&&kyber&&<p className="spot-limit-fee">0.5% fee is charged now and is not refunded if you cancel or the order expires.</p>}{minimumReceive&&!kyber&&<div className="spot-limit-review"><div>Minimum Received <b>{Number(formatUnits(BigInt(minimumReceive),side==='buy'?decimals:payment.decimals)).toLocaleString('en-US',{maximumSignificantDigits:8})} {side==='buy'?symbol:payment.symbol}</b></div><div>Service Fee <b>0.5% on Fill</b></div><details><summary>Order Details<ChevronDown size={12}/></summary><div>Execution <b>{evm?'1inch':'Jupiter Trigger'}</b></div>{targetMode==='mcap'&&<p>Market cap is converted to a fixed token rate when you place the order. USD value can change before it fills.</p>}<p>{evm?'Funds stay in your wallet. Keep the order balance available. Approval, wrapping, and cancellation can require network fees.':'Order funds are held by the Trigger program until execution or cancellation. Network fees and account rent apply.'}</p></details></div>}

 {renderAction(<button className="trade-primary" disabled={busy||(!!owner&&(!status.data?.[chain]?.configured||!amount||!price))} onClick={()=>owner?void place():void wallet.login()}>{busy?<><LoaderCircle size={14}/> Placing…</>:!owner?'Sign In to Trade':'Place '+(side==='buy'?'Buy':'Sell')+' Order'}</button>)}

 {status.isError&&<p className="trade-error">Order service unavailable. Try again shortly.</p>}{status.data&&!status.data[chain]?.configured&&<p className="trade-error">Limit orders are not configured for this network.</p>}

 {error&&<p role="alert" className="trade-error">{error}</p>}{message&&<p role="status" className="trade-status">{message}</p>}

 </div>;

}



export async function cancelLimitOrder(wallet:ReturnType<typeof useMopaoWallet>,chain:string,owner:string,id:string,client:ReturnType<typeof portfolioPublicClient>,cursor=''){
 const order=await limitRequest<{chain:string;id?:string;transaction:Tx|string}>('cancel',{chain,wallet:owner,orderHash:id,cursor});
 if(EVM_LIMIT_CHAINS[chain]){const tx=order.transaction as Tx;const hash=await wallet.sendEvm({...tx,value:BigInt(tx.value),chainId:Number(chain)},true);const receipt=await client!.waitForTransactionReceipt({hash});if(receipt.status!=='success')throw Error('Cancellation reverted.');return 'Order cancellation confirmed.';}
 const signed=await wallet.signSol(decode(order.transaction as string),true);await limitRequest('submit',{id:order.id,signedTransaction:encode(signed)});return 'Cancellation submitted. Waiting for confirmation.';
}

export type LimitOrder={id:string;inputMint:string;outputMint:string;makingAmount:string;takingAmount:string;remainingAmount?:string;createdAt?:string;status:string;canCancel:boolean};

export function SpotOpenOrders({chain,address,symbol,decimals,compact=false}:{chain:string;address:string;symbol:string;decimals:number;compact?:boolean}){

 const wallet=useMopaoWallet(),owner=chain==='501'?wallet.solAddress:wallet.evmAddress,evm=EVM_LIMIT_CHAINS[chain],client=portfolioPublicClient(chain);

 const [history,setHistory]=useState(false),[cursor,setCursor]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('');

 useEffect(()=>{setCursor('');setError('');setMessage('');},[chain,address,owner,history]);

 const equals=(a:string,b:string)=>chain==='501'?a===b:a?.toLowerCase()===b?.toLowerCase();
 const describe=(o:LimitOrder)=>{const buying=equals(o.outputMint,address),paymentMint=buying?o.inputMint:o.outputMint;const payment=paymentAssets(chain).find(a=>equals(a.address,paymentMint)||(a.native&&paymentMint?.toLowerCase()===evm?.wrapped));if(!payment)return {buying,amount:'—',price:'—',pair:symbol};try{const tokenAmount=Number(formatUnits(BigInt(buying?o.takingAmount:o.makingAmount),decimals)),paymentAmount=Number(formatUnits(BigInt(buying?o.makingAmount:o.takingAmount),payment.decimals));return {buying,amount:tokenAmount.toLocaleString('en-US',{maximumSignificantDigits:7}),price:tokenAmount>0?(paymentAmount/tokenAmount).toLocaleString('en-US',{maximumSignificantDigits:7}):'—',pair:symbol+' / '+payment.symbol};}catch{return {buying,amount:'—',price:'—',pair:symbol};}};
 const query=useQuery({queryKey:['spot-limit-orders',chain,owner,address,history,cursor],enabled:!!owner,queryFn:()=>limitRequest<{orders:LimitOrder[];nextCursor?:string}>('orders?'+new URLSearchParams({chain,wallet:owner!,token:address,history:String(history),cursor})),refetchInterval:10000,retry:1});

 const listed=query.data?.orders??[];
 const levels=useOrderLevels(listed.map(o=>{const buying=equals(o.outputMint,address);return {chain,token:address,buying,makingAmount:o.makingAmount,takingAmount:o.takingAmount,paymentMint:buying?o.inputMint:o.outputMint,decimals:limitPayment(chain,buying?o.inputMint:o.outputMint)?decimals:undefined};}));

 async function cancel(id:string){if(!owner)return;setBusy(id);setError('');setMessage('');try{
  setMessage(await cancelLimitOrder(wallet,chain,owner,id,client,cursor));void query.refetch();
 }catch(e){setError(e instanceof Error?e.message:'Could not cancel the order.');}finally{setBusy('');}}

 return <section className={"spot-open-orders"+(compact?" spot-orders-compact":"")}><header><div><button aria-pressed={!history} onClick={()=>setHistory(false)}>Open Orders</button><button aria-pressed={history} onClick={()=>setHistory(true)}>Order History</button></div><button aria-label="Refresh Orders" disabled={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw size={12}/></button></header>

 {error&&<p role="alert" className="trade-error">{error}</p>}{message&&<p role="status" className="trade-status">{message}</p>}

 {!owner?<p className="terminal-empty">Sign in to view your orders.</p>:query.isLoading?<p className="terminal-empty">Loading orders…</p>:query.isError?<p className="terminal-empty">Orders are temporarily unavailable. <button onClick={()=>void query.refetch()}>Retry</button></p>:<>{compact?<div className="spot-order-cards">{query.data?.orders.map((o,i)=>{const info=describe(o),level=levels[i];return <article key={o.id}><header><strong>{info.pair}</strong><span className={info.buying?'terminal-up':'terminal-down'}>{info.buying?'Buy':'Sell'}</span></header><dl><div><dt>Amount</dt><dd>{info.amount}</dd></div><div><dt>Limit Price</dt><dd>{info.price}</dd></div>{level?.usd!=null&&<div><dt>Price in USD</dt><dd>≈ {number(level.usd,true)}</dd></div>}{level?.marketCap!=null&&<div><dt>Target MC</dt><dd>≈ {compactNumber(level.marketCap,true)}</dd></div>}</dl><div className="spot-order-actions"><span>{o.status}</span>{o.canCancel&&<button disabled={!!busy} onClick={()=>void cancel(o.id)}>{busy===o.id?'Cancelling…':'Cancel'}</button>}</div></article>;})}</div>:<div className="spot-orders-scroll"><table><thead><tr><th>Order</th><th>Side</th><th>Amount</th><th>Limit Price</th><th>Created</th><th>Status</th><th/></tr></thead><tbody>{query.data?.orders.map(o=>{const info=describe(o);return <tr key={o.id}><td><a href={chain==='99901'?'https://kyberswap.com/limit/elysium':evm?'https://app.1inch.io/#/'+chain+'/limit-order':'https://jup.ag/limit'} target="_blank" rel="noopener noreferrer">{info.pair} · {o.id.slice(0,7)}…{o.id.slice(-4)}<ArrowUpRight size={11}/></a></td><td className={info.buying?'terminal-up':'terminal-down'}>{info.buying?'Buy':'Sell'}</td><td>{info.amount}</td><td>{info.price}</td><td>{o.createdAt?new Date(/^\d+$/.test(o.createdAt)?Number(o.createdAt)*(Number(o.createdAt)<1e12?1000:1):o.createdAt).toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—'}</td><td>{o.status}</td><td>{o.canCancel&&<button disabled={!!busy} onClick={()=>void cancel(o.id)}>{busy===o.id?'Cancelling…':'Cancel'}</button>}</td></tr>;})}</tbody></table></div>}{!query.data?.orders.length&&<p className="terminal-empty">{history?'No Order History':'No Open Orders'}</p>}{query.data?.nextCursor&&<button className="spot-orders-more" onClick={()=>setCursor(query.data!.nextCursor!)}>Next Page</button>}</>}

 </section>;

}

