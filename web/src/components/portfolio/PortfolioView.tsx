import { useMemo } from "react";
import { useAccount } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Wallet, Info } from "lucide-react";
import { formatEther } from "viem";
import { api, type CoinRow, type Portfolio, type RobinhoodPool, type RobinhoodWalletToken } from "../../lib/api";
import { robinhoodChain } from "../../lib/wallet";
import { usd } from "../../lib/format";
import { pct } from "../../lib/format";
import { useChartTheme, useEChart } from "../../lib/chart";
import clsx from "clsx";
import { Card, CardTitle } from "../ui/Card";
import { CoinAvatar } from "../ui/CoinAvatar";
import { WalletPanel } from "../wallet/WalletPanel";

function amount(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (n > 0 && n < 0.000001) return "<0.000001";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(n);
}

function tokenValue(token: RobinhoodWalletToken, pools?: RobinhoodPool[]): number | null {
  if (token.valueUsd !== null && Number.isFinite(token.valueUsd) && token.valueUsd >= 0) return token.valueUsd;
  const poolPrice = pools?.find((item) => item.baseToken.address.toLowerCase() === token.address.toLowerCase())?.priceUsd;
  const balance = Number(token.balance);
  const value = poolPrice !== null && poolPrice !== undefined && Number.isFinite(balance) ? poolPrice * balance : null;
  return value !== null && Number.isFinite(value) && value >= 0 ? value : null;
}

function AllocationChart({ rows }: { rows: Array<{ name: string; symbol: string; value: number | null }> }) {
  const chart = useChartTheme();
  const priced = rows.filter((row): row is typeof row & { value: number } => row.value !== null && row.value > 0);
  const total = priced.reduce((sum, row) => sum + row.value, 0);
  const option = useMemo(() => priced.length ? ({
    animationDuration: 450,
    tooltip: { ...chart.tooltipStyle, trigger: "item", formatter: (p: { name: string; value: number; percent: number }) => `${p.name}<br/><b>${usd(p.value)}</b> · ${p.percent.toFixed(1)}%` },
    graphic: [{ type: "text", left: "center", top: "40%", style: { text: usd(total), fill: chart.palette.ink, font: "600 17px 'JetBrains Mono', monospace", textAlign: "center" } }, { type: "text", left: "center", top: "53%", style: { text: "KNOWN VALUE", fill: chart.palette.ink3, font: "9px sans-serif", textAlign: "center" } }],
    series: [{ type: "pie", radius: ["58%", "78%"], center: ["50%", "48%"], avoidLabelOverlap: true, itemStyle: { borderColor: chart.palette.bg, borderWidth: 3, borderRadius: 4 }, label: { show: false }, emphasis: { scale: true, scaleSize: 5 }, data: priced.map((row) => ({ name: `${row.name} (${row.symbol})`, value: row.value })) }],
    color: ["#77d7a5", "#8fb7ff", "#c99cff", "#ef9f6f", "#7fd7e8", "#d78fb7", "#e7c46a"],
  }) : null, [priced, total, chart]);
  const ref = useEChart(option);
  if (!priced.length) return <div className="flex h-[120px] items-center justify-center text-[12px] text-ink-3">Waiting for priced assets</div>;
  return <div ref={ref} className="h-[174px] w-full" />;
}

function WalletHistoryChart({ portfolio }: { portfolio: Portfolio }) {
  const chart = useChartTheme();
  const values = portfolio.history.map((point) => ({ date: point.date.slice(5), value: point.value }));
  const option = useMemo(() => values.length >= 3 ? ({
    animationDuration: 450,
    grid: { left: 8, right: 8, top: 8, bottom: 22, containLabel: true },
    tooltip: { ...chart.tooltipStyle, trigger: "axis", valueFormatter: (value: number) => usd(value) },
    xAxis: { type: "category", data: values.map((point) => point.date), boundaryGap: false, ...chart.axisStyle, splitLine: { show: false } },
    yAxis: { type: "value", scale: true, ...chart.axisStyle, axisLabel: { ...chart.axisStyle.axisLabel, formatter: (value: number) => usd(value, { compact: true }) } },
    series: [{ name: "ETH reference value", type: "line", smooth: 0.2, showSymbol: false, data: values.map((point) => point.value), lineStyle: { color: chart.palette.gold, width: 2.5 }, itemStyle: { color: chart.palette.gold }, areaStyle: { color: "rgba(111,211,156,0.13)" } }],
  }) : null, [chart, values]);
  const ref = useEChart(option);
  return option ? <div ref={ref} className="h-[220px] w-full" /> : <div className="flex h-[220px] items-center justify-center text-[11.5px] text-ink-3">Historical wallet values are not available yet.</div>;
}

function SummaryTile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "up" | "down" }) {
  return <div className="glass-2 rounded-2xl p-3.5">
    <div className="text-[11px] text-ink-3">{label}</div>
    <div className={clsx("mt-1 font-display text-[23px] font-light leading-none", tone === "up" && "text-up", tone === "down" && "text-down")}>{value}</div>
    <div className="mt-1.5 text-[10.5px] text-ink-3">{sub}</div>
  </div>;
}

function poolPriceChange(tokenAddress: string, pools: RobinhoodPool[] | undefined): number | null {
  const pool = pools?.find((item) => item.baseToken.address.toLowerCase() === tokenAddress.toLowerCase() && item.priceChange24hPct !== null);
  return pool?.priceChange24hPct ?? null;
}

export function PortfolioView({ coins }: { coins: CoinRow[]; watchIds?: number[] }) {
  const account = useAccount();
  const onRobinhood = account.isConnected && account.chainId === robinhoodChain.id;
  const native = useQuery({
    queryKey: ["wallet-robinhood-native-balance", account.address],
    queryFn: () => api.robinhoodNativeBalance(account.address!),
    enabled: Boolean(account.address) && onRobinhood,
    staleTime: 15_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const tokens = useQuery({
    queryKey: ["wallet-robinhood-token-balances", account.address],
    queryFn: () => api.robinhoodWalletTokens(account.address!),
    enabled: Boolean(account.address) && onRobinhood,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const pools = useQuery({
    queryKey: ["portfolio-robinhood-market-prices"],
    queryFn: () => api.robinhoodPools(1),
    enabled: onRobinhood && Boolean(account.address),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const ethQuote = useQuery({
    queryKey: ["portfolio-native-eth-price"],
    queryFn: async () => (await api.coinsByIds([1027])).coins[0] ?? null,
    enabled: onRobinhood && Boolean(account.address) && !coins.some((coin) => coin.symbol.toUpperCase() === "ETH"),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });

  const nativeAmount = native.data ? formatEther(BigInt(native.data.balanceWei)) : null;
  const ethCoin = coins.find((coin) => coin.symbol.toUpperCase() === "ETH") ?? ethQuote.data;
  const nativePrice = ethCoin?.quote.price ?? null;
  const nativeChange = ethCoin?.quote.percent_change_24h ?? null;
  const nativeValue = nativeAmount !== null && nativePrice !== null ? Number(nativeAmount) * nativePrice : null;
  const ethHistory = useQuery({
    queryKey: ["portfolio-live-analysis", account.address, nativeAmount],
    queryFn: () => api.portfolio([{ id: 1027, amount: Number(nativeAmount) }]),
    enabled: onRobinhood && nativeAmount !== null && Number(nativeAmount) > 0,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const walletTokens = tokens.data?.tokens ?? [];
  const pricedTokenValues = walletTokens.map((token) => tokenValue(token, pools.data?.pools)).filter((value): value is number => value !== null);
  const knownValue = pricedTokenValues.reduce((sum, value) => sum + value, 0) + (nativeValue ?? 0);
  const unpricedCount = walletTokens.filter((token) => tokenValue(token, pools.data?.pools) === null).length + (nativeAmount !== null && nativeValue === null ? 1 : 0);
  const rows = useMemo(() => {
    const list: Array<{ key: string; name: string; symbol: string; balance: string; value: number | null; address: string; icon: string | null; native?: boolean; kind?: string; marketUrl?: string }> = [];
    if (nativeAmount !== null && account.address) {
      list.push({ key: "native-eth", name: "Ether", symbol: "ETH", balance: nativeAmount, value: nativeValue, address: account.address, icon: null, native: true });
    }
    for (const token of walletTokens) {
      list.push({ key: token.address.toLowerCase(), name: token.name, symbol: token.symbol, balance: token.balance, value: tokenValue(token, pools.data?.pools), address: token.address, icon: token.iconUrl, kind: token.kind, marketUrl: token.marketUrl });
    }
    return list.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol));
  }, [account.address, nativeAmount, nativeValue, pools.data?.pools, walletTokens]);
  const pricedRows = rows.filter((row): row is typeof row & { value: number } => row.value !== null && row.value > 0);
  const concentration = knownValue > 0 ? (Math.max(...pricedRows.map((row) => row.value), 0) / knownValue) * 100 : null;
  type PricedWalletRow = (typeof rows)[number] & { value: number };
  const linkedMoves = rows.flatMap((row): Array<PricedWalletRow & { change: number; moveUsd: number }> => {
    if (row.value === null || row.value <= 0) return [];
    const currentValue = row.value;
    const change = row.native ? nativeChange : poolPriceChange(row.address, pools.data?.pools);
    if (change === null || change === undefined || change <= -100) return [];
    const priorValue = currentValue / (1 + change / 100);
    return [{ ...row, value: currentValue, change, moveUsd: currentValue - priorValue }];
  });
  const priorKnownValue = linkedMoves.reduce((total, row) => total + row.value / (1 + row.change / 100), 0);
  const estimatedChangeUsd = linkedMoves.reduce((total, row) => total + row.moveUsd, 0);
  const estimatedChangePct = priorKnownValue > 0 ? (estimatedChangeUsd / priorKnownValue) * 100 : null;
  const pricedAssets = pricedRows.length;
  const allocationRows = pricedRows.slice(0, 5);
  const remainingAllocationCount = Math.max(0, pricedRows.length - allocationRows.length);
  const moveCoverageValue = linkedMoves.reduce((total, row) => total + row.value, 0);
  const topRows = pricedRows.slice(0, 3);
  const hhi = knownValue > 0 ? pricedRows.reduce((sum, row) => sum + (row.value! / knownValue) ** 2, 0) : null;
  const effectivePositions = hhi && hhi > 0 ? 1 / hhi : null;
  const sortedMoves = linkedMoves.slice().sort((a, b) => Math.abs(b.moveUsd) - Math.abs(a.moveUsd));
  const aiHoldings = rows.slice(0, 20).map((row) => `${amount(row.balance)} ${row.symbol}${row.value === null ? "" : ` (~${usd(row.value)})`}`).join(", ");
  const askUrl = `/analyst?q=${encodeURIComponent(`Analyze my live Robinhood Chain portfolio. Current on-chain holdings: ${aiHoldings || "No indexed token balances are available yet."} Use these holdings as context, discuss concentration and market movement only where data supports it, and clearly state any missing data.`)}`;
  const holdingsPanel = <Card className="p-0">
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4"><CardTitle className="mb-0">Your holdings</CardTitle><span className="pill bg-up-dim px-2 py-0.5 font-mono text-[10px] text-up">{rows.length} on-chain asset{rows.length === 1 ? "" : "s"}</span></div>
    <WalletPanel compact />
    {tokens.data?.partial && <div role="status" className="px-4 py-2 text-[11px] text-ink-3">Some token reads are pending. Previously detected balances are retained while checking again.</div>}
    {tokens.isError && <div role="alert" className="px-4 py-2 text-[11px] text-down">Token balances are temporarily unavailable. Checking again automatically.</div>}
    {tokens.isLoading && !tokens.data && <div className="px-4 pb-4 text-[11.5px] text-ink-3">Scanning on-chain token balances…</div>}
    {!tokens.isLoading && tokens.data?.stale && <div className="mx-4 mb-2 text-[10.5px] text-ink-3">Showing the last balance scan while the RPC reconnects.</div>}
    <div className="mt-3 max-h-[360px] divide-y divide-line overflow-y-auto scroll-thin sm:max-h-[460px] lg:max-h-[520px]">
      {rows.length === 0 && !tokens.isLoading && !tokens.isError && !native.isLoading && !native.isError && <div className="px-4 pb-5 pt-3 text-[12px] text-ink-3">No native or ERC-20 balances were returned for this address.</div>}
      {native.isError && <div role="status" className="px-4 py-2 text-[11px] text-down">Native ETH balance is temporarily unavailable.</div>}
      {rows.map((row) => <a key={row.key} href={row.marketUrl ?? (row.native ? `https://robinhoodchain.blockscout.com/address/${row.address}` : `https://robinhoodchain.blockscout.com/token/${row.address}?a=${account.address}`)} target={row.marketUrl ? undefined : "_blank"} rel="noreferrer" className="flex min-w-0 items-center gap-3 px-3 py-3 transition hover:bg-surface-2/70 sm:px-4">
        {row.native ? <CoinAvatar id={1027} symbol="ETH" name="Ethereum" size={32} className="h-8 w-8" /> : <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 text-[10px] font-semibold text-ink-2">{row.icon ? <img src={row.icon} alt="" loading="lazy" className="h-full w-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} /> : row.symbol.slice(0, 2).toUpperCase()}</span>}
        <span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-2"><span className="truncate text-[13px] font-medium text-ink">{row.name}</span><span className="shrink-0 text-[11px] text-ink-3">{row.symbol}</span><span className="pill bg-surface-2 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-ink-3">{row.kind === "stock" ? "Stock" : "On-chain"}</span></span><span className="mt-0.5 block truncate font-mono text-[10.5px] text-ink-3">{amount(row.balance)} {row.symbol} · {row.address.slice(0, 6)}…{row.address.slice(-4)}</span></span>
        <span className="shrink-0 text-right font-mono text-[12px] text-ink-2">{row.value === null ? "—" : usd(row.value)}</span>
      </a>)}
    </div>
    <div className="border-t border-line px-4 py-2.5 text-[10.5px] leading-relaxed text-ink-3">Live wallet quantities and current market prices. 24h movement is a market-based estimate; it is not realized P&amp;L and does not infer purchase cost.</div>
  </Card>;

  if (!account.isConnected || !onRobinhood) return <Card className="p-0">
    <CardTitle className="px-4 pt-4">Your portfolio</CardTitle>
    <WalletPanel compact />
    <div className="px-4 pb-5 pt-3 text-[12px] text-ink-3">Connect to Robinhood Chain to load live balances and portfolio insights. MOPAO never requests wallet keys or seed phrases.</div>
  </Card>;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="flex items-center gap-1.5 text-[12px] text-ink-2"><Wallet size={13} className="text-gold" /> Live Robinhood Chain portfolio · {rows.length} assets</div>
        <div className="mt-1 font-display text-[38px] font-light leading-none tracking-tight sm:text-[44px]">{pricedAssets ? usd(knownValue) : "—"}</div>
        <div className="mt-1 text-[11px] text-ink-3">Known value{unpricedCount ? ` · ${unpricedCount} asset${unpricedCount === 1 ? "" : "s"} without market price` : " · all detected assets priced"}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={askUrl} className="pill inline-flex items-center gap-2 bg-gold px-4 py-2.5 text-[13px] font-medium text-bg hover:bg-gold-2">Ask MOPAO about this</Link>
      </div>
    </div>

    {holdingsPanel}

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <SummaryTile label="Wallet value" value={pricedAssets ? usd(knownValue) : "—"} sub="Priced on-chain balances" />
      <SummaryTile label="24h market move" value={estimatedChangePct === null ? "—" : pct(estimatedChangePct, 2)} sub={linkedMoves.length ? `${usd(estimatedChangeUsd)} · ${linkedMoves.length} assets matched` : "Awaiting verified market history"} tone={estimatedChangePct === null ? undefined : estimatedChangePct >= 0 ? "up" : "down"} />
      <SummaryTile label="Assets priced" value={String(pricedAssets)} sub="Included in portfolio value" />
      <SummaryTile label="Awaiting price" value={String(unpricedCount)} sub="Still shown in your holdings" />
    </div>

    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardTitle right={<span className="text-[10px] text-ink-3">90 days · current ETH balance</span>}>ETH reference history</CardTitle>
        {nativeAmount !== null && Number(nativeAmount) > 0 && ethHistory.data ? <WalletHistoryChart portfolio={ethHistory.data} /> : <div className="flex h-[220px] items-center justify-center text-center text-[11.5px] text-ink-3">{nativeAmount !== null && Number(nativeAmount) > 0 && ethHistory.isLoading ? "Loading verified wallet market history…" : "Historical value appears when this wallet has a priced asset with supported history."}</div>}
        {ethHistory.data?.risk && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["Return", pct(ethHistory.data.risk.return_pct, 1)], ["Volatility", `${ethHistory.data.risk.annualized_volatility_pct}%`], ["Max drawdown", `${ethHistory.data.risk.max_drawdown_pct}%`], ["Worst day", `${ethHistory.data.risk.worst_day_pct}%`]].map(([label, value]) => <div key={label} className="glass-2 rounded-xl p-2.5 text-center"><div className="text-[10px] text-ink-3">{label}</div><div className="mt-1 font-mono text-[12px]">{value}</div></div>)}
        </div>}
        <div className="mt-1 flex items-start gap-2 text-[10px] leading-relaxed text-ink-3"><Info size={11} className="mt-0.5 shrink-0" />Only exact market mappings with supported history enter this chart. Current balances for every detected token remain visible below.</div>
      </Card>
      <Card className="self-start lg:col-span-1">
        <CardTitle right={<span className="text-[10.5px] text-ink-3">known market values</span>}>Portfolio allocation</CardTitle>
        <AllocationChart rows={rows} />
        <div className="space-y-2">
          {allocationRows.map((row) => <div key={row.key} className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate text-ink-2">{row.name} <span className="text-ink-3">{row.symbol}</span></span><span className="shrink-0 font-mono text-ink-3">{usd(row.value)} · {knownValue > 0 ? `${((row.value / knownValue) * 100).toFixed(1)}%` : "—"}</span></div>)}
          {remainingAllocationCount > 0 && <div className="text-[10px] text-ink-3">+{remainingAllocationCount} more asset{remainingAllocationCount === 1 ? "" : "s"} included in allocation</div>}
          {unpricedCount > 0 && <div className="text-[10px] text-ink-3">Unpriced balances stay visible below and are excluded from this chart.</div>}
        </div>
      </Card>
      <Card className="lg:col-span-2">
        <CardTitle right={<span className="text-[10.5px] text-ink-3">assets with matched 24h prices</span>}>Why your portfolio moved</CardTitle>
        {linkedMoves.length ? <>
          {ethHistory.data?.attribution && <div className="mb-3 rounded-xl bg-surface-2/60 p-3">
            <div className="mb-2 flex items-center justify-between text-[10.5px]"><span className="text-ink-2">Mapped positions · market attribution</span><span className="pill bg-gold-dim px-2 py-0.5 font-mono text-[9.5px] text-gold">{ethHistory.data.attribution.read}</span></div>
            <div className="grid grid-cols-3 gap-2">
              {[["Market beta", ethHistory.data.attribution.market_component_pct], ["Sector", ethHistory.data.attribution.sector_excess_pct], ["Asset-specific", ethHistory.data.attribution.coin_specific_pct]].map(([label, value]) => <div key={String(label)}><div className="text-[9.5px] text-ink-3">{label}</div><div className="mt-0.5 font-mono text-[11px]">{typeof value === "number" ? pct(value, 2) : "—"}</div></div>)}
            </div>
          </div>}
          <div className="grid grid-cols-3 gap-2">
            {[{ label: "Market move", value: estimatedChangePct === null ? "—" : pct(estimatedChangePct, 2), tone: estimatedChangePct !== null && estimatedChangePct >= 0 ? "up" : "down" }, { label: "Estimated change", value: `${estimatedChangeUsd >= 0 ? "+" : "−"}${usd(Math.abs(estimatedChangeUsd))}`, tone: estimatedChangeUsd >= 0 ? "up" : "down" }, { label: "Data coverage", value: usd(moveCoverageValue), tone: "neutral" }].map((item) => <div key={item.label} className="glass-2 rounded-xl p-2.5"><div className="text-[10px] text-ink-3">{item.label}</div><div className={clsx("mt-1 font-mono text-[13px]", item.tone === "up" && "text-up", item.tone === "down" && "text-down")}>{item.value}</div></div>)}
          </div>
          <div className="mt-3 space-y-2">
            {sortedMoves.slice(0, 5).map((row) => <div key={row.key} className="glass-2 flex items-center gap-2.5 rounded-xl px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{row.name} <span className="text-ink-3">{row.symbol}</span></span>
              <span className={clsx("font-mono text-[11px]", row.change >= 0 ? "text-up" : "text-down")}>{pct(row.change, 2)}</span>
              <span className={clsx("w-24 text-right font-mono text-[11px]", row.moveUsd >= 0 ? "text-up" : "text-down")}>{row.moveUsd >= 0 ? "+" : "−"}{usd(Math.abs(row.moveUsd))}</span>
            </div>)}
          </div>
        </> : <div className="flex min-h-[190px] items-center justify-center px-4 text-center text-[12px] text-ink-3">Balances are live. MOPAO will show market movement here when it has a verified 24h price match for your assets.</div>}
      </Card>
    </div>

    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardTitle right={<span className="text-[10px] text-ink-3">priced balances</span>}>Concentration</CardTitle>
        <div className="grid grid-cols-3 gap-2">
          {[ ["Largest", concentration === null ? "—" : `${concentration.toFixed(1)}%`], ["Top three", knownValue > 0 ? `${(topRows.reduce((sum, row) => sum + row.value, 0) / knownValue * 100).toFixed(1)}%` : "—"], ["Effective", effectivePositions === null ? "—" : effectivePositions.toFixed(2)] ].map(([label, value]) => <div key={label} className="glass-2 rounded-xl p-2.5 text-center"><div className="text-[10px] text-ink-3">{label}</div><div className="mt-1 font-mono text-[12px]">{value}</div></div>)}
        </div>
        {concentration !== null && <div className="mt-3"><div className="mb-1 flex justify-between text-[10.5px] text-ink-3"><span>{topRows[0]?.symbol ?? "Largest asset"}</span><span>{concentration.toFixed(1)}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-gold" style={{ width: `${Math.min(100, concentration)}%` }} /></div></div>}
        <div className="mt-3 flex items-start gap-2 text-[10.5px] leading-relaxed text-ink-3"><Info size={12} className="mt-0.5 shrink-0" /> Based only on assets with a reported USD value.</div>
      </Card>
      <Card className="lg:col-span-2">
        <CardTitle right={<span className="text-[10px] text-ink-3">estimated from current quantity</span>}>What moved your value</CardTitle>
        {sortedMoves.length ? <div className="grid gap-4 sm:grid-cols-2">
          {(["up", "down"] as const).map((side) => {
            const sideRows = sortedMoves.filter((row) => side === "up" ? row.moveUsd >= 0 : row.moveUsd < 0);
            return <div key={side}><div className="mb-2 text-[10px] uppercase tracking-wider text-ink-3">{side === "up" ? "Added" : "Took away"}</div><div className="space-y-2">{sideRows.length ? sideRows.slice(0, 4).map((row) => <div key={row.key} className="glass-2 flex items-center gap-2.5 rounded-xl px-3 py-2"><div className="min-w-0 flex-1"><div className="truncate text-[11.5px] font-medium">{row.symbol}</div><div className="font-mono text-[10px] text-ink-3">{pct(row.change, 1)} price</div></div><div className={clsx("font-mono text-[11.5px]", side === "up" ? "text-up" : "text-down")}>{row.moveUsd >= 0 ? "+" : "−"}{usd(Math.abs(row.moveUsd))}</div></div>) : <div className="text-[11px] text-ink-3">Nothing matched</div>}</div></div>;
          })}
        </div> : <div className="py-5 text-center text-[11.5px] text-ink-3">No verified market move is available for this wallet yet.</div>}
      </Card>
    </div>

  </div>;
}
