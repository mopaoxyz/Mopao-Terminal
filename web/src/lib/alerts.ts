/**
 * Local alerts. Stored in localStorage, evaluated in the browser against the same
 * live data the screens already fetch, delivered as browser notifications and an
 * in-app toast. No server state.
 */
import { useCallback, useEffect, useState } from "react";
import { createId } from "./ids";
import { selectMarketMover,MOVER_COOLDOWN,type MarketMover } from "./market-movers";

export type AlertKind = "price" | "fear_greed" | "btc_dominance" | "top_gainer" | "top_loser";
export interface Alert {
  id: string;
  kind: AlertKind;
  coinId?: number;
  symbol?: string;
  op: "above" | "below";
  value: number;
  createdAt: string;
  triggeredAt?: string;
  triggeredValue?: number;
  scope?:"global"|"robinhood"|"stock";
  assetKey?:string;
  href?:string;
  cooldowns?:Record<string,number>;
  lastNotifiedAt?:number;
}

const KEY = "mopao.alerts.v1";
const listeners = new Set<() => void>();

export function readAlerts(): Alert[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Alert[]) : [];
  } catch {
    return [];
  }
}

export function writeAlerts(list: Alert[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>(readAlerts);
  useEffect(() => {
    const l = () => setAlerts(readAlerts());
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  const add = useCallback((a: Omit<Alert, "id" | "createdAt">) => {
    if(readAlerts().some(old=>old.kind===a.kind&&old.scope===a.scope&&old.coinId===a.coinId&&old.assetKey===a.assetKey&&old.value===a.value&&old.op===a.op&&!old.triggeredAt))return;
    writeAlerts([...readAlerts(), { ...a, id: createId(), createdAt: new Date().toISOString() }]);
  }, []);
  const remove = useCallback((id: string) => writeAlerts(readAlerts().filter((a) => a.id !== id)), []);
  const reset = useCallback((id: string) => writeAlerts(readAlerts().map((a) => (a.id === id ? { ...a, triggeredAt: undefined, triggeredValue: undefined } : a))), []);
  return { alerts, add, remove, reset };
}

export function describeAlert(a: Alert): string {
  if(a.kind==="top_gainer"||a.kind==="top_loser")return `${a.kind==="top_gainer"?"Top Gainer":"Top Loser"} · ${a.scope==="robinhood"?"Robinhood":"Global"} · ${a.value}%+ in 24h`;
  const target = a.kind === "price" ? `$${a.value.toLocaleString("en-US", { maximumFractionDigits: 6 })}` : a.kind === "btc_dominance" ? `${a.value}%` : `${a.value}`;
  const subject = a.kind === "price" ? a.symbol ?? "price" : a.kind === "btc_dominance" ? "BTC dominance" : "Fear & Greed";
  return `${subject} ${a.op} ${target}`;
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try { return (await Notification.requestPermission()) === "granted"; } catch { return false; }
}

/** Evaluate alerts against fresh values. Returns the alerts that fired this pass. */
export function evaluate(values: { prices: Map<number, number>; assetPrices?:Map<string,number>; fearGreed?: number; btcDominance?: number; globalMovers?:MarketMover[]; robinhoodMovers?:MarketMover[] }): Alert[] {
  const list = readAlerts();
  const fired: Alert[] = [];
  const now = new Date().toISOString();
  const next = list.map((a) => {
    if(a.kind==="top_gainer"||a.kind==="top_loser"){
      if(a.lastNotifiedAt&&Date.now()-a.lastNotifiedAt<60*60000)return a;
      const candidate=selectMarketMover((a.scope==="robinhood"?values.robinhoodMovers:values.globalMovers)??[],a.kind,a.value,Date.now());
      if(!candidate||Date.now()-(a.cooldowns?.[candidate.key]??0)<MOVER_COOLDOWN)return a;
      const cooldowns=Object.fromEntries(Object.entries(a.cooldowns??{}).filter(([,at])=>Date.now()-at<MOVER_COOLDOWN));cooldowns[candidate.key]=Date.now();
      fired.push({...a,symbol:candidate.symbol,triggeredAt:now,triggeredValue:candidate.change,href:candidate.href});
      return {...a,cooldowns,lastNotifiedAt:Date.now()};
    }
    if (a.triggeredAt) return a;
    const current = a.kind === "price" ? (a.assetKey ? values.assetPrices?.get(a.assetKey) : a.coinId !== undefined ? values.prices.get(a.coinId) : undefined) : a.kind === "fear_greed" ? values.fearGreed : values.btcDominance;
    if (current === undefined||!Number.isFinite(current)) return a;
    const hit = a.op === "above" ? current >= a.value : current <= a.value;
    if (!hit) return a;
    const t = { ...a, triggeredAt: now, triggeredValue: current };
    fired.push(t);
    return t;
  });
  if (fired.length) writeAlerts(next);
  return fired;
}
