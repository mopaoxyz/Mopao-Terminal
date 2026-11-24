import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Clipboard, ExternalLink, LoaderCircle, ShieldCheck } from "lucide-react";
import { api, type MopaoListingApplication } from "../lib/api";
import { PageHeader } from "../components/ui/PageHeader";

const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;
type Details = { projectName: string; ticker: string; contractAddress: string; network: "robinhood"; geckoTerminalUrl: string; website: string; xUrl: string; telegramUrl: string; description: string };

function Stepper({ active }: { active: number }) {
  return <ol className="grid grid-cols-3 gap-2" aria-label="Application steps">
    {["Project details", "Submission payment", "Submit for review"].map((label, index) => <li key={label} className="min-w-0">
      <div className={`mb-2 h-1 rounded-full ${index + 1 <= active ? "bg-up" : "bg-surface-3"}`} />
      <span className={`text-[10px] font-medium sm:text-[11px] ${index + 1 === active ? "text-ink" : index + 1 < active ? "text-up" : "text-ink-3"}`}>{String(index + 1).padStart(2, "0")} <span className="hidden sm:inline">· {label}</span></span>
    </li>)}
  </ol>;
}

function ApplicationStatus({ application }: { application: MopaoListingApplication }) {
  const status = application.status;
  return <section className="glass mx-auto max-w-3xl p-5 sm:p-7">
    <div className="flex items-start gap-3"><div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${status === "approved" ? "bg-up-dim text-up" : status === "rejected" ? "bg-down-dim text-down" : "bg-surface-2 text-ink-2"}`}>{status === "approved" ? <BadgeCheck size={19} /> : status === "rejected" ? <ShieldCheck size={19} /> : <LoaderCircle size={18} />}</div>
      <div className="min-w-0 flex-1"><p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-3">Application status</p><h2 className="mt-1 text-xl font-semibold text-ink">{status === "approved" ? "MOPAO Listed" : status === "rejected" ? "Application rejected" : "Under review"}</h2><p className="mt-2 text-[12px] leading-relaxed text-ink-2">{status === "approved" ? "The project has been approved and is now included in MOPAO markets with its MOPAO Listed badge." : status === "rejected" ? application.rejectionReason || "The team has declined this application." : "Your payment was verified and the application is in the MOPAO review queue. Listing is not automatic."}</p></div>
    </div>
    <div className="mt-5 grid gap-3 rounded-2xl border border-line bg-bg-2 p-4 sm:grid-cols-2"><div><div className="text-[10px] uppercase tracking-wider text-ink-3">Project</div><div className="mt-1 text-[13px] font-medium">{application.projectName} <span className="text-ink-3">{application.ticker}</span></div></div><div><div className="text-[10px] uppercase tracking-wider text-ink-3">Application ID</div><div className="mt-1 font-mono text-[12px] text-ink-2">{application.id}</div></div><div className="sm:col-span-2"><div className="text-[10px] uppercase tracking-wider text-ink-3">Verified payment</div><a href={`https://robinhoodchain.blockscout.com/tx/${application.payment.transactionHash}`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-2 hover:text-up">{short(application.payment.transactionHash)} · {application.payment.amount} USDG <ExternalLink size={11} /></a></div></div>
    <Link to="/robinhood" className="mt-5 inline-flex items-center gap-2 text-[12px] text-ink-2 hover:text-ink"><ArrowLeft size={13} /> Return to market explorer</Link>
  </section>;
}

export default function MopaoListingApply() {
  const [params] = useSearchParams();
  const applicationId = params.get("id") ?? "";
  const statusQuery = useQuery({ queryKey: ["mopao-listing-application", applicationId], queryFn: () => api.mopaoListingApplication(applicationId), enabled: /^[a-f0-9]{32}$/.test(applicationId), retry: false });
  const paymentInfo = useQuery({ queryKey: ["mopao-listing-payment-info"], queryFn: api.mopaoListingPaymentInfo, staleTime: 5 * 60_000 });
  const [step, setStep] = useState(1);
  const [details, setDetails] = useState<Details>({ projectName: "", ticker: "", contractAddress: "", network: "robinhood", geckoTerminalUrl: "", website: "", xUrl: "", telegramUrl: "", description: "" });
  const [transactionHash, setTransactionHash] = useState("");
  const [submitted, setSubmitted] = useState<MopaoListingApplication | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);

  const update = (key: keyof Details, value: string) => setDetails((previous) => ({ ...previous, [key]: value }));
  const copyAddress = async () => {
    if (!paymentInfo.data?.paymentAddress) return;
    try { await navigator.clipboard.writeText(paymentInfo.data.paymentAddress); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { setError("Clipboard access is unavailable; copy the address manually."); }
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError(""); setSending(true);
    try {
      const result = await api.submitMopaoListingApplication({ ...details, transactionHash });
      setSubmitted(result.application); setStep(3);
      window.history.replaceState({}, "", `/mopao-listing?id=${result.application.id}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not verify this payment and submit the application."); }
    finally { setSending(false); }
  };

  if (applicationId) return <div className="space-y-5"><PageHeader eyebrow="Mopao Terminal · Listings" title="Application" description="Track the review decision for this Mopao Listing submission." />{! /^[a-f0-9]{32}$/.test(applicationId) ? <div role="alert" className="glass p-6 text-[13px] text-down">That application link is invalid.</div> : statusQuery.isLoading ? <div className="glass p-6 text-[13px] text-ink-3">Loading application…</div> : statusQuery.error ? <div role="alert" className="glass p-6 text-[13px] text-down">Application status is unavailable. Check the application ID or try again later.</div> : statusQuery.data && <ApplicationStatus application={statusQuery.data.application} />}</div>;
  if (submitted) return <div className="space-y-5"><PageHeader eyebrow="Mopao Terminal · Listings" title="Application received" description="Payment has been verified on Robinhood Chain." /><ApplicationStatus application={submitted} /></div>;

  return <div className="space-y-5">
    <Link to="/robinhood" className="inline-flex items-center gap-1.5 text-[11px] text-ink-3 transition hover:text-ink-2"><ArrowLeft size={12} /> Market Explorer</Link>
    <PageHeader eyebrow="Mopao Terminal · Project listings" title="Apply for an MOPAO listing" description="Share your project details. Paid applications are reviewed by the MOPAO team; submission does not guarantee approval." />
    <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section className="glass min-w-0 p-4 sm:p-6">
        <Stepper active={step} />
        {step === 1 && <form className="mt-6 space-y-4" onSubmit={(event) => { event.preventDefault(); setError(""); setStep(2); }}>
          <div><h2 className="text-[16px] font-semibold">Project details</h2><p className="mt-1 text-[11px] text-ink-3">Tell us what the team should review.</p></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[11px] text-ink-3">Project name<input className={inputClass} maxLength={64} required value={details.projectName} onChange={(e) => update("projectName", e.target.value)} placeholder="Project name" /></label>
            <label className="text-[11px] text-ink-3">Token ticker<input className={`${inputClass} uppercase`} maxLength={16} pattern="[A-Za-z0-9._-]{1,16}" required value={details.ticker} onChange={(e) => update("ticker", e.target.value)} placeholder="TOKEN" /></label>
            <label className="text-[11px] text-ink-3 sm:col-span-2">Contract address<input className={`${inputClass} font-mono`} required pattern="0x[a-fA-F0-9]{40}" value={details.contractAddress} onChange={(e) => update("contractAddress", e.target.value.trim())} placeholder="0x…" /></label>
            <label className="text-[11px] text-ink-3">Network<select className={inputClass} value={details.network} disabled><option value="robinhood">Robinhood Chain · 4663</option></select></label>
            <label className="text-[11px] text-ink-3">Robinhood Chain pool URL<input className={inputClass} required type="url" pattern="https://(www\.)?geckoterminal\.com/robinhood/pools/.+" value={details.geckoTerminalUrl} onChange={(e) => update("geckoTerminalUrl", e.target.value.trim())} placeholder="https://…/robinhood/pools/…" /></label>
            <label className="text-[11px] text-ink-3">Website <span className="text-ink-3/70">· optional</span><input className={inputClass} type="url" value={details.website} onChange={(e) => update("website", e.target.value.trim())} placeholder="https://…" /></label>
            <label className="text-[11px] text-ink-3">X <span className="text-ink-3/70">· optional</span><input className={inputClass} type="url" value={details.xUrl} onChange={(e) => update("xUrl", e.target.value.trim())} placeholder="https://x.com/…" /></label>
            <label className="text-[11px] text-ink-3 sm:col-span-2">Telegram <span className="text-ink-3/70">· optional</span><input className={inputClass} type="url" value={details.telegramUrl} onChange={(e) => update("telegramUrl", e.target.value.trim())} placeholder="https://t.me/…" /></label>
            <label className="text-[11px] text-ink-3 sm:col-span-2">Project description<textarea className={`${inputClass} min-h-28 resize-y`} minLength={20} maxLength={1000} required value={details.description} onChange={(e) => update("description", e.target.value)} placeholder="What does the project do? What should reviewers know?" /></label>
          </div>
          {error && <div role="alert" className="text-[12px] text-down">{error}</div>}
          <div className="flex justify-end"><button type="submit" className="pill inline-flex items-center gap-2 bg-up px-4 py-2.5 text-[12px] font-semibold text-bg transition hover:bg-up/90">Continue to payment <ArrowRight size={14} /></button></div>
        </form>}
        {step === 2 && <form className="mt-6 space-y-5" onSubmit={submit}>
          <div><h2 className="text-[16px] font-semibold">Submission payment</h2><p className="mt-1 text-[11px] leading-relaxed text-ink-3">Pay the exact application fee, then submit the transaction hash for on-chain verification.</p></div>
          {!paymentInfo.data?.configured && !paymentInfo.isLoading && <div role="alert" className="rounded-xl border border-down/30 bg-down-dim p-3 text-[12px] text-down">Payment verification is not configured on the MOPAO server yet.</div>}
          {paymentInfo.isLoading ? <div className="rounded-xl border border-line bg-bg-2 p-4 text-[12px] text-ink-3">Loading payment details…</div> : paymentInfo.data?.configured && <>
            <div className="rounded-2xl border border-line bg-bg-2 p-4 sm:p-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><div className="text-[10px] uppercase tracking-[0.14em] text-ink-3">Application fee</div><div className="mt-1 font-display text-3xl font-semibold">30 <span className="text-lg text-ink-2">USDG</span></div></div><span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[10px] text-ink-2">Robinhood Chain · 4663</span></div>
              <div className="mt-4 text-[10px] uppercase tracking-wider text-ink-3">Send to</div><div className="mt-1 flex gap-2"><code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-surface px-3 py-2.5 font-mono text-[11px] text-ink-2">{paymentInfo.data.paymentAddress}</code><button type="button" onClick={() => void copyAddress()} className="pill inline-flex shrink-0 items-center gap-1.5 border border-line bg-surface-2 px-3 text-[11px] text-ink-2 hover:text-ink">{copied ? <Check size={13} /> : <Clipboard size={13} />}{copied ? "Copied" : "Copy"}</button></div>
              <details className="mt-3 text-[10px] text-ink-3"><summary className="cursor-pointer">USDG token contract</summary><code className="mt-2 block break-all font-mono">{paymentInfo.data.tokenAddress}</code></details>
            </div>
            <label className="block text-[11px] text-ink-3">Robinhood Chain transaction hash<input className={`${inputClass} font-mono`} required pattern="0x[a-fA-F0-9]{64}" value={transactionHash} onChange={(e) => setTransactionHash(e.target.value.trim())} placeholder="0x…" /></label>
            <div className="rounded-xl border border-line bg-surface-2/60 p-3 text-[10.5px] leading-relaxed text-ink-3">A confirmed transfer of exactly 30 USDG is required. MOPAO verifies the chain, token contract, recipient, amount, and transaction sender. Payment is a submission fee; approval and the MOPAO Listed badge are not guaranteed. Rejected applications follow the published refund policy; refunds are not sent automatically by this form.</div>
          </>}
          {error && <div role="alert" className="text-[12px] text-down">{error}</div>}
          <div className="flex flex-col-reverse justify-between gap-2 sm:flex-row"><button type="button" onClick={() => setStep(1)} className="pill border border-line bg-surface-2 px-4 py-2.5 text-[12px] text-ink-2 hover:text-ink">Back to details</button><button type="submit" disabled={sending || !paymentInfo.data?.configured} className="pill inline-flex items-center justify-center gap-2 bg-up px-4 py-2.5 text-[12px] font-semibold text-bg transition hover:bg-up/90 disabled:cursor-not-allowed disabled:opacity-50">{sending ? <><LoaderCircle size={14} className="animate-spin" /> Verifying payment…</> : <>Verify payment & submit <ArrowRight size={14} /></>}</button></div>
        </form>}
        {step === 3 && <div className="mt-6"><h2 className="text-[16px] font-semibold">Submitted for review</h2><p className="mt-1 text-[11px] text-ink-3">Payment verified. The MOPAO team will review the project details.</p></div>}
      </section>
      <aside className="space-y-3 lg:sticky lg:top-5 lg:self-start">
        <div className="glass p-4"><h2 className="text-[12px] font-semibold text-ink">How review works</h2><div className="mt-3 space-y-3 text-[10.5px] leading-relaxed text-ink-3"><p><span className="text-up">01</span> · The team checks the project, contract, market and submitted links.</p><p><span className="text-up">02</span> · A verified 30 USDG submission enters the private admin review queue.</p><p><span className="text-up">03</span> · Only an admin approval publishes the token with the MOPAO Listed badge.</p></div><Link to="/robinhood" className="mt-4 inline-flex items-center gap-1 text-[10px] text-ink-2 hover:text-ink">Explore MOPAO markets <ArrowRight size={10} /></Link></div>
        <div className="px-1 text-[10px] leading-relaxed text-ink-3">The badge reflects MOPAO’s listing decision, not a security audit, endorsement of returns, or guarantee of market quality.</div>
      </aside>
    </div>
  </div>;
}

const inputClass = "mt-1.5 w-full rounded-xl border border-line bg-bg-2 px-3.5 py-3 text-[13px] text-ink outline-none transition placeholder:text-ink-3 hover:border-line-2 focus-visible:border-line-2 focus-visible:ring-2 focus-visible:ring-[var(--mopao-focus-ring)]";
