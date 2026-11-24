import { useEffect, useState } from "react";
import { Activity, AlertTriangle, BadgeCheck, Bot, Check, Clock3, ExternalLink, LoaderCircle, Pause, Play, Plus, ShieldCheck, Trash2, Wallet, X, Megaphone } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useConnect, useSignMessage } from "wagmi";
import { ApiError, api, getMopaoAdminSession, setMopaoAdminSession, type MopaoListingApplication, type RobinhoodPool, type RobinhoodTokenInfo } from "../lib/api";
import { PageHeader } from "../components/ui/PageHeader";
import { Skeleton } from "../components/ui/Skeleton";

const inputClass = "mt-1.5 w-full rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-[13px] text-ink outline-none transition placeholder:text-ink-3 focus:border-line-2";
const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;
const localDateTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const displayDateTime = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function promoStatus(active: boolean, startsAt: string, endsAt: string, now = Date.now()): string {
  if (!active) return "Removed";
  const start = Date.parse(startsAt); const end = Date.parse(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "Check dates";
  if (start > now) return "Scheduled";
  return end > now ? "Live" : "Ended";
}
function geckoPoolAddress(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const segments = url.pathname.split("/").filter(Boolean);
    if (url.protocol !== "https:" || !["geckoterminal.com", "www.geckoterminal.com"].includes(url.hostname.toLowerCase()) || segments.length !== 3 || segments[0] !== "robinhood" || segments[1] !== "pools") return null;
    return decodeURIComponent(segments[2]);
  } catch { return null; }
}

export default function MopaoListings() {
  const queryClient = useQueryClient();
  const account = useAccount();
  const { connectors, connectAsync, isPending: connecting } = useConnect();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const status = useQuery({ queryKey: ["mopao-admin-status"], queryFn: api.mopaoAdminStatus, staleTime: 60_000 });
  const [session, setSession] = useState(getMopaoAdminSession);
  const [authError, setAuthError] = useState("");
  const [formError, setFormError] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [tokenAddress, setTokenAddress] = useState("");
  const [geckoTerminalUrl, setGeckoTerminalUrl] = useState("");
  const [promoPoolUrl, setPromoPoolUrl] = useState("");
  const [promoPoolDetails, setPromoPoolDetails] = useState<{ pool: RobinhoodPool; token: RobinhoodTokenInfo | null; sourceUrl: string } | null>(null);
  const [promoLookupLoading, setPromoLookupLoading] = useState(false);
  const [promoTitle, setPromoTitle] = useState("");
  const [promoDescription, setPromoDescription] = useState("");
  const [promoAmount, setPromoAmount] = useState("");
  const [promoReference, setPromoReference] = useState("");
  const [promoStart, setPromoStart] = useState(() => localDateTime(new Date()));
  const [promoEnd, setPromoEnd] = useState(() => localDateTime(new Date(Date.now() + 7 * 86_400_000)));
  const [promoError, setPromoError] = useState("");
  const [promoLookupError, setPromoLookupError] = useState("");
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const ownerWallet = Boolean(account.address && status.data?.adminAddress && account.address.toLowerCase() === status.data.adminAddress.toLowerCase());
  const sessionQuery = useQuery({
    queryKey: ["mopao-admin-session", session], queryFn: () => api.mopaoAdminSession(session),
    enabled: ownerWallet && Boolean(session), staleTime: 0, retry: false,
  });
  const authenticated = ownerWallet && Boolean(session) && sessionQuery.data?.authenticated === true;
  const intelligence = useQuery({ queryKey: ["admin-intelligence", session], queryFn: () => api.intelligenceRefreshStatus(session), enabled: authenticated, refetchInterval: (query) => query.state.data?.scanning ? 3000 : 30000 });
  const refreshIntelligence = useMutation({ mutationFn: () => api.refreshIntelligence(session), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-intelligence"] }) });
  const listings = useQuery({ queryKey: ["mopao-listings"], queryFn: api.mopaoListings, staleTime: 30_000 });
  const applications = useQuery({ queryKey: ["mopao-admin-applications"], queryFn: () => api.mopaoAdminApplications(session), enabled: authenticated, refetchInterval: authenticated ? 30_000 : false });
  const metrics = useQuery({ queryKey: ["mopao-admin-metrics"], queryFn: () => api.mopaoAdminMetrics(session), enabled: authenticated, refetchInterval: authenticated ? 60_000 : false });
  const analystHealth = useQuery({ queryKey: ["mopao-admin-analyst-health"], queryFn: () => api.mopaoAdminAnalystHealth(session), enabled: authenticated, refetchInterval: authenticated ? 60_000 : false });
  const runtime = useQuery({ queryKey: ["mopao-admin-runtime"], queryFn: () => api.mopaoAdminRuntime(session), enabled: authenticated, refetchInterval: authenticated ? 60_000 : false });
  const promos = useQuery({ queryKey: ["mopao-admin-intelligence-promos"], queryFn: () => api.mopaoAdminIntelligencePromos(session), enabled: authenticated, refetchInterval: authenticated ? 60_000 : false });

  useEffect(() => {
    if (session && sessionQuery.data?.authenticated === false) {
      setMopaoAdminSession("");
      setSession("");
    }
  }, [session, sessionQuery.data?.authenticated]);

  const add = useMutation({
    mutationFn: () => api.addMopaoListing({ name, symbol, tokenAddress, geckoTerminalUrl }, session),
    onSuccess: async () => {
      setName(""); setSymbol(""); setTokenAddress(""); setGeckoTerminalUrl(""); setFormError("");
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["mopao-listings"] }), queryClient.invalidateQueries({ queryKey: ["robinhood-pools"] })]);
    },
    onError: (error) => setFormError(error instanceof Error ? error.message : "Could not add token."),
  });
  const remove = useMutation({
    mutationFn: (address: string) => api.removeMopaoListing(address, session),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["mopao-listings"] }),
    onError: (error) => setFormError(error instanceof Error ? error.message : "Could not remove listing."),
  });
  const approveApplication = useMutation({
    mutationFn: (id: string) => api.approveMopaoApplication(id, session),
    onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["mopao-admin-applications"] }), queryClient.invalidateQueries({ queryKey: ["mopao-listings"] }), queryClient.invalidateQueries({ queryKey: ["robinhood-pools"] })]); },
  });
  const rejectApplication = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.rejectMopaoApplication(id, reason, session),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["mopao-admin-applications"] }),
  });
  const addPromo = useMutation({
    mutationFn: () => api.addMopaoAdminIntelligencePromo({ geckoTerminalUrl: promoPoolUrl, title: promoTitle, description: promoDescription, amountUsdg: promoAmount, paymentReference: promoReference, startsAt: new Date(promoStart).toISOString(), endsAt: new Date(promoEnd).toISOString() }, session),
    onSuccess: async () => { setPromoPoolUrl(""); setPromoPoolDetails(null); setPromoTitle(""); setPromoDescription(""); setPromoAmount(""); setPromoReference(""); setPromoError(""); await Promise.all([queryClient.invalidateQueries({ queryKey: ["mopao-admin-intelligence-promos"] }), queryClient.invalidateQueries({ queryKey: ["stream"] })]); },
    onError: (error) => setPromoError(error instanceof Error ? error.message : "Could not record the placement."),
  });
  const stopPromo = useMutation({ mutationFn: (id: string) => api.deactivateMopaoAdminIntelligencePromo(id, session), onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["mopao-admin-intelligence-promos"] }), queryClient.invalidateQueries({ queryKey: ["stream"] })]); } });
  const updateRuntime = useMutation({
    mutationFn: (entry: { analystPaused?: boolean; automationPaused?: boolean }) => api.setMopaoAdminRuntime(entry, session),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["mopao-admin-runtime"] }),
  });

  const authenticate = async () => {
    if (!account.address || !ownerWallet) return;
    setAuthError("");
    try {
      const challenge = await api.mopaoAdminChallenge(account.address);
      const signature = await signMessageAsync({ message: challenge.message });
      const result = await api.mopaoAdminVerify(account.address, challenge.message, signature);
      setMopaoAdminSession(result.token);
      setSession(result.token);
      await queryClient.invalidateQueries({ queryKey: ["mopao-admin-session"] });
    } catch (error) {
      setAuthError(error instanceof ApiError ? error.message : error instanceof Error && error.name === "UserRejectedRequestError" ? "Wallet signature was declined." : error instanceof Error ? error.message : "Admin sign-in failed.");
    }
  };

  const addListing = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    add.mutate();
  };

  const loadPromoPoolDetails = async () => {
    setPromoLookupError("");
    const poolAddress = geckoPoolAddress(promoPoolUrl);
    if (!poolAddress) { setPromoPoolDetails(null); setPromoLookupError("Paste a valid Robinhood Chain pool link."); return; }
    setPromoLookupLoading(true);
    try {
      const pool = await api.robinhoodPool(poolAddress);
      const token = await api.robinhoodTokenInfo(pool.baseToken.address).catch(() => null);
      setPromoPoolDetails({ pool, token, sourceUrl: promoPoolUrl.trim() });
      const projectName = token?.name || pool.baseToken.name;
      if (projectName && !promoTitle.trim()) setPromoTitle(`${projectName} project update`);
    } catch (error) {
      setPromoPoolDetails(null);
      setPromoLookupError(error instanceof Error ? error.message : "Could not load this Robinhood Chain pool.");
    } finally { setPromoLookupLoading(false); }
  };

  return <div className="mx-auto max-w-5xl space-y-5">
    <PageHeader eyebrow="Mopao Terminal · Robinhood Chain" title="MOPAO Listings" description="Manage the tokens MOPAO has explicitly selected for its Robinhood Chain market." />

    {!status.data?.configured && !status.isLoading && <div role="alert" className="rounded-2xl border border-down/25 bg-down/5 p-4 text-[13px] text-ink-2">Admin wallet is not configured on this API server.</div>}
    {status.isLoading && <Skeleton className="h-28" />}

    {status.data?.configured && !account.address && <section className="glass space-y-4 p-5">
      <div className="flex items-center gap-2 text-[14px] font-medium"><Wallet size={16} /> Connect the MOPAO admin wallet</div>
      <p className="text-[12px] leading-relaxed text-ink-3">The admin address is checked by the server. A connected wallet is only used to sign a short sign-in message; this panel never requests a transaction, private key, or seed phrase.</p>
      <div className="flex flex-wrap gap-2">{connectors.map((connector) => <button key={connector.uid} type="button" disabled={connecting} onClick={() => void connectAsync({ connector }).catch((error) => setAuthError(error instanceof Error ? error.message : "Wallet connection failed."))} className="pill inline-flex items-center gap-2 bg-surface-2 px-3.5 py-2 text-[12px] text-ink-2 hover:bg-surface-3 disabled:opacity-50"><Wallet size={13} />{connecting ? "Connecting…" : `Connect ${connector.name}`}</button>)}</div>
      {authError && <div role="alert" className="text-[12px] text-down">{authError}</div>}
    </section>}

    {status.data?.configured && account.address && !ownerWallet && <section className="glass space-y-2 p-5">
      <div className="flex items-center gap-2 text-[14px] font-medium"><ShieldCheck size={16} /> Admin access restricted</div>
      <p className="text-[12px] text-ink-3">This connected wallet is not the configured MOPAO admin address.</p>
      <div className="font-mono text-[11px] text-ink-3">Connected {short(account.address)}</div>
    </section>}

    {ownerWallet && !authenticated && <section className="glass space-y-3 p-5">
      <div className="flex items-center gap-2 text-[14px] font-medium"><ShieldCheck size={16} /> Verify admin wallet</div>
      <p className="text-[12px] leading-relaxed text-ink-3">Sign-in expires after 8 hours. The message grants listing-management access only and cannot authorize a blockchain transaction.</p>
      <button type="button" disabled={signing || sessionQuery.isLoading} onClick={() => void authenticate()} className="pill inline-flex items-center gap-2 bg-up px-4 py-2 text-[12px] font-semibold text-bg hover:bg-up/90 disabled:opacity-50">{signing || sessionQuery.isLoading ? <LoaderCircle size={14} className="animate-spin" /> : <ShieldCheck size={14} />} Sign in with admin wallet</button>
      {authError && <div role="alert" className="text-[12px] text-down">{authError}</div>}
    </section>}

    {authenticated && <>
      <section className="glass flex flex-wrap items-center justify-between gap-4 p-5">
        <div><h2 className="text-[14px] font-medium">Market Intelligence</h2><p className="mt-1 text-[12px] text-ink-3">Automatic scans every 6 hours. Refresh here whenever needed.</p><p className="mt-2 text-[11px] text-ink-3">{intelligence.data?.scanning ? "Scan in progress…" : intelligence.data?.lastScanAt ? `Last scan: ${new Date(intelligence.data.lastScanAt).toUTCString()}` : "No scan recorded"}</p><p className="mt-1 text-[11px] text-ink-3">{intelligence.data?.nextScanAt && `Next automatic scan: ${new Date(intelligence.data.nextScanAt).toUTCString()}`}</p>{(refreshIntelligence.error || intelligence.error) && <p role="alert" className="mt-2 text-[12px] text-down">{(refreshIntelligence.error || intelligence.error)?.message}</p>}</div>
        <button type="button" disabled={!intelligence.data || refreshIntelligence.isPending || intelligence.data.scanning} onClick={() => refreshIntelligence.mutate()} className="inline-flex items-center gap-2 rounded-full bg-up px-5 py-2.5 text-[12px] font-medium text-bg disabled:opacity-50">{(refreshIntelligence.isPending || intelligence.data?.scanning) && <LoaderCircle size={14} className="animate-spin" />}{intelligence.data?.scanning ? "Refreshing…" : "Refresh Intelligence"}</button>
      </section>
      <section className="glass overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4"><div><div className="flex items-center gap-2 text-[14px] font-medium"><Bot size={15} className="text-up" /> Runtime controls</div><p className="mt-1 text-[10.5px] text-ink-3">Private controls for public Analyst access and scheduled market work.</p></div></div>
        {runtime.isLoading ? <div className="grid gap-2 p-4 sm:grid-cols-2"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
          : runtime.error ? <div className="p-4 text-[12px] text-down">Could not load runtime controls: {runtime.error.message}</div>
            : <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              <RuntimeControl title="Mopao Analyst" description="Accept public Analyst questions." paused={runtime.data?.analystPaused ?? false} busy={updateRuntime.isPending} onToggle={() => updateRuntime.mutate({ analystPaused: !(runtime.data?.analystPaused ?? false) })} />
              <RuntimeControl title="Market automation" description="Run scheduled briefs and market scans." paused={runtime.data?.automationPaused ?? false} busy={updateRuntime.isPending} onToggle={() => updateRuntime.mutate({ automationPaused: !(runtime.data?.automationPaused ?? false) })} />
            </div>}
      </section>
      <section className="glass overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4"><div><div className="flex items-center gap-2 text-[14px] font-medium"><Activity size={15} className="text-up" /> Analyst health</div><p className="mt-1 text-[10.5px] text-ink-3">Provider-call attempts, including holder questions, scheduled scans, briefs and fallback retries. These counters are not visitor counts or holder quota.</p></div><span className={`rounded-full border px-2.5 py-1 text-[10px] ${analystHealth.data?.alerts ? "border-down/30 bg-down-dim text-down" : "border-up/25 bg-up-dim text-up"}`}>{analystHealth.data?.alerts ? `${analystHealth.data.alerts} attention` : "healthy"}</span></div>
        {analystHealth.isLoading ? <div className="grid gap-2 p-4 sm:grid-cols-3"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
          : analystHealth.error ? <div className="p-4 text-[12px] text-down">Could not load Analyst health: {analystHealth.error.message}</div>
            : <div className="p-4"><div className="grid gap-2 sm:grid-cols-3"><div className="rounded-xl border border-line bg-surface-2/60 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-3">Last successful provider</div><div className="mt-1 truncate font-mono text-[11px] text-ink">{analystHealth.data?.currentModel ?? "No successful provider call yet"}</div></div><div className="rounded-xl border border-line bg-surface-2/60 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-3">Last fallback</div><div className="mt-1 text-[12px] text-ink">{analystHealth.data?.lastFallbackAt ? displayDateTime(analystHealth.data.lastFallbackAt) : "None recorded"}</div></div><div className="rounded-xl border border-line bg-surface-2/60 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-3">Warning rule</div><div className="mt-1 text-[12px] text-ink">3 consecutive failures</div></div></div><div className="mt-3 overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[620px] text-left text-[11px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-3 py-2 font-medium">Model</th><th className="px-3 py-2 text-right font-medium">Successful calls</th><th className="px-3 py-2 text-right font-medium">Failed calls</th><th className="px-3 py-2 text-right font-medium">Streak</th><th className="px-3 py-2 font-medium">Latest status</th></tr></thead><tbody>{analystHealth.data?.models.map((model) => <tr key={model.model} className="border-t border-line text-ink-2"><td className="max-w-[290px] truncate px-3 py-2 font-mono text-[10px]">{model.model}</td><td className="px-3 py-2 text-right font-mono text-up">{model.successes}</td><td className="px-3 py-2 text-right font-mono text-down">{model.failures}</td><td className="px-3 py-2 text-right font-mono">{model.consecutiveFailures}</td><td className="px-3 py-2">{model.consecutiveFailures >= 3 ? <span className="inline-flex items-center gap-1 text-down"><AlertTriangle size={11} /> Attention</span> : model.lastOutcome ?? "Not tested"}</td></tr>)}</tbody></table></div></div>}
      </section>
      <section className="glass p-5">
        <div className="mb-1 flex items-center gap-2 text-[14px] font-medium"><Megaphone size={15} className="text-gold" /> Market Intelligence feed entries</div>
        <p className="mb-4 text-[10.5px] leading-relaxed text-ink-3">Paste the pool link to load project details automatically. Add your headline and description, record the payment received, then choose when the update appears in All updates.</p>
        <form onSubmit={(event) => { event.preventDefault(); setPromoError(""); addPromo.mutate(); }} className="grid gap-3 sm:grid-cols-2">
          <label className="text-[11px] text-ink-3 sm:col-span-2">Robinhood Chain pool link<input className={inputClass} type="url" value={promoPoolUrl} onChange={(event) => { const value = event.target.value; setPromoPoolUrl(value); if (promoPoolDetails?.sourceUrl !== value.trim()) setPromoPoolDetails(null); setPromoLookupError(""); }} placeholder="Paste pool URL" required /></label>
          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2"><span className="text-[10.5px] text-ink-3">Name, ticker, contract, logo and website are loaded from the pool.</span><button type="button" onClick={() => void loadPromoPoolDetails()} disabled={promoLookupLoading || !promoPoolUrl.trim()} className="pill inline-flex items-center gap-2 border border-line bg-surface-2 px-3.5 py-2 text-[11px] text-ink-2 hover:text-ink disabled:opacity-50">{promoLookupLoading ? <LoaderCircle size={13} className="animate-spin" /> : <ExternalLink size={13} />} Load pool details</button></div>
          {promoLookupError && <div role="alert" className="sm:col-span-2 text-[11px] text-down">{promoLookupError}</div>}
          {promoPoolDetails && <div className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-surface-2/50 p-3 sm:col-span-2">{(promoPoolDetails.token?.imageUrl || promoPoolDetails.pool.baseToken.imageUrl) ? <img src={promoPoolDetails.token?.imageUrl || promoPoolDetails.pool.baseToken.imageUrl || undefined} alt="" className="h-9 w-9 rounded-full" /> : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 font-mono">{(promoPoolDetails.token?.symbol || promoPoolDetails.pool.baseToken.symbol || "?").slice(0, 1)}</span>}<div className="min-w-0"><div className="truncate text-[12px] font-medium">{promoPoolDetails.token?.name || promoPoolDetails.pool.baseToken.name} <span className="ml-1 font-mono text-ink-3">{promoPoolDetails.token?.symbol || promoPoolDetails.pool.baseToken.symbol}</span></div><div className="truncate font-mono text-[10px] text-ink-3">{promoPoolDetails.pool.baseToken.address}{(promoPoolDetails.token?.websites[0]) ? ` · ${promoPoolDetails.token.websites[0]}` : ""}</div></div><BadgeCheck size={15} className="ml-auto shrink-0 text-up" /></div>}
          <label className="text-[11px] text-ink-3 sm:col-span-2">Card headline<input className={inputClass} value={promoTitle} onChange={(event) => setPromoTitle(event.target.value)} maxLength={90} required placeholder="Project update or market announcement" /></label>
          <label className="text-[11px] text-ink-3 sm:col-span-2">Short description<textarea className={`${inputClass} min-h-20 resize-y`} value={promoDescription} onChange={(event) => setPromoDescription(event.target.value)} maxLength={280} required placeholder="What should readers know?" /></label>
          <label className="text-[11px] text-ink-3">Amount received (USDG)<input className={inputClass} inputMode="decimal" value={promoAmount} onChange={(event) => setPromoAmount(event.target.value)} required placeholder="0.00" /></label>
          <label className="text-[11px] text-ink-3">Payment reference<input className={inputClass} value={promoReference} onChange={(event) => setPromoReference(event.target.value)} maxLength={200} required placeholder="Transaction hash or admin note" /></label>
          <label className="text-[11px] text-ink-3">Start time<input className={inputClass} type="datetime-local" value={promoStart} onChange={(event) => setPromoStart(event.target.value)} required /></label>
          <label className="text-[11px] text-ink-3">End time<input className={inputClass} type="datetime-local" value={promoEnd} onChange={(event) => setPromoEnd(event.target.value)} required /></label>
          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2"><span className="text-[10px] text-ink-3">Amount received is an internal income record. Feed entries run for up to 90 days.</span><button type="submit" disabled={addPromo.isPending || !promoPoolDetails || promoPoolDetails.sourceUrl !== promoPoolUrl.trim()} className="pill inline-flex items-center gap-2 bg-gold px-4 py-2 text-[12px] font-semibold text-bg hover:bg-gold-2 disabled:opacity-50">{addPromo.isPending ? <LoaderCircle size={13} className="animate-spin" /> : <Plus size={13} />} Add to feed</button></div>
        </form>
        {promoError && <div role="alert" className="mt-3 text-[12px] text-down">{promoError}</div>}
        <div className="mt-4 divide-y divide-line rounded-xl border border-line">
          {(promos.data?.promos ?? []).length ? promos.data?.promos.map((promo) => <div key={promo.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3"><div className="min-w-0 flex-1"><div className="text-[12px] font-medium">{promo.projectName || promo.title} <span className="ml-1 text-[10px] text-gold">{promoStatus(promo.active, promo.startsAt, promo.endsAt)}</span></div><div className="mt-1 text-[10px] text-ink-3">{promo.amountUsdg} USDG · {displayDateTime(promo.startsAt)} → {displayDateTime(promo.endsAt)} · ref {short(promo.paymentReference)}</div></div>{promo.active && <button type="button" onClick={() => stopPromo.mutate(promo.id)} disabled={stopPromo.isPending} className="glass-2 pill px-3 py-1.5 text-[10px] text-ink-2 hover:text-down">Remove from feed</button>}</div>) : <div className="px-3.5 py-3 text-[11px] text-ink-3">No project updates have been added yet.</div>}
        </div>
      </section>
      <section className="glass overflow-hidden">
        <div className="border-b border-line px-5 py-4"><div className="text-[14px] font-medium">Community snapshot</div><p className="mt-1 text-[10.5px] text-ink-3">Anonymous visitors and confirmed Robinhood Chain swaps.</p></div>
        {metrics.isLoading ? <div className="grid gap-2 p-4 sm:grid-cols-4"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
          : metrics.error ? <div className="p-4 text-[12px] text-down">Could not load statistics: {metrics.error.message}</div>
            : <div className="p-4">
              <div className="grid gap-2 sm:grid-cols-3">
                {[ ["Unique visitors today", metrics.data?.today.uniqueVisitors ?? 0], ["Confirmed swaps today", metrics.data?.today.swaps ?? 0], ["Unique swap wallets", metrics.data?.today.traders ?? 0] ].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-line bg-surface-2/60 p-3"><div className="text-[10px] uppercase tracking-wider text-ink-3">{label}</div><div className="mt-1 font-mono text-[21px] text-ink">{value}</div></div>)}
              </div>
              <div className="mt-3 overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[520px] text-left text-[11px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-3 py-2 font-medium">Day</th><th className="px-3 py-2 text-right font-medium">Unique visitors</th><th className="px-3 py-2 text-right font-medium">Swaps</th><th className="px-3 py-2 text-right font-medium">Traders</th></tr></thead><tbody>{metrics.data?.last7.map((day) => <tr key={day.date} className="border-t border-line text-ink-2"><td className="px-3 py-2">{day.date}</td><td className="px-3 py-2 text-right font-mono">{day.uniqueVisitors}</td><td className="px-3 py-2 text-right font-mono">{day.swaps}</td><td className="px-3 py-2 text-right font-mono">{day.traders}</td></tr>)}</tbody></table></div>
              {metrics.data?.transactions.length ? <div className="mt-3 text-[10.5px] text-ink-3">Latest confirmed pairs: {metrics.data.transactions.slice(0, 6).map((tx) => tx.pair).join(" · ")}</div> : null}
              <p className="mt-2 text-[10px] leading-relaxed text-ink-3">{metrics.data?.privacy} Visitor totals count browsers that allow local storage. Swap stats include transactions confirmed on Robinhood Chain.</p>
            </div>}
      </section>
      <section className="glass overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4"><div><div className="flex items-center gap-2 text-[14px] font-medium"><Clock3 size={15} className="text-up" /> Mopao Listing applications</div><div className="mt-1 text-[10.5px] text-ink-3">Paid applications awaiting your review appear first.</div></div><span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[10px] text-ink-2">{applications.data?.applications.filter((item) => item.status === "in_review").length ?? 0} pending</span></div>
        {applications.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
          : applications.error ? <div role="alert" className="p-5 text-[12px] text-down">Could not load applications: {applications.error.message}</div>
            : !applications.data?.applications.length ? <div className="p-8 text-center text-[12px] text-ink-3">No applications have been submitted yet.</div>
              : <div className="divide-y divide-line">{applications.data.applications.map((application) => <ApplicationReviewCard key={application.id} application={application} reason={rejectionReasons[application.id] ?? ""} onReason={(value) => setRejectionReasons((current) => ({ ...current, [application.id]: value }))} onApprove={() => approveApplication.mutate(application.id)} onReject={() => rejectApplication.mutate({ id: application.id, reason: rejectionReasons[application.id] ?? "" })} busy={approveApplication.isPending || rejectApplication.isPending} error={approveApplication.error?.message ?? rejectApplication.error?.message ?? ""} />)}</div>}
      </section>

      <section className="glass p-5">
        <div className="mb-4 flex items-center gap-2 text-[14px] font-medium"><Plus size={16} /> Add a Robinhood token</div>
        <form onSubmit={addListing} className="grid gap-3 sm:grid-cols-2">
          <label className="text-[11px] text-ink-3">Token name<input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} placeholder="Example Token" maxLength={64} required /></label>
          <label className="text-[11px] text-ink-3">Ticker<input className={inputClass} value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} placeholder="TOKEN" maxLength={16} required /></label>
          <label className="text-[11px] text-ink-3 sm:col-span-2">Robinhood Chain contract address<input className={`${inputClass} font-mono`} value={tokenAddress} onChange={(event) => setTokenAddress(event.target.value.trim())} placeholder="0x…" required /></label>
          <label className="text-[11px] text-ink-3 sm:col-span-2">Robinhood Chain pool link<input className={inputClass} type="url" value={geckoTerminalUrl} onChange={(event) => setGeckoTerminalUrl(event.target.value)} placeholder="Paste pool URL" required /></label>
          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
            <p className="max-w-2xl text-[10.5px] leading-relaxed text-ink-3">MOPAO verifies that the pool and contract match before listing. Price and market metrics appear as Mopao Terminal data.</p>
            <button type="submit" disabled={add.isPending} className="pill inline-flex items-center gap-2 bg-up px-4 py-2 text-[12px] font-semibold text-bg hover:bg-up/90 disabled:opacity-50">{add.isPending ? <LoaderCircle size={14} className="animate-spin" /> : <BadgeCheck size={14} />} {add.isPending ? "Verifying pool…" : "List on MOPAO"}</button>
          </div>
        </form>
        {formError && <div role="alert" className="mt-3 text-[12px] text-down">{formError}</div>}
      </section>

      <section className="glass overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-4"><div className="text-[14px] font-medium">Managed listings</div><span className="text-[11px] text-ink-3">{listings.data?.listings.length ?? 0} / 100</span></div>
        {listings.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
          : listings.error ? <div role="alert" className="p-5 text-[12px] text-down">Could not load MOPAO listings: {listings.error.message}</div>
            : !listings.data?.listings.length ? <div className="p-8 text-center text-[12px] text-ink-3">No admin-managed listings yet.</div>
              : <div className="divide-y divide-line">{listings.data.listings.map((listing) => <div key={listing.tokenAddress} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                {listing.pool.baseToken.imageUrl ? <img src={listing.pool.baseToken.imageUrl} alt="" className="h-8 w-8 rounded-full bg-surface-2" loading="lazy" /> : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-2 font-mono text-[11px]">{listing.symbol.slice(0, 1)}</span>}
                <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{listing.name} <span className="ml-1 text-ink-3">{listing.symbol}</span></div><div className="mt-0.5 font-mono text-[10px] text-ink-3">{short(listing.tokenAddress)} · {listing.pool.quoteToken.symbol ?? "—"} pair</div></div>
                <a href={listing.geckoTerminalUrl} target="_blank" rel="noreferrer" className="pill inline-flex items-center gap-1.5 bg-surface-2 px-2.5 py-1.5 text-[11px] text-ink-2 hover:text-ink">Pool <ExternalLink size={11} /></a>
                <button type="button" aria-label={`Remove ${listing.name} from MOPAO Listings`} disabled={remove.isPending} onClick={() => remove.mutate(listing.tokenAddress)} className="glass-2 flex h-8 w-8 items-center justify-center rounded-full text-ink-3 hover:text-down disabled:opacity-50"><Trash2 size={13} /></button>
              </div>)}</div>}
      </section>
    </>}
  </div>;
}

function RuntimeControl({ title, description, paused, busy, onToggle }: { title: string; description: string; paused: boolean; busy: boolean; onToggle: () => void }) {
  const live = !paused;
  return <div className="flex items-center justify-between gap-4 px-5 py-4">
    <div><div className="text-[13px] font-medium text-ink">{title}</div><p className="mt-1 text-[10.5px] text-ink-3">{description}</p></div>
    <button type="button" onClick={onToggle} disabled={busy} aria-label={`${live ? "Pause" : "Resume"} ${title}`} className={`pill inline-flex min-w-[84px] items-center justify-center gap-1.5 px-3 py-1.5 text-[10.5px] font-medium disabled:opacity-50 ${live ? "border border-up/25 bg-up-dim text-up hover:bg-up/20" : "border border-line bg-surface-2 text-ink-2 hover:text-ink"}`}>
      {live ? <Pause size={12} /> : <Play size={12} />} {live ? "Live" : "Paused"}
    </button>
  </div>;
}

function ApplicationReviewCard({ application, reason, onReason, onApprove, onReject, busy, error }: {
  application: MopaoListingApplication; reason: string; onReason: (value: string) => void; onApprove: () => void; onReject: () => void; busy: boolean; error: string;
}) {
  const pending = application.status === "in_review";
  return <article className="px-4 py-4 sm:px-5">
    <div className="flex flex-wrap items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 font-mono text-[12px] text-ink-2">{application.ticker.slice(0, 1)}</div>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="text-[13px] font-semibold">{application.projectName}</h3><span className="font-mono text-[10px] text-ink-3">{application.ticker}</span><span className={`rounded-full border px-2 py-0.5 text-[9px] ${pending ? "border-up/25 bg-up-dim text-up" : application.status === "approved" ? "border-up/25 bg-up-dim text-up" : "border-line bg-surface-2 text-ink-3"}`}>{pending ? "In review" : application.status}</span></div><div className="mt-1 break-all font-mono text-[10px] text-ink-3">{application.contractAddress} · Robinhood Chain</div></div>
      <a href={application.geckoTerminalUrl} target="_blank" rel="noreferrer" className="pill inline-flex shrink-0 items-center gap-1.5 border border-line bg-surface-2 px-2.5 py-1.5 text-[10px] text-ink-2 hover:text-ink">Pool <ExternalLink size={10} /></a>
    </div>
    <p className="mt-3 whitespace-pre-line text-[11px] leading-relaxed text-ink-2">{application.description}</p>
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-[10px] text-ink-3">
      <a href={`https://robinhoodchain.blockscout.com/tx/${application.payment.transactionHash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ink-2">Paid {application.payment.amount} USDG · transaction <ExternalLink size={10} /></a>
      <span>From {short(application.payment.sender)}</span>
      <span>Submitted {new Date(application.submittedAt).toLocaleString()}</span>
      {application.website && <a href={application.website} target="_blank" rel="noreferrer" className="hover:text-ink-2">Website ↗</a>}
      {application.xUrl && <a href={application.xUrl} target="_blank" rel="noreferrer" className="hover:text-ink-2">X ↗</a>}
      {application.telegramUrl && <a href={application.telegramUrl} target="_blank" rel="noreferrer" className="hover:text-ink-2">Telegram ↗</a>}
    </div>
    {!pending && application.status === "rejected" && application.rejectionReason && <p className="mt-3 rounded-xl border border-line bg-surface-2 p-3 text-[10px] leading-relaxed text-ink-3">Decision note: {application.rejectionReason}<br />Refunds are not sent automatically; handle according to the published policy.</p>}
    {pending && <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <input aria-label={`Rejection reason for ${application.projectName}`} className={inputClass} value={reason} onChange={(event) => onReason(event.target.value)} placeholder="Reason required to reject" maxLength={500} />
      <button type="button" disabled={busy} onClick={onApprove} className="pill inline-flex items-center justify-center gap-1.5 bg-up px-3.5 py-2 text-[11px] font-semibold text-bg hover:bg-up/90 disabled:opacity-50"><Check size={13} /> Approve & list</button>
      <button type="button" disabled={busy || reason.trim().length < 5} onClick={onReject} className="pill inline-flex items-center justify-center gap-1.5 border border-line bg-surface-2 px-3.5 py-2 text-[11px] text-ink-2 hover:border-down/30 hover:text-down disabled:opacity-40"><X size={13} /> Reject</button>
    </div>}
    {error && pending && <p role="alert" className="mt-2 text-[10.5px] text-down">{error}</p>}
  </article>;
}
