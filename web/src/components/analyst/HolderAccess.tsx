import {useEffect,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {useMopaoWallet} from "../../lib/mopao-wallet";
export const HOLDER_KEY="mopao.holderProof";
const today=()=>new Date().toISOString().slice(0,10);
const proofText=(address:string)=>`Mopao AI holder check\nWallet: ${address.toLowerCase()}\nDay: ${today()}`;
type Stored={address:string;day:string;proof:string};
function readProof():Stored|null{try{const v=JSON.parse(localStorage.getItem(HOLDER_KEY)||"null") as Stored|null;return v&&v.day===today()?v:null;}catch{return null;}}
/** Header that lets the server read this wallet's $MOPAO balance. Empty until the quiet daily signature exists. */
export function holderHeaders():Record<string,string>{const p=readProof();return p?{"x-mopao-holder":p.proof}:{};}
type Limits={tier:"free"|"holder"|"whale";scans:{limit:number;used:number;unlimited:boolean};asks:{limit:number;used:number};thresholds:{holder:number;whale:number}};
const fmt=(n:number)=>n>=1e6?`${n/1e6}M`:String(n);
export function HolderAccess({onReady}:{onReady:(ready:boolean)=>void}){
  const wallet=useMopaoWallet();const qc=useQueryClient();const address=wallet.authenticated?wallet.evmAddress:undefined;
  const [stamp,setStamp]=useState(0);
  const q=useQuery({queryKey:['analyst-access'],queryFn:async()=>{const r=await fetch('/api/analyst/access');if(!r.ok)throw Error('Access unavailable');return r.json() as Promise<{enabled:boolean}>;},staleTime:60000,retry:1});
  useEffect(()=>{onReady(q.data?.enabled===true);},[q.data,onReady]);
  // One quiet signature a day, made by the Mopao wallet. No popup, nothing is sent on chain.
  useEffect(()=>{
    if(!address||!wallet.authenticated)return;
    const have=readProof();if(have&&have.address===address.toLowerCase()){setStamp(s=>s+1);return;}
    let live=true;
    wallet.signText(proofText(address)).then(sig=>{if(!live)return;localStorage.setItem(HOLDER_KEY,JSON.stringify({address:address.toLowerCase(),day:today(),proof:`${address}.${sig}`}));setStamp(s=>s+1);qc.invalidateQueries({queryKey:['analyst-limits']});}).catch(()=>{});
    return()=>{live=false;};
  },[address,wallet.authenticated]);// eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{const f=()=>qc.invalidateQueries({queryKey:['analyst-limits']});window.addEventListener('mopao:chat-done',f);return()=>window.removeEventListener('mopao:chat-done',f);},[qc]);
  const limits=useQuery({queryKey:['analyst-limits',stamp,address],enabled:q.data?.enabled===true,queryFn:async()=>{const r=await fetch('/api/analyst/limits',{headers:holderHeaders()});if(!r.ok)throw Error('limits');return r.json() as Promise<Limits>;},staleTime:15000,retry:0});
  if(!q.data?.enabled)return <div className="glass p-4 text-sm text-ink-2">{q.isPending?'Connecting to Mopao AI…':'Mopao AI is temporarily unavailable. Please try again later.'}</div>;
  const l=limits.data;if(!l)return null;
  const scans=l.scans.unlimited?'Unlimited scans':`${Math.max(0,l.scans.limit-l.scans.used)} of ${l.scans.limit} scans left`;
  const asks=`${Math.max(0,l.asks.limit-l.asks.used)} of ${l.asks.limit} AI questions left`;
  const hint=l.tier==='free'?`Hold ${fmt(l.thresholds.holder)} $MOPAO for more, ${fmt(l.thresholds.whale)} for the most.`:l.tier==='holder'?`Hold ${fmt(l.thresholds.whale)} $MOPAO for unlimited scans and 15 questions.`:'';
  const tier=l.tier==='whale'?'Top holder':l.tier==='holder'?'Holder':null;
  return <div className="glass-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-[12px] text-ink-2">
    {tier&&<span className="text-gold">{tier}</span>}<span>{scans}</span><span>{asks}</span><span className="text-ink-3">Resets 00:00 UTC</span>{hint&&<span className="text-ink-3">{hint}</span>}
  </div>;
}
