/** Confirmed provider observations only. Missing orders and local clocks never imply a status. */
export type OrderStatus = "active" | "filled" | "cancelled" | "expired";
export interface OrderObservation { id:string; symbol:string; side:"buy"|"sell"; status:OrderStatus; filled:string }
export interface OrderEvent { id:string; orderId:string; symbol:string; side:"buy"|"sell"; kind:"partial"|"filled"|"cancelled"|"expired"; observedAt:number; read:boolean }
export interface OrderEventState { initialized:boolean; orders:Record<string,OrderObservation>; events:OrderEvent[] }
export const emptyOrderState = ():OrderEventState => ({initialized:false,orders:{},events:[]});
export function reconcileOrders(state:OrderEventState, observations:OrderObservation[], now:number):{state:OrderEventState; added:OrderEvent[]} {
 const orders={...state.orders},added:OrderEvent[]=[],keys=new Set(state.events.map(e=>e.id));
 for(const next of observations){
  const prev=orders[next.id];
  if(!/^\d+$/.test(next.filled)||prev&&!/^\d+$/.test(prev.filled))continue;
  // Terminal states cannot regress because an older network response arrives later.
  if(prev&&prev.status!=="active")continue;
  let kind:OrderEvent["kind"]|undefined;
  if(state.initialized&&prev){
   if(next.status!=="active")kind=next.status;
   else if(BigInt(next.filled)>BigInt(prev.filled))kind="partial";
  }
  orders[next.id]=prev&&next.status==="active"&&BigInt(next.filled)<BigInt(prev.filled)?{...next,filled:prev.filled}:next;
  if(kind){const id=`${next.id}:${kind}:${kind==="partial"?next.filled:"final"}`;if(!keys.has(id)){keys.add(id);added.push({id,orderId:next.id,symbol:next.symbol,side:next.side,kind,observedAt:now,read:false});}}
 }
 // Retain active orders even if absent from a paginated or interrupted provider response.
 const retained=Object.fromEntries(Object.entries(orders).filter(([,o])=>o.status==="active").concat(Object.entries(orders).filter(([,o])=>o.status!=="active").slice(-500)));
 return {state:{initialized:true,orders:retained,events:[...added.reverse(),...state.events].slice(0,100)},added};
}
export function orderEventTitle(e:Pick<OrderEvent,"symbol"|"side"|"kind">){return `${e.symbol} limit ${e.side} ${e.kind==="partial"?"partially filled":e.kind}`;}
