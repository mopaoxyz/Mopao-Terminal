import { useEffect } from "react";
import { useAccount } from "wagmi";
import { Link } from "react-router-dom";
import { CheckCheck } from "lucide-react";
import { useIsFetching,useQueryClient } from "@tanstack/react-query";
import { useOrderNotifications } from "../lib/order-notifications";
import { orderEventTitle } from "../lib/order-events";
export function OrderNotificationInbox({onClose}:{onClose:()=>void}){
 const {address}=useAccount();const {events,unread,markRead}=useOrderNotifications(address);
 const client=useQueryClient();const fetching=useIsFetching({queryKey:["stock-order-notifications",address?.toLowerCase()]});
 const sync=client.getQueryState(["stock-order-notifications",address?.toLowerCase()]);
 useEffect(()=>{if(unread)markRead();},[address,unread]);
 return <section className="mb-5"><div className="mb-3 flex items-center gap-2 text-[11px] uppercase tracking-wider text-ink-3"><CheckCheck size={14} className="text-up"/> Order Activity</div>
 <p className="mb-3 text-[11px] leading-relaxed text-ink-3">{address?sync?.status==="error"?"Order updates are temporarily unavailable. Retrying automatically; saved activity stays here.":fetching?"Checking your order status…":"Checks every 30 seconds while MOPAO is open. Activity is saved on this browser.":"Connect your wallet to track Limit Order updates."}</p>
 {events.length?<div className="space-y-2">{events.map(e=><Link key={e.id} to={`/stock?asset=${encodeURIComponent(e.symbol)}`} onClick={onClose} className="block rounded-2xl border border-line bg-surface-2/50 px-3 py-3 hover:border-up/30"><span className="block text-xs font-medium">{orderEventTitle(e)}</span><span className="mt-1 block text-[10px] text-ink-3">#{e.orderId} · Observed {new Date(e.observedAt).toLocaleString()}</span></Link>)}</div>:<p className="rounded-2xl border border-line px-3 py-4 text-xs text-ink-3">No order updates yet. Partial fills, fills, cancellations and expiry confirmations appear here.</p>}
 </section>;
}
