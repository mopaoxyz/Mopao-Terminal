import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type Coin, type RobinhoodPool } from "../../lib/api";
import { usd } from "../../lib/format";
import { Change } from "../ui/Change";
import { Card, CardTitle } from "../ui/Card";
import { ExplainButton } from "../ui/Explain";
import { Skeleton } from "../ui/Skeleton";
import clsx from "clsx";
import { useState } from "react";

function moverLabel(c: Coin | undefined): string | null {
  if (!c) return null;
  const ch = c.quote.percent_change_24h ?? 0;
  return `${c.symbol} ${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%`;
}

function List({ title, coins }: { title: string; coins: Coin[] }) {
  return (
    <div>
      <div className="mb-2 text-[11px] uppercase tracking-wider text-ink-3">{title}</div>
      <div className="divide-y divide-line">
        {coins.map((c) => (
          <Link key={c.id} to={`/coin/${c.id}`} className="-mx-2 flex items-center justify-between rounded-xl px-2 py-2 hover:bg-surface-2">
            <div className="min-w-0">
              <div className="truncate text-[13px]">{c.name} <span className="text-ink-3">{c.symbol}</span></div>
              <div className="font-mono text-[11px] text-ink-3">cap {usd(c.quote.market_cap, { compact: true })} · vol {usd(c.quote.volume_24h, { compact: true })}</div>
            </div>
            <div className="text-right">
              <div className="font-mono text-[13px]">{usd(c.quote.price)}</div>
              <Change value={c.quote.percent_change_24h} className="text-[12px]" />
            </div>
          </Link>
        ))}
        {coins.length === 0 && <div className="py-3 text-[12px] text-ink-3">No liquid movers right now.</div>}
      </div>
    </div>
  );
}

function RobinhoodList({ title, pools }: { title: string; pools: RobinhoodPool[] }) {
  return (
    <div>
      <div className="mb-2 text-[11px] uppercase tracking-wider text-ink-3">{title}</div>
      <div className="divide-y divide-line">
        {pools.map((pool) => {
          const token = pool.baseToken;
          return (
            <Link key={pool.address} to={`/robinhood/pool/${pool.address}`} className="-mx-2 flex items-center justify-between rounded-xl px-2 py-2 hover:bg-surface-2">
              <div className="min-w-0">
                <div className="truncate text-[13px]">{token.name ?? token.symbol ?? "Unknown"} <span className="text-ink-3">{token.symbol ?? "—"}</span></div>
                <div className="font-mono text-[11px] text-ink-3">liq {usd(pool.liquidityUsd, { compact: true })} · vol {usd(pool.volume24hUsd, { compact: true })}</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-[13px]">{usd(pool.priceUsd)}</div>
                <Change value={pool.priceChange24hPct} className="text-[12px]" />
              </div>
            </Link>
          );
        })}
        {pools.length === 0 && <div className="py-3 text-[12px] text-ink-3">No liquid Robinhood pools right now.</div>}
      </div>
    </div>
  );
}

export function Movers() {
  const [scope, setScope] = useState<"global" | "robinhood">("global");
  const { data, isLoading, dataUpdatedAt } = useQuery({ queryKey: ["movers"], queryFn: api.movers });
  const robinhood = useQuery({ queryKey: ["robinhood-pools", 1], queryFn: () => api.robinhoodPools(1), staleTime: 60_000, refetchInterval: 60_000 });
  const liquidPools = (robinhood.data?.pools ?? []).filter((pool) => (pool.liquidityUsd ?? 0) >= 50_000 && (pool.volume24hUsd ?? 0) >= 10_000);
  const gainers = [...liquidPools].filter((pool) => (pool.priceChange24hPct ?? 0) >= 0).sort((a, b) => (b.priceChange24hPct ?? -Infinity) - (a.priceChange24hPct ?? -Infinity)).slice(0, 6);
  const losers = [...liquidPools].filter((pool) => (pool.priceChange24hPct ?? 0) < 0).sort((a, b) => (a.priceChange24hPct ?? Infinity) - (b.priceChange24hPct ?? Infinity)).slice(0, 6);
  return (
    <Card className="lg:col-span-2">
      <CardTitle right={<div className="flex items-center gap-2"><div className="glass-2 pill flex p-0.5"><button onClick={() => setScope("global")} className={clsx("pill px-2.5 py-1 text-[11px]", scope === "global" ? "bg-gold-dim text-gold" : "text-ink-3")}>Global</button><button onClick={() => setScope("robinhood")} className={clsx("pill px-2.5 py-1 text-[11px]", scope === "robinhood" ? "bg-gold-dim text-gold" : "text-ink-3")}>Robinhood</button></div><ExplainButton topic="movers" live={scope === "global" && data ? { asOf: dataUpdatedAt ? new Date(dataUpdatedAt).toISOString() : null, extra: { topGainer: moverLabel(data.gainers[0]), topLoser: moverLabel(data.losers[0]) } } : undefined} /></div>}>Movers that matter</CardTitle>
      <div className="mb-3 text-[11px] text-ink-3">{scope === "global" ? "CoinMarketCap · 24h · cap ≥ $50M · volume ≥ $5M" : "MOPAO Market · Robinhood Chain · liquid pools ranked by 24h move"}</div>
      {scope === "global" && (isLoading || !data) ? (
        <Skeleton className="h-[280px]" />
      ) : scope === "robinhood" && robinhood.isLoading ? (
        <Skeleton className="h-[280px]" />
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          {scope === "global" && data ? <><List title="Gainers" coins={data.gainers.slice(0, 6)} /><List title="Losers" coins={data.losers.slice(0, 6)} /></> : <><RobinhoodList title="Gainers" pools={gainers} /><RobinhoodList title="Losers" pools={losers} /></>}
        </div>
      )}
    </Card>
  );
}
