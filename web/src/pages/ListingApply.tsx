import { useState } from "react";
import { Check, CheckCircle2, Copy, LoaderCircle } from "lucide-react";

const input = "mt-1 w-full rounded-lg border border-line bg-bg-2 px-3 py-2 text-[13px] text-ink outline-none transition placeholder:text-ink-3 focus:border-[#ff7a1a]";
const label = "block text-[11.5px] font-semibold text-ink-2";
const mono = `${input} font-mono`;
const card = "glass p-4";
const title = "text-[13.5px] font-bold text-ink";

const PACKAGE = [
  { name: "Partner Earn", give: "Min. $50 of Your Token", text: "MOPAO holders stake MOPAO and earn your token." },
  { name: "Partner Stake", give: "Min. $100 of MOPAO", text: "Your holders stake your token and earn MOPAO." },
];

const REQUIREMENTS = [
  "Your token is on Robinhood Chain",
  "At least $1,000 of liquidity, locked",
  "No honeypot, no new minting, no hidden tax",
  "An active X account or Telegram group",
  "All rewards deposited before the pools open",
  "Both pools run for at least 14 days",
];

/** Wallet that receives listing deposits. While empty the form asks for no payment. */
const DEPOSIT_ADDRESS: string = "0x612861670071dBE278259DC8dCa0124Ce1D9a272";

const EMPTY = { tokenTx: "", mopaoTx: "", projectName: "", ticker: "", contractAddress: "", reward: "", days: "14", lockUrl: "", contact: "", website: "", note: "" };

/** Where a project applies for a partner staking pool. */
export default function ListingApply() {
  const [form, setForm] = useState(EMPTY);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const bind = (key: keyof typeof EMPTY) => ({ value: form[key], onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value })) });

  const copy = async () => {
    try { await navigator.clipboard.writeText(DEPOSIT_ADDRESS); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* the address can still be selected by hand */ }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setSending(true);
    try {
      const response = await fetch("/api/staking-listing/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, days: Number(form.days) }),
        signal: AbortSignal.timeout(20000),
      });
      const body = await response.json().catch(() => ({})) as { message?: string };
      if (!response.ok) throw new Error(body.message || "Could not send your application. Try again.");
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== "TimeoutError" ? cause.message : "Could not send your application. Try again.");
    } finally { setSending(false); }
  };

  return <div className="mx-auto max-w-[1180px] space-y-3 pb-6">
    <header className="grid items-center gap-4 rounded-2xl bg-gradient-to-br from-[#ff9a3c] to-[#e8590c] px-5 py-4 text-white lg:grid-cols-[minmax(0,1fr)_auto]">
      <div>
        <h1 className="text-[24px] font-extrabold leading-tight">List Your Token</h1>
        <p className="mt-1 text-[12.5px] opacity-95">One listing opens two staking pools, from $150.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {PACKAGE.map((pool) => <div key={pool.name} className="rounded-xl bg-white/95 px-3.5 py-2.5 text-[#33170a]">
          <span className="block text-[10.5px] font-bold uppercase tracking-wide text-[#e8590c]">{pool.name}</span>
          <span className="block text-[15px] font-extrabold">{pool.give}</span>
          <span className="block text-[11px] opacity-70">{pool.text}</span>
        </div>)}
      </div>
    </header>

    {sent ? <section className="glass flex flex-col items-center gap-3 p-10 text-center">
      <CheckCircle2 size={44} className="text-[#e8590c]" />
      <h2 className="text-xl font-bold text-ink">Application Sent</h2>
      <p className="max-w-sm text-[13px] text-ink-2">We will check your token and your deposit, then contact you on the handle you gave us.</p>
      <button type="button" onClick={() => { setForm(EMPTY); setSent(false); }} className="mt-2 rounded-full border border-line px-5 py-2 text-[12px] font-semibold text-ink-2">Send Another</button>
    </section> : <form onSubmit={submit} className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        <section className={card}>
          <h2 className={title}>Your Project</h2>
          <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2.5">
            <label className={label}>Project Name<input className={input} required maxLength={64} placeholder="Your project" {...bind("projectName")} /></label>
            <label className={label}>Token Ticker<input className={input} required maxLength={17} placeholder="TOKEN" {...bind("ticker")} /></label>
            <label className={`${label} col-span-2`}>Contract Address<input className={mono} required pattern="\s*0x[a-fA-F0-9]{40}\s*" placeholder="0x..." {...bind("contractAddress")} /></label>
            <label className={label}>Token Reward (Min. $50)<input className={input} required maxLength={100} placeholder="1,000,000 TOKEN" {...bind("reward")} /></label>
            <label className={label}>Pool Length (Days)<input className={input} required type="number" min={14} max={730} {...bind("days")} /></label>
            <label className={`${label} col-span-2`}>Liquidity Lock Link<input className={input} required type="url" placeholder="https://..." {...bind("lockUrl")} /></label>
            <label className={label}>Your Telegram or X<input className={input} required maxLength={100} placeholder="@yourname" {...bind("contact")} /></label>
            <label className={label}>Website (Optional)<input className={input} type="url" placeholder="https://..." {...bind("website")} /></label>
            <label className={`${label} col-span-2`}>Anything Else (Optional)<textarea className={`${input} h-14 resize-y`} maxLength={600} {...bind("note")} /></label>
          </div>
        </section>
      </div>

      <div className="space-y-3">
        <section className={card}>
          <div className="flex items-center justify-between gap-3">
            <h2 className={title}>Send Your Deposit</h2>
            <div className="flex gap-1.5">
            <a href="https://ponsfamily.com/launchpad/0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096" target="_blank" rel="noreferrer" className="rounded-full border border-[#f26a0a] px-3.5 py-1.5 text-[11.5px] font-bold text-[#e8590c]">Buy on Pons</a>
            <a href="/trade/spot/4663/0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096" target="_blank" rel="noreferrer" className="rounded-full bg-[#f26a0a] px-3.5 py-1.5 text-[11.5px] font-bold text-white">Buy MOPAO</a>
            </div>
          </div>
          <p className="mt-2 text-[12px] leading-snug text-ink-2">Send <b>at least $100 of MOPAO</b> and <b>at least $50 of your token</b> to this wallet on Robinhood Chain.</p>
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-dashed border-[#ff7a1a] bg-[#ff7a1a12] py-1.5 pl-3 pr-1.5">
            <code className="min-w-0 flex-1 select-all break-all font-mono text-[11.5px] text-ink">{DEPOSIT_ADDRESS}</code>
            <button type="button" onClick={() => void copy()} className="flex shrink-0 items-center gap-1 rounded-md bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink-2">{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? "Copied" : "Copy"}</button>
          </div>
          <div className="mt-2.5 space-y-2.5">
            <label className={label}>MOPAO TX Hash<input className={mono} required pattern="\s*0x[a-fA-F0-9]{64}\s*" placeholder="0x..." {...bind("mopaoTx")} /></label>
            <label className={label}>Your Token TX Hash<input className={mono} required pattern="\s*0x[a-fA-F0-9]{64}\s*" placeholder="0x..." {...bind("tokenTx")} /></label>
          </div>
          {error && <p role="alert" className="mt-2 text-[12px] font-semibold text-down">{error}</p>}
          <button type="submit" disabled={sending} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#ff8f2e] to-[#f26a0a] py-3 text-[14px] font-bold text-white disabled:opacity-60">
            {sending && <LoaderCircle size={16} className="animate-spin" />}{sending ? "Sending..." : "Apply"}
          </button>
          <p className="mt-2 text-center text-[11px] text-ink-3">If we decline your application, we send everything back.</p>
        </section>

        <section className={card}>
          <div className="flex items-center justify-between gap-3">
            <h2 className={title}>Requirements</h2>
            <a href="/docs/list-your-token" className="text-[11.5px] font-semibold text-[#e8590c]">Full guide</a>
          </div>
          <ul className="mt-2 grid gap-x-3 gap-y-1.5 sm:grid-cols-2">
            {REQUIREMENTS.map((item) => <li key={item} className="flex gap-1.5 text-[11.5px] leading-snug text-ink-2">
              <Check size={13} className="mt-px shrink-0 text-[#e8590c]" />{item}
            </li>)}
          </ul>
        </section>
      </div>
    </form>}
  </div>;
}
