import { StockDetail } from "./StockDetail";
import { StockSpotlight } from "../components/home/StockSpotlight";
import "./Stock.css";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Star } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StockTrend } from "../components/home/StockTrend";
import { Search } from "lucide-react";
import { MopaoSelect } from "../components/ui/MopaoSelect";
interface Stock { symbol: string; name: string; address: string; logo: string; bid: number | null; ask: number | null; underlyingHigh: number | null; underlyingLow: number | null; underlyingVolume: number | null; generatedAt: string; halted: boolean; multiplier: number }
const usd = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const mid = (s?: Stock) => s?.bid != null && s.ask != null ? (s.bid + s.ask) / 2 : null;
const compact = (n?: number | null) => n == null ? "—" : Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
const SECTOR: Record<string,string> = { NVDA:"Technology", AAPL:"Technology", MSFT:"Technology", AMZN:"Consumer", TSLA:"Consumer", GOOGL:"Technology", META:"Technology", AMD:"Technology", NFLX:"Consumer", COIN:"Technology" };
export default function StockPage() {
  const [params, setParams] = useSearchParams();
  const symbol = params.get("asset") ?? "NVDA";
  const setSymbol = (symbol: string) => setParams({ asset: symbol });
  
  const [view, setView] = useState("all");
  const [sort,setSort] = useState("selected");
  const [page,setPage]=useState(0);
  const [saved, setSaved] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("mopao-stock-watchlist") ?? "[]"); } catch { return []; } });
  function toggleSaved(symbol: string) { const next = saved.includes(symbol) ? saved.filter(s => s !== symbol) : [...saved, symbol]; setSaved(next); try { localStorage.setItem("mopao-stock-watchlist", JSON.stringify(next)); } catch { /* Optional local preference. */ } }
  const [search, setSearch] = useState("");
  const data = useQuery({ queryKey: ["stock-preview"], queryFn: async (): Promise<{ stocks: Stock[] }> => {
    const r = await fetch("/api/stock-preview"); const d = await r.json(); if (!r.ok) throw new Error(d.message || "Stock data unavailable"); return d;
  }, refetchInterval: 15000, retry: 1 });
  const selected = data.data?.stocks.find(s => s.symbol === symbol);
  const list = data.data?.stocks.filter(s => `${s.symbol} ${s.name}`.toLowerCase().includes(search.toLowerCase())) ?? [];
  const visible = list.filter(s => view === "saved" ? saved.includes(s.symbol) : view === "tech" ? SECTOR[s.symbol]==="Technology" : view === "consumer" ? SECTOR[s.symbol]==="Consumer" : true).sort((a,b)=>sort==="name"?a.name.localeCompare(b.name):sort==="price"?(mid(b)??-1)-(mid(a)??-1):sort==="volume"?(b.underlyingVolume??-1)-(a.underlyingVolume??-1):0);
  const pageCount=Math.max(1,Math.ceil(visible.length/20));
  const pageIndex=Math.min(page,pageCount-1);
  const pageRows=visible.slice(pageIndex*20,pageIndex*20+20);
  if (!params.has("asset")) return <div className="stock-market-page pb-10">
    <PageHeader eyebrow="Robinhood Chain · Stock Market" title="Stock Market" description="Explore and trade tokenized companies on Robinhood Chain." action={<StockSpotlight stocks={data.data?.stocks??[]} onOpen={setSymbol}/>} />
    <section className="stock-workspace">
      <div className="stock-market-toolbar"><div className="stock-market-tabs" role="group" aria-label="Stock market view">{[["all","All Stock"],["tech","Technology"],["consumer","Consumer"],["saved","Watchlist"]].map(([key,label])=><button key={key} type="button" aria-pressed={view===key} onClick={()=>setView(key)}>{key==="saved"&&<Star size={12}/>}<span>{label}</span></button>)}</div><div className="stock-market-tools"><label className="stock-market-search control-shell"><Search size={14}/><input aria-label="Search stock" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} placeholder="Company or symbol" className="embedded-control"/></label><div className="stock-sort"><MopaoSelect label="Sort stock" compact value={sort} onChange={value=>{setSort(value);setPage(0);}} options={[{value:"selected",label:"Featured"},{value:"name",label:"Company A–Z"},{value:"price",label:"Highest Price"},{value:"volume",label:"Share Volume"}]}/></div></div></div>
      {data.error && <div role="alert" className="p-4 text-xs text-down">{data.error.message} <button className="underline" onClick={() => void data.refetch()}>Retry</button></div>}
      <div className="stock-desktop-list"><table className="w-full min-w-[850px] text-left text-xs"><thead className="border-b border-line bg-bg-2 text-[10px] uppercase tracking-wide text-ink-3"><tr>{["#", "Stock", "", "Token Price", "Bid", "Ask", "Spread", "Share Volume", "Market Trend"].map((h,i) => <th key={i} className={`px-4 py-3 font-medium ${i > 2 ? "text-right" : ""}`}>{h}</th>)}</tr></thead><tbody>{pageRows.map((s,i) => <tr key={s.symbol} className="group border-b border-line last:border-b-0 hover:bg-surface-2/60"><td className="px-4 py-5 font-mono text-ink-3">{pageIndex*20+i+1}</td><td className="px-4 py-4"><button onClick={() => setSymbol(s.symbol)} className="flex items-center gap-3 text-left"><img src={s.logo} alt="" className="h-7 w-7 rounded-full" /><span className="stock-company"><span className="font-semibold group-hover:text-up">{s.name}<span className="stock-company-symbol">{s.symbol}</span></span></span></button></td><td><button onClick={() => toggleSaved(s.symbol)} aria-label={`${saved.includes(s.symbol) ? "Remove" : "Save"} ${s.symbol}`} className="p-2 text-ink-3 hover:text-up"><Star size={14} className={saved.includes(s.symbol) ? "fill-up text-up" : ""} /></button></td><td className="px-4 py-4 text-right font-mono font-semibold">{usd(mid(s))}</td><td className="px-4 py-4 text-right font-mono text-up">{usd(s.bid)}</td><td className="px-4 py-4 text-right font-mono text-down">{usd(s.ask)}</td><td className="px-4 py-4 text-right font-mono text-ink-3">{usd(s.ask != null && s.bid != null ? s.ask-s.bid : null)}</td><td className="px-4 py-4 text-right font-mono text-ink-2">{compact(s.underlyingVolume)}</td><td className="px-4 py-4"><div className="flex justify-end"><StockTrend symbol={s.symbol}/></div></td></tr>)}</tbody></table></div>
      <div className="stock-mobile-list divide-y divide-line">{pageRows.map(s => <div key={s.symbol} className="p-4"><div className="flex items-center justify-between gap-2"><button onClick={() => setSymbol(s.symbol)} className="flex min-w-0 items-center gap-3 text-left"><img src={s.logo} alt="" className="h-9 w-9 rounded-full" /><span><span className="block text-sm font-semibold">{s.name}</span><span className="text-[11px] text-ink-3">{s.symbol}</span></span></button><span className="font-mono text-sm">{usd(mid(s))}</span><button aria-label={`Save ${s.symbol}`} onClick={() => toggleSaved(s.symbol)} className="p-2 text-ink-3"><Star size={14} className={saved.includes(s.symbol) ? "fill-up text-up" : ""} /></button></div><div className="mt-4 flex justify-between text-[10px] text-ink-3"><span>Bid <span className="font-mono text-up">{usd(s.bid)}</span></span><span>Ask <span className="font-mono text-down">{usd(s.ask)}</span></span><span>Vol {compact(s.underlyingVolume)}</span></div></div>)}</div>
      {data.isPending && <div className="p-10 text-center text-xs text-ink-3">Loading official stock quotes…</div>}
      {!data.isPending && !data.error && visible.length === 0 && <div className="p-10 text-center text-xs text-ink-3">{view === "saved" ? "Save a stock with the star to add it here." : "No matching stock."}</div>}
      {pageCount>1&&<nav aria-label="Stock pages" className="flex items-center justify-end gap-3 border-t border-line px-4 py-3 text-[11px] text-ink-3"><button type="button" disabled={pageIndex===0} onClick={()=>setPage(pageIndex-1)} className="rounded-lg border border-line px-3 py-1.5 disabled:opacity-30">Previous</button><span>{pageIndex+1} / {pageCount}</span><button type="button" disabled={pageIndex+1===pageCount} onClick={()=>setPage(pageIndex+1)} className="rounded-lg border border-line px-3 py-1.5 disabled:opacity-30">Next</button></nav>}
    </section>
  </div>;

  return <StockDetail stock={selected} symbol={symbol} stocks={data.data?.stocks ?? []} onBack={() => setParams({})} onSelect={setSymbol} />;
}
