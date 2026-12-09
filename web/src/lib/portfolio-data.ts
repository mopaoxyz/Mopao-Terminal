import {useQueries, useQuery, type QueryClient, skipToken} from '@tanstack/react-query';
import {formatUnits} from 'viem';
import {portfolioPublicClient} from './portfolio-chain';
import networkCatalog from './portfolio-networks.json';

export type PortfolioNetwork = {id: string; name: string; symbol: string; kind: string; logo?: string | null; balanceSupported?: boolean | null; pnlSupported?: boolean | null; nativeRpc?: boolean};
export function usePortfolioNetworks() {
  return useQuery({queryKey: ['portfolio-networks'], queryFn: async ({signal}) => {
    const response = await fetch('/api/trenches/portfolio/networks', {signal});
    if (!response.ok) throw new Error('Network catalog unavailable.');
    const data = await response.json(); return data.networks as PortfolioNetwork[];
  }, initialData: networkCatalog as PortfolioNetwork[], initialDataUpdatedAt: 0, staleTime: 3600000, retry: 1});
}

export function refreshTradingPortfolio(client: QueryClient, chain: string, wallet: string) {
  const refresh = () => {
    void client.invalidateQueries({queryKey: ['portfolio', chain, wallet]});
    void client.invalidateQueries({queryKey: ['payment-balance', chain, wallet]});
    void client.invalidateQueries({queryKey: ['trade-balances', chain, wallet]});
  };
  refresh();
  // Indexers settle after the chain; refresh again without optimistic/fake profits.
  for (const delay of [1000, 2500, 5000, 10000, 20000]) setTimeout(refresh, delay);
}

export type PortfolioPosition = {
  address: string; symbol: string; chain: string; balance: number | null; value: number | null;
  bought: number | null; sold: number | null; realized: number | null; unrealized: number | null;
  pnl: number | null; pnlPercent: number | null; buyCount: number | null; sellCount: number | null;
  closed: boolean; lastActive: number | null;
};
export type PortfolioAsset = {address: string; chain: string; symbol: string; balance: string; native: boolean; price: number | null; value: number | null; risk: boolean};
export type PortfolioSnapshot = {
  chain: string; wallet: string; asOf: number; assets: PortfolioAsset[] | null; positions: PortfolioPosition[] | null;
  complete: boolean; errors: string[]; totalValue: number | null;
  /** stale = every live source failed and this is the last saved snapshot (asOf = when it was taken). */
  stale?: boolean; notes?: string[]; sources?: {assets: string | null; positions: string | null};
  summary: {realized: number | null; unrealized: number | null; tokensTraded: number; transactions: number | null; winRate: number | null} | null;
};
export type PortfolioHistory = {chain: string; wallet: string; begin: number; end: number; timeZone: string; asOf: number; daily: {date: string; pnl: number | null}[]; complete: boolean; realized: number | null};

/** When the balance indexer is down the server can only list some tokens. Keep the ones this browser saw a moment ago
    (10 minutes at most, marked as saved) so the total does not drop and jump back. */
export function keepRecentAssets(data: PortfolioSnapshot & {sources?: {assets?: string | null}}, now = Date.now()): PortfolioSnapshot {
  if (!data.assets) return data;
  const key = `mopao.portfolio.assets.${data.chain}.${data.wallet.toLowerCase()}`;
  try {
    if (data.sources?.assets?.startsWith('okx')) { localStorage.setItem(key, JSON.stringify({at: now, assets: data.assets})); return data; }
    const saved = JSON.parse(localStorage.getItem(key) || 'null') as {at: number; assets: NonNullable<PortfolioSnapshot['assets']>} | null;
    if (!saved || now - saved.at > 600000) return data;
    const listed = new Set(data.assets.map(a => a.address.toLowerCase()));
    const missing = saved.assets.filter(a => !listed.has(a.address.toLowerCase()));
    if (!missing.length) return data;
    const assets = [...data.assets, ...missing];
    return {...data, assets, totalValue: spamFree(assets, data.positions).reduce((sum, a) => sum + (a.value ?? 0), 0), stale: true, asOf: saved.at};
  } catch { return data; }
}
async function read<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/trenches/portfolio?' + new URLSearchParams(params), {signal, cache: 'no-store'});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Portfolio data is temporarily unavailable.');
  // Never display cached data from a different account or network.
  const equal = params.chain !== '501' ? String(data.wallet).toLowerCase() === params.wallet.toLowerCase() : data.wallet === params.wallet;
  if (data.chain !== params.chain || !equal) throw new Error('Portfolio wallet mismatch.');
  return params.kind === 'history' ? data : keepRecentAssets(data) as T;
}
/** Balances + native price only (no OKX PnL call): for Quick Buy sizing. Shares the 'portfolio' key prefix so trades refresh it. */
export function usePortfolioBalanceSnapshot(chain: string, wallet?: string) {
  return useQuery({queryKey: ['portfolio', chain, wallet, 'snapshot-lite'], enabled: Boolean(wallet),
    queryFn: ({signal}) => read<PortfolioSnapshot>({chain, wallet: wallet!, lite: '1'}, signal),
    staleTime: 15000, refetchInterval: 30000, retry: 1});
}
/** For the sidebar total: reuse the full snapshot when the Portfolio page already has it, so both show the same number. Never fetches it. */
export function useSharedBalanceSnapshot(chain: string, wallet?: string) {
  const full = useQuery<PortfolioSnapshot>({queryKey: ['portfolio', chain, wallet, 'snapshot'], queryFn: skipToken});
  const lite = usePortfolioBalanceSnapshot(chain, wallet);
  return {data: full.data ?? lite.data, isLoading: !full.data && !lite.data && lite.isLoading};
}
// OKX portfolio (PnL/positions) endpoints are quota-limited (HTTP 402 once exhausted, seen 2026-11-12): poll gently.
export function usePortfolioSnapshot(chain: string, wallet?: string) {
  const full = useQuery({queryKey: ['portfolio', chain, wallet, 'snapshot'], enabled: Boolean(wallet),
    queryFn: ({signal}) => read<PortfolioSnapshot>({chain, wallet: wallet!}, signal),
    staleTime: 30000, refetchInterval: 60000, refetchOnWindowFocus: true, refetchOnMount: 'always', retry: 1});
  // Balances arrive first; PnL and positions fill in when the full snapshot is ready.
  const lite = usePortfolioBalanceSnapshot(chain, wallet);
  return {...full, data: full.data ?? lite.data, isError: full.isError && !lite.data};
}
export function usePortfolioHistory(chain: string, wallet: string | undefined, month: Date, supported = true) {
  const begin = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useQuery({queryKey: ['portfolio', chain, wallet, 'history', begin, end, timeZone], enabled: Boolean(wallet) && supported,
    queryFn: ({signal}) => read<PortfolioHistory>({chain, wallet: wallet!, kind: 'history', begin: String(begin), end: String(end), timeZone}, signal),
    staleTime: 120000, refetchInterval: 300000, refetchOnWindowFocus: true, refetchOnMount: 'always', retry: 1});
}
export const formatUsd = (value: number | null | undefined, signed = false) => {
  if (value == null) return '—';
  const abs = Math.abs(value);
  // Float noise from indexers (e.g. 7e-21) is zero for display purposes.
  if (abs < 0.000001) return '$0.00';
  else if (abs < 0.0001) return (value < 0 ? '-' : '') + '<$0.0001';
  // Sub-cent values keep two significant digits instead of collapsing to "$0.00".
  const options: Intl.NumberFormatOptions = abs > 0 && abs < 0.01 ? {style: 'currency', currency: 'USD', maximumSignificantDigits: 2} : {style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2};
  return (signed && value > 0 ? '+' : '') + value.toLocaleString('en-US', options);
};
export const pnlClass = (value: number | null | undefined) => value == null || value === 0 ? '' : value > 0 ? 'demo-profit' : 'demo-loss';

/** Server catalog plus any locally-declared network the server doesn't list yet (e.g. Elysium). */
export function mergeCatalog(server: PortfolioNetwork[]): PortfolioNetwork[] {
  const local = networkCatalog as PortfolioNetwork[];
  return local.map(n => ({...n, ...server.find(s => s.id === n.id), nativeRpc: n.nativeRpc}));
}
export const ALL_NETWORKS: PortfolioNetwork = {id: 'all', name: 'All Networks', symbol: 'USD', kind: 'all', logo: null};
export const isNativeOnly = (n: PortfolioNetwork) => Boolean(n.nativeRpc && n.balanceSupported !== true);

/** Snapshot for a network the indexer doesn't cover: native balance straight from RPC, nothing invented. */
export function nativeOnlySnapshot(network: PortfolioNetwork, wallet: string | undefined, raw: string | undefined): PortfolioSnapshot | undefined {
  if (!wallet || raw === undefined) return undefined;
  return {chain: network.id, wallet, asOf: Date.now(),
    assets: BigInt(raw) > 0n ? [{address: '', chain: network.id, symbol: network.symbol, balance: formatUnits(BigInt(raw), 18), native: true, price: null, value: null, risk: false}] : [],
    positions: [], complete: true, errors: [], totalValue: null, summary: null};
}

const SPAM_WORDS = /https?:|www\.|\.(com|io|xyz|net|org|app)\b|claim|airdrop|reward|voucher|visit|bonus/i;
export const assetKey = (a: {chain: string; address: string}) => `${a.chain}:${a.address.toLowerCase()}`;
/** Airdropped spam: a token that is not native, was never bought through Mopao, and either starts with a dollar sign or names a website or a claim. */
export function suspectedSpam(assets: PortfolioAsset[] | null | undefined, positions: {chain?: string; address: string}[] | null | undefined): Set<string> {
  const bought = new Set((positions ?? []).map(p => String(p.address).toLowerCase()));
  const spam = new Set<string>();
  for (const a of assets ?? []) {
    if (a.native || !a.address || bought.has(a.address.toLowerCase())) continue;
    if (a.address.toLowerCase() === '0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096') continue;
    if (a.symbol.trim().startsWith('$') || SPAM_WORDS.test(a.symbol)) spam.add(assetKey(a));
  }
  return spam;
}
export const spamFree = (assets: PortfolioAsset[] | null | undefined, positions: {chain?: string; address: string}[] | null | undefined) => { const spam = suspectedSpam(assets, positions); return (assets ?? []).filter(a => !spam.has(assetKey(a))); };
const sum = (values: (number | null | undefined)[]) => { const known = values.filter((v): v is number => v != null); return known.length ? known.reduce((a, b) => a + b, 0) : null; };
/** Value of everything with a known price (the same rows the holdings table shows). Unpriced tokens are left out, never estimated;
    the server total is null as soon as one token has no price, which hid whole networks from the balance. */
export const knownTotal = (s: PortfolioSnapshot | undefined | null): number | null => !s ? null : s.assets?.length ? sum(spamFree(s.assets, s.positions).map(a => a.value)) : s.totalValue;

/** Combined portfolio across every supported network (All Networks view). */
export function useAllPortfolio(networks: PortfolioNetwork[], wallets: {evm?: string; sol?: string}, month: Date, enabled: boolean) {
  const walletFor = (n: PortfolioNetwork) => n.kind === 'solana' ? wallets.sol : wallets.evm;
  const indexed = networks.filter(n => !isNativeOnly(n) && n.balanceSupported !== false);
  const rpcOnly = networks.filter(isNativeOnly);
  const begin = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const snaps = useQueries({queries: indexed.map(n => ({queryKey: ['portfolio', n.id, walletFor(n), 'snapshot'], enabled: enabled && Boolean(walletFor(n)),
    queryFn: ({signal}: {signal: AbortSignal}) => read<PortfolioSnapshot>({chain: n.id, wallet: walletFor(n)!}, signal), staleTime: 30000, refetchInterval: 60000, retry: 1}))});
  // Same keys as the sidebar wallet card: balances show while each network's full snapshot is still loading.
  const lites = useQueries({queries: indexed.map(n => ({queryKey: ['portfolio', n.id, walletFor(n), 'snapshot-lite'], enabled: enabled && Boolean(walletFor(n)),
    queryFn: ({signal}: {signal: AbortSignal}) => read<PortfolioSnapshot>({chain: n.id, wallet: walletFor(n)!, lite: '1'}, signal), staleTime: 15000, refetchInterval: 30000, retry: 1}))});
  const natives = useQueries({queries: rpcOnly.map(n => ({queryKey: ['payment-balance', n.id, walletFor(n), 'native'], enabled: enabled && Boolean(walletFor(n)),
    queryFn: async () => { const client = portfolioPublicClient(n.id); if (!client) throw new Error('Network RPC unavailable.'); return String(await client.getBalance({address: walletFor(n) as `0x${string}`})); },
    staleTime: 30000, refetchInterval: 60000, retry: 1}))});
  const pnlNetworks = indexed.filter(n => n.pnlSupported !== false);
  const hist = useQueries({queries: pnlNetworks.map(n => ({queryKey: ['portfolio', n.id, walletFor(n), 'history', begin, end, timeZone], enabled: enabled && Boolean(walletFor(n)),
    queryFn: ({signal}: {signal: AbortSignal}) => read<PortfolioHistory>({chain: n.id, wallet: walletFor(n)!, kind: 'history', begin: String(begin), end: String(end), timeZone}, signal),
    staleTime: 120000, refetchInterval: 300000, retry: 1}))});

  const ok = snaps.map((q, i) => ({q: {data: q.data ?? lites[i].data}, n: indexed[i]})).filter(x => x.q.data);
  const nativeAssets = natives.flatMap((q, i) => nativeOnlySnapshot(rpcOnly[i], walletFor(rpcOnly[i]), q.data)?.assets ?? []);
  const summaries = ok.map(x => x.q.data!.summary).filter(Boolean) as NonNullable<PortfolioSnapshot['summary']>[];
  const weighted = summaries.filter(s => s.winRate != null && s.tokensTraded > 0);
  const snapshot: PortfolioSnapshot | undefined = ok.length || nativeAssets.length ? {
    chain: 'all', wallet: wallets.evm ?? wallets.sol ?? '', asOf: Date.now(),
    assets: [...ok.flatMap(x => (x.q.data!.assets ?? []).map(a => ({...a, chain: a.chain || x.n.id}))), ...nativeAssets],
    positions: ok.flatMap(x => (x.q.data!.positions ?? []).map(p => ({...p, chain: p.chain || x.n.id}))),
    complete: snaps.every(q => q.data?.complete) && natives.every(q => q.data !== undefined),
    errors: snaps.flatMap((q, i) => q.isError ? [`${indexed[i].name} unavailable.`] : []),
    totalValue: sum([...ok.flatMap(x => spamFree(x.q.data!.assets, x.q.data!.positions).map(a => a.value)), ...nativeAssets.map(a => a.value)]),
    stale: ok.some(x => x.q.data!.stale), notes: [...new Set(ok.flatMap(x => x.q.data!.notes ?? []))],
    summary: summaries.length ? {
      realized: sum(summaries.map(s => s.realized)), unrealized: sum(summaries.map(s => s.unrealized)),
      tokensTraded: summaries.reduce((a, s) => a + s.tokensTraded, 0), transactions: sum(summaries.map(s => s.transactions)),
      winRate: weighted.length ? weighted.reduce((a, s) => a + s.winRate! * s.tokensTraded, 0) / weighted.reduce((a, s) => a + s.tokensTraded, 0) : null,
    } : null,
  } : undefined;

  const okHist = hist.filter(q => q.data).map(q => q.data!);
  const dates = [...new Set(okHist.flatMap(h => h.daily.map(d => d.date)))].sort();
  const history: PortfolioHistory | undefined = okHist.length ? {chain: 'all', wallet: snapshot?.wallet ?? '', begin, end, timeZone, asOf: Date.now(),
    daily: dates.map(date => ({date, pnl: sum(okHist.map(h => h.daily.find(d => d.date === date)?.pnl))})),
    complete: hist.every(q => q.data?.complete), realized: sum(okHist.map(h => h.realized))} : undefined;

  return {
    snapshot: {data: snapshot, isFetching: snaps.some(q => q.isFetching) || natives.some(q => q.isFetching), isError: snaps.length > 0 && snaps.every(q => q.isError)},
    history: {data: history, isFetching: hist.some(q => q.isFetching), isError: hist.length > 0 && hist.every(q => q.isError)},
  };
}
