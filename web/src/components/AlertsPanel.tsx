/**
 * Slide-over panel listing local alerts, with a form for market-level alerts.
 */
import { useEffect,useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Trash2, RotateCcw, X, Plus, BadgeCheck } from "lucide-react";
import clsx from "clsx";
import { useAlerts, describeAlert, ensureNotificationPermission, type AlertKind } from "../lib/alerts";
import type { MopaoListing } from "../lib/api";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useMarketNotices } from "../lib/market-notifications";
import { OrderNotificationInbox } from "./OrderNotificationInbox";
import { MopaoSelect } from "./ui/MopaoSelect";

export function AlertsPanel({ open, onClose, listings = [], unseenListingAddresses = new Set<string>() }: { open: boolean; onClose: () => void; listings?: MopaoListing[]; unseenListingAddresses?: ReadonlySet<string> }) {
  const { alerts, add, remove, reset } = useAlerts();
  const [kind, setKind] = useState<AlertKind>("top_gainer");
  const [op, setOp] = useState<"above" | "below">("below");
  const [value, setValue] = useState("10");
  const [scope,setScope]=useState<"global"|"robinhood"|"stock">("robinhood");
  const [asset,setAsset]=useState("");
  const [formError,setFormError]=useState("");
  const {notices,unread,markRead}=useMarketNotices();
  useEffect(()=>{if(open&&unread)markRead();},[open,unread]);
  const coins=useQuery({queryKey:["coins",200],queryFn:()=>api.coins(200),enabled:open&&kind==="price"&&scope==="global",staleTime:60000});
  const pools=useQuery({queryKey:["robinhood-pool-archive"],queryFn:api.robinhoodPoolArchive,enabled:open&&kind==="price"&&scope==="robinhood",staleTime:60000});
  const stocks=useQuery({queryKey:["stock-preview"],queryFn:async()=>{const r=await fetch('/api/stock-preview');if(!r.ok)throw new Error('Stock unavailable');return r.json() as Promise<{stocks:Array<{symbol:string;name:string}>}>;},enabled:open&&kind==="price"&&scope==="stock",staleTime:15000});
  const options=scope==="global"?(coins.data?.coins??[]).map(c=>({value:String(c.id),label:`${c.name} · ${c.symbol}`})):scope==="stock"?(stocks.data?.stocks??[]).map(c=>({value:c.symbol,label:`${c.name} · ${c.symbol}`})):(pools.data?.pools??[]).filter(p=>!p.baseToken.isTokenizedStock).map(p=>({value:p.address.toLowerCase(),label:`${p.baseToken.name??p.name} · ${p.baseToken.symbol??''}`}));
  const mover=kind==="top_gainer"||kind==="top_loser";
  const [perm, setPerm] = useState<boolean | null>(null);

  const submit = async () => {
    const v=Number(value);setFormError("");
    if(!value.trim()||!Number.isFinite(v)||(kind==="fear_greed"?(v<0||v>100):v<=0)||(kind==="btc_dominance"&&v>100)){setFormError("Enter a valid target value.");return;}
    if(kind==="price"&&!options.some(o=>o.value===asset)){setFormError("Choose an asset first.");return;}
    const symbol=kind==="price"?(scope==="global"?coins.data?.coins.find(c=>String(c.id)===asset)?.symbol:scope==="stock"?asset:pools.data?.pools.find(p=>p.address.toLowerCase()===asset)?.baseToken.symbol??undefined):undefined;
    add({kind,op:mover?kind==="top_gainer"?"above":"below":op,value:v,scope:mover?(scope==="stock"?"robinhood":scope):kind==="price"?scope:undefined,symbol,coinId:kind==="price"&&scope==="global"?Number(asset):undefined,assetKey:kind==="price"&&scope!=="global"?`${scope==="stock"?"stock":"pool"}:${asset}`:undefined,href:kind==="price"?(scope==="global"?`/coin/${asset}`:scope==="stock"?`/stock?asset=${asset}`:`/robinhood/pool/${asset}`):undefined});
    if(!mover)setValue("");
    setPerm(await ensureNotificationPermission());
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[var(--color-overlay)] backdrop-blur-sm" onClick={onClose} />
          <motion.aside role="dialog" aria-modal="true" aria-label="Notifications and market alerts" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ type: "spring", stiffness: 320, damping: 32 }} className="glass absolute bottom-3 right-3 top-3 flex w-[min(400px,calc(100vw-24px))] flex-col overflow-hidden p-0">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2 font-display text-[18px]"><Bell size={16} className="text-gold" /> Notifications</div>
              <button onClick={onClose} className="text-ink-3 hover:text-ink" aria-label="Close"><X size={16} /></button>
            </div>
            <div className="scroll-thin flex-1 overflow-y-auto p-4">
              <OrderNotificationInbox onClose={onClose}/>
              {listings.length > 0 && <section className="mb-5">
                <div className="mb-2 flex items-center justify-between"><div className="text-[11px] uppercase tracking-wider text-ink-3">New on MOPAO</div><BadgeCheck size={13} className="text-up" /></div>
                <div className="space-y-2">
                  {[...listings].sort((a, b) => Date.parse(b.listedAt) - Date.parse(a.listedAt)).slice(0, 5).map((listing) => {
                    const image = listing.pool.baseToken.imageUrl;
                    const isNew = unseenListingAddresses.has(listing.tokenAddress.toLowerCase());
                    return <Link key={listing.tokenAddress} to={`/robinhood/pool/${encodeURIComponent(listing.poolAddress)}`} onClick={onClose} className="glass-2 flex items-center gap-3 rounded-2xl px-3 py-2.5 transition hover:border-up/30 hover:bg-surface-2">
                      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 font-mono text-[11px] text-ink-2">{listing.symbol.slice(0, 1).toUpperCase()}{image && <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} />}</span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{listing.name} <span className="text-ink-3">{listing.symbol}</span></span><span className="mt-0.5 flex items-center gap-1 text-[10.5px] text-ink-3"><BadgeCheck size={10} className="text-up" /> has been listed on MOPAO Protocol</span></span>
                      {isNew && <span className="shrink-0 rounded-full bg-up-dim px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-up">New</span>}
                    </Link>;
                  })}
                </div>
              </section>}
              <section className="mb-5"><h3 className="mb-2 text-[11px] uppercase tracking-wider text-ink-3">Market Activity</h3>
                {notices.length?<div className="space-y-2">{notices.map(n=><Link key={n.id} to={n.href} onClick={onClose} className="block rounded-2xl border border-line bg-surface-2/50 p-3"><span className="block text-xs font-medium">{n.title}</span><span className="mt-1 block text-[10px] text-ink-3">{n.detail} · {new Date(n.observedAt).toLocaleString()}</span></Link>)}</div>:<p className="rounded-2xl border border-line p-3 text-xs leading-relaxed text-ink-3">Choose the updates you want below. Market notifications will appear here.</p>}
              </section>
              <h3 className="mb-2 text-[11px] uppercase tracking-wider text-ink-3">Your Notifications</h3>
              <div className="space-y-2">
                {alerts.map((a) => (
                  <div key={a.id} className={clsx("glass-2 flex items-center gap-3 rounded-2xl px-3 py-2.5", a.triggeredAt && "border-gold/40")}>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px]">{describeAlert(a)}</div>
                      <div className="font-mono text-[11px] text-ink-3">{a.triggeredAt ? `fired ${new Date(a.triggeredAt).toLocaleString()} at ${a.triggeredValue}` : a.kind==="top_gainer"||a.kind==="top_loser"?"Automatic - checks every minute":"Watching - checks every minute"}</div>
                    </div>
                    {a.triggeredAt && <button onClick={() => reset(a.id)} className="text-ink-3 hover:text-ink" title="Re-arm" aria-label="Re-arm"><RotateCcw size={14} /></button>}
                    <button onClick={() => remove(a.id)} className="text-ink-3 hover:text-down" aria-label="Delete"><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            </div>
            <div className="max-h-[48dvh] shrink-0 overflow-y-auto border-t border-line p-4">
              <div className="mb-3 text-[11px] uppercase tracking-wider text-ink-3">Add Notification</div>
              <div className="space-y-3">
                <MopaoSelect inlineMenu label="Notification type" value={kind} onChange={next=>{setKind(next as AlertKind);setValue(next==="top_gainer"||next==="top_loser"?"10":"");setFormError("");}} options={[{value:"top_gainer",label:"Top Gainer"},{value:"top_loser",label:"Top Loser"},{value:"price",label:"Price Target"},{value:"fear_greed",label:"Fear & Greed"},{value:"btc_dominance",label:"BTC Dominance"}]}/>
                {(mover||kind==="price")&&<MopaoSelect inlineMenu label="Market" value={mover&&scope==="stock"?"robinhood":scope} onChange={next=>{setScope(next as typeof scope);setAsset("");}} options={[{value:"robinhood",label:"Robinhood Chain"},{value:"global",label:"Global Market"},...(!mover?[{value:"stock",label:"Stock"}]:[])]}/>}
                {kind==="price"&&<MopaoSelect inlineMenu searchable label="Asset" value={asset} onChange={setAsset} options={[{value:"",label:"Choose an asset"},...options]}/>}
                <div className="flex items-center gap-2">{!mover&&<MopaoSelect inlineMenu compact label="Condition" value={op} onChange={next=>setOp(next as typeof op)} options={[{value:"above",label:"Above"},{value:"below",label:"Below"}]}/>}<label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-surface-2 px-3"><input aria-label={mover?"Minimum 24 hour change percentage":"Notification target"} value={value} onChange={e=>setValue(e.target.value)} inputMode="decimal" placeholder={mover?"Min. 24h change":"Target value"} className="min-h-10 w-full min-w-0 bg-transparent font-mono text-base sm:text-sm outline-none"/>{(mover||kind==="btc_dominance")&&<span className="text-xs text-ink-3">%</span>}</label><button type="button" onClick={()=>void submit()} className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-up px-4 text-xs font-medium text-bg"><Plus size={13}/>Add</button></div>
              </div>
              {mover&&<p className="mt-2 text-[10px] leading-relaxed text-ink-3">Leading 24h mover above your threshold. At most one update per hour; the same asset once every 6 hours.</p>}
              {kind==="price"&&scope==="stock"&&<p className="mt-2 text-[10px] text-ink-3">Uses the Stock reference midpoint in USD.</p>}
              {formError&&<p role="alert" className="mt-2 text-xs text-down">{formError}</p>}
              {perm===false&&<p className="mt-2 text-[10px] text-ink-3">Browser notifications are unavailable. Updates still appear here.</p>}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
