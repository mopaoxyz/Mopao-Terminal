import { useEffect,useState } from "react";
export interface MarketNotice { id:string; title:string; detail:string; href:string; observedAt:number; read:boolean }
const KEY="mopao.market-notifications.v1",EVENT="mopao-market-notifications";
let memory:MarketNotice[]=[];
export function readMarketNotices():MarketNotice[]{try{return JSON.parse(localStorage.getItem(KEY)??"null")??memory;}catch{return memory;}}
function save(list:MarketNotice[]){memory=list;try{localStorage.setItem(KEY,JSON.stringify(list));}catch{/* Session fallback. */}window.dispatchEvent(new Event(EVENT));}
export function addMarketNotices(list:MarketNotice[]){const old=readMarketNotices(),keys=new Set(old.map(e=>e.id));save([...list.filter(e=>!keys.has(e.id)).reverse(),...old].slice(0,100));}
export function useMarketNotices(){const [notices,set]=useState(readMarketNotices);useEffect(()=>{const update=()=>set(readMarketNotices());window.addEventListener(EVENT,update);window.addEventListener("storage",update);return()=>{window.removeEventListener(EVENT,update);window.removeEventListener("storage",update);};},[]);return {notices,unread:notices.filter(n=>!n.read).length,markRead:()=>save(readMarketNotices().map(n=>({...n,read:true})))};}
