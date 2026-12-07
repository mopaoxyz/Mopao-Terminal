/**
 * Mounted once in the shell. Re-evaluates local alerts every minute against the
 * overview and top-200 data, fires browser notifications, and shows a toast.
 */
import { useEffect, useState } from "react";
import { useQueries,useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { BellRing, X } from "lucide-react";
import { api } from "../lib/api";
import { evaluate, describeAlert,useAlerts, type Alert } from "../lib/alerts";
import { addMarketNotices } from "../lib/market-notifications";
import { openNotifications } from "../lib/order-notifications";
import { MopaoMark } from "./ui/MopaoMark";

export function AlertsWatcher() {
  const {alerts}=useAlerts();
  const needsGlobal=alerts.some(a=>a.kind==="fear_greed"||a.kind==="btc_dominance"||!a.scope||a.scope==="global");
  const needsRobinhood=alerts.some(a=>a.scope==="robinhood");
  const needsStock=alerts.some(a=>a.scope==="stock");
  const overview = useQuery({ queryKey: ["overview"], queryFn: api.overview, refetchInterval: 60_000,enabled:needsGlobal });
  const coins = useQuery({ queryKey: ["coins", 200], queryFn: () => api.coins(200), refetchInterval: 60_000,enabled:needsGlobal });
  const pools=useQuery({queryKey:["robinhood-pool-archive"],queryFn:api.robinhoodPoolArchive,refetchInterval:60000,enabled:needsRobinhood});
  const livePage=useQuery({queryKey:["robinhood-pools",1],queryFn:()=>api.robinhoodPools(1),refetchInterval:60000,enabled:needsRobinhood});
  const priceIds=[...new Set(alerts.filter(a=>a.kind==="price"&&!a.triggeredAt&&a.coinId&&!coins.data?.coins.some(c=>c.id===a.coinId)).map(a=>a.coinId!))];
  const targets=useQuery({queryKey:["notification-coin-prices",priceIds.join(',')],queryFn:()=>api.coinsByIds(priceIds),enabled:priceIds.length>0,refetchInterval:60000});
  const poolTargets=[...new Set(alerts.filter(a=>a.kind==="price"&&!a.triggeredAt&&a.assetKey?.startsWith('pool:')).map(a=>a.assetKey!.slice(5)))];
  const targetPools=useQueries({queries:poolTargets.map(address=>({queryKey:["robinhood-pool",address],queryFn:()=>api.robinhoodPool(address),refetchInterval:60000,staleTime:30000}))});
  const targetPoolStamp=targetPools.map(q=>q.dataUpdatedAt).join(',');
  const stocks=useQuery({queryKey:["stock-preview"],queryFn:async()=>{const r=await fetch('/api/stock-preview');if(!r.ok)throw new Error('Stock data unavailable');return r.json() as Promise<{stocks:Array<{symbol:string;bid:number|null;ask:number|null;generatedAt:string}>}>;},refetchInterval:60000,enabled:needsStock});
  const [toasts, setToasts] = useState<Alert[]>([]);

  useEffect(() => {
    let cancelled=false;
    const run=()=>{
    if(cancelled)return;
    const fresh=(at?:string,maxAge=30*60000)=>{const age=Date.now()-Date.parse(at??'');return Number.isFinite(age)&&age>=-60000&&age<=maxAge;};
    const liveCoins=(coins.data?.coins??[]).filter(c=>fresh(c.quote.last_updated??coins.data?.updatedAt));
    const prices = new Map(liveCoins.map((c) => [c.id, c.quote.price ?? NaN]));
    for(const c of targets.data?.coins??[])if(fresh(c.quote.last_updated??targets.data?.updatedAt)&&c.quote.price!=null)prices.set(c.id,c.quote.price);
    const poolRows=new Map((pools.data?.pools??[]).map(p=>[p.address,{...p,dataUpdatedAt:p.dataUpdatedAt??pools.data?.updatedAt}]));
    for(const p of livePage.data?.pools??[]){const at=p.dataUpdatedAt??livePage.data?.updatedAt,old=poolRows.get(p.address);if(!old||Date.parse(at??'')>=Date.parse(old.dataUpdatedAt??''))poolRows.set(p.address,{...p,dataUpdatedAt:at});}
    const livePools=[...poolRows.values()].filter(p=>fresh(p.dataUpdatedAt));
    const assetPrices=new Map<string,number>();
    for(const p of livePools)if(p.priceUsd!=null&&p.priceUsd>0)assetPrices.set(`pool:${p.address.toLowerCase()}`,p.priceUsd);
    for(const q of targetPools){const p=q.data;if(p&&fresh(p.dataUpdatedAt)&&p.priceUsd!=null&&p.priceUsd>0)assetPrices.set(`pool:${p.address.toLowerCase()}`,p.priceUsd);}
    for(const s of stocks.data?.stocks??[])if(fresh(s.generatedAt)&&s.bid!=null&&s.ask!=null)assetPrices.set(`stock:${s.symbol}`,(s.bid+s.ask)/2);
    const fired = evaluate({ prices,assetPrices,fearGreed:overview.data&&fresh(overview.data.fearGreed.timestamp??overview.data.updatedAt,48*3600000)?overview.data.fearGreed.value:undefined,btcDominance:overview.data&&fresh(overview.data.global.last_updated??overview.data.updatedAt)?overview.data.global.btc_dominance:undefined,
      globalMovers:liveCoins.map(c=>({key:String(c.id),symbol:c.symbol,change:c.quote.percent_change_24h??NaN,volume:c.quote.volume_24h,updatedAt:c.quote.last_updated??coins.data!.updatedAt,href:`/coin/${c.id}`})),
      robinhoodMovers:livePools.filter(p=>!p.baseToken.isTokenizedStock).map(p=>({key:p.baseToken.address.toLowerCase(),symbol:p.baseToken.symbol??p.name,change:p.priceChange24hPct??NaN,volume:p.volume24hUsd,liquidity:p.liquidityUsd,updatedAt:p.dataUpdatedAt??pools.data!.updatedAt,href:`/robinhood/pool/${p.address}`}))
    });
    if (fired.length === 0) return;
    setToasts((t) => [...t, ...fired]);
    addMarketNotices(fired.map(a=>({id:`${a.id}:${a.triggeredAt}:${a.symbol??a.kind}`,title:a.kind==='top_gainer'||a.kind==='top_loser'?`${a.symbol} ${(a.triggeredValue??0)>0?'+':''}${a.triggeredValue?.toFixed(2)}% · ${a.kind==='top_gainer'?'Top Gainer':'Top Loser'}`:describeAlert(a),detail:a.kind==='top_gainer'||a.kind==='top_loser'?`${a.scope==='robinhood'?'Robinhood Chain':'Global Market'} · 24h change`:`Observed ${a.triggeredValue?.toLocaleString('en-US',{maximumFractionDigits:8})}`,href:a.href??(a.coinId?`/coin/${a.coinId}`:'/'),observedAt:Date.parse(a.triggeredAt!),read:false})));
    for (const a of fired) {
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          new Notification("MOPAO Protocol alert", { body: `${describeAlert(a)} · now ${a.triggeredValue}`, icon: "/mopao-favicon.png" });
        }
      } catch { /* ignore */ }
    }
    };
    if(navigator.locks)void navigator.locks.request("mopao-market-alert-evaluation",run).catch(()=>{if(!cancelled)run();});else run();
    return()=>{cancelled=true;};
  }, [overview.data, coins.data,pools.data,livePage.data,stocks.data,targets.data,targetPoolStamp,alerts]);

  useEffect(() => {
    if (toasts.length === 0) return;
    const t = setTimeout(() => setToasts((x) => x.slice(1)), 8000);
    return () => clearTimeout(t);
  }, [toasts]);

  return (
    <div className="pointer-events-none fixed right-4 top-4 z-40 flex w-[min(360px,calc(100vw-32px))] flex-col gap-2">
      <AnimatePresence>
        {toasts.map((a) => (
          <motion.div key={a.id + (a.triggeredAt ?? "")} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="glass pointer-events-auto flex items-start gap-3 p-3">
            <MopaoMark size={36} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-gold"><BellRing size={12} /> Alert</div>
              <button type="button" onClick={openNotifications} className="text-left text-[13px]">{a.kind==='top_gainer'||a.kind==='top_loser'?`${a.symbol} · ${a.kind==='top_gainer'?'Top Gainer':'Top Loser'}`:describeAlert(a)}</button>
              <div className="font-mono text-[11px] text-ink-3">now {a.kind === "price" ? `$${a.triggeredValue?.toLocaleString("en-US", { maximumFractionDigits: 4 })}` : a.triggeredValue}</div>
            </div>
            <button onClick={() => setToasts((x) => x.filter((y) => y !== a))} className="text-ink-3 hover:text-ink" aria-label="Dismiss"><X size={14} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
