import {test} from "node:test";
import assert from "node:assert/strict";
import {emptyOrderState,reconcileOrders,type OrderObservation} from "../web/src/lib/order-events.ts";
const order:OrderObservation={id:"42",symbol:"NVDA",side:"buy",status:"active",filled:"0"};
test("first visit establishes a baseline without notifying historical orders",()=>{
 const result=reconcileOrders(emptyOrderState(),[order,{...order,id:"9",status:"filled"}],1);
 assert.equal(result.added.length,0);assert.equal(result.state.initialized,true);
});
test("partial fills and terminal confirmations each notify once across reopen",()=>{
 let state=reconcileOrders(emptyOrderState(),[order],1).state;
 let result=reconcileOrders(state,[{...order,filled:"100000000000000001"}],2);
 assert.equal(result.added[0].kind,"partial");state=JSON.parse(JSON.stringify(result.state));
 result=reconcileOrders(state,[{...order,filled:"100000000000000001"}],3);assert.equal(result.added.length,0);
 result=reconcileOrders(result.state,[{...order,status:"filled",filled:"200000000000000002"}],4);
 assert.equal(result.added.length,1);assert.equal(result.added[0].kind,"filled");
 result=reconcileOrders(result.state,[{...order,status:"filled",filled:"200000000000000002"}],5);assert.equal(result.added.length,0);
 assert.equal(result.state.events.length,2);
});
test("absence, provider failures and old active observations do not fabricate cancellation or expiry",()=>{
 const state=reconcileOrders(emptyOrderState(),[order],1).state;
 const absent=reconcileOrders(state,[],2);assert.equal(absent.added.length,0);assert.equal(absent.state.orders[order.id].status,"active");
 for(const status of ["cancelled","expired"] as const){const confirmed=reconcileOrders(absent.state,[{...order,status}],3);assert.equal(confirmed.added[0].kind,status);const late=reconcileOrders(confirmed.state,[order],4);assert.equal(late.state.orders[order.id].status,status);assert.equal(late.added.length,0);}
});
test("a submitted order can notify even when it fills before the first polling response",()=>{
 const state={...emptyOrderState(),initialized:true,orders:{[order.id]:order}};
 assert.equal(reconcileOrders(state,[{...order,status:"filled",filled:"1"}],1).added[0].kind,"filled");
});
