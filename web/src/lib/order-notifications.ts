import { useEffect,useState } from "react";
import { emptyOrderState,type OrderEventState,type OrderObservation } from "./order-events";
const EVENT="mopao-order-notifications";
const key=(wallet:string)=>`mopao.orders.notifications.v1:${wallet.toLowerCase()}`;
const memory=new Map<string,OrderEventState>();
export function readOrderState(wallet?:string):OrderEventState {
 if(!wallet)return emptyOrderState();
 try{const s=JSON.parse(localStorage.getItem(key(wallet))??"null");return s&&typeof s.initialized==="boolean"&&s.orders&&Array.isArray(s.events)?s:memory.get(key(wallet))??emptyOrderState();}catch{return memory.get(key(wallet))??emptyOrderState();}
}
export function saveOrderState(wallet:string,state:OrderEventState){memory.set(key(wallet),state);try{localStorage.setItem(key(wallet),JSON.stringify(state));}catch{/* Keep session state if persistent storage is denied. */}window.dispatchEvent(new Event(EVENT));}
export function useOrderNotifications(wallet?:string){
 const [snapshot,setState]=useState(()=>({wallet,state:readOrderState(wallet)}));
 useEffect(()=>{const update=()=>setState({wallet,state:readOrderState(wallet)});update();window.addEventListener(EVENT,update);window.addEventListener("storage",update);return()=>{window.removeEventListener(EVENT,update);window.removeEventListener("storage",update);};},[wallet]);
 const state=snapshot.wallet===wallet?snapshot.state:readOrderState(wallet);
 return {events:state.events,unread:state.events.filter(e=>!e.read).length,markRead:()=>{if(wallet){const current=readOrderState(wallet);saveOrderState(wallet,{...current,events:current.events.map(e=>({...e,read:true}))});}}};
}
export function trackSubmittedOrder(wallet:string,order:OrderObservation){const state=readOrderState(wallet);saveOrderState(wallet,{...state,initialized:true,orders:{...state.orders,[order.id]:order}});}
export function openNotifications(){window.dispatchEvent(new Event("mopao-open-notifications"));}
