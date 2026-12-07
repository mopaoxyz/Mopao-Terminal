import {useEffect} from "react";
import {useQuery} from "@tanstack/react-query";
export const HOLDER_KEY="mopao.holderSession";
export function holderHeaders():Record<string,string>{return {};}
export function HolderAccess({onReady}:{onReady:(ready:boolean)=>void}){const q=useQuery({queryKey:['analyst-access'],queryFn:async()=>{const r=await fetch('/api/analyst/access');if(!r.ok)throw Error('Access unavailable');return r.json() as Promise<{enabled:boolean}>;},staleTime:60000,retry:1});useEffect(()=>{onReady(q.data?.enabled===true);},[q.data,onReady]);if(q.data?.enabled)return null;return <div className="glass p-4 text-sm text-ink-2">{q.isPending?'Connecting to Mopao AI…':'Mopao AI is temporarily unavailable. Please try again later.'}</div>;}
