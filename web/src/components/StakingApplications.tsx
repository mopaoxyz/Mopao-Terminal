import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { checkDeposit } from "../lib/deposit-check";

type Application = {
  id: string; projectName: string; ticker: string; contractAddress: string;
  reward: string; days: number; lockUrl: string; contact: string; website: string; note: string; tokenTx?: string; mopaoTx?: string;
  status: "new" | "approved" | "rejected"; submittedAt: string;
};

async function call<T>(path: string, session: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/robinhood/mopao-admin/${path}`, { ...init, headers: { Authorization: `Bearer ${session}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => ({})) as T & { message?: string };
  if (!response.ok) throw new Error(body.message || "Request failed.");
  return body;
}

const MOPAO = "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096";

/** One deposit: the hash the project pasted, checked against the chain. */
function DepositRow({ name, hash, token, wallet }: { name: string; hash?: string; token: string; wallet: string }) {
  const check = useQuery({ queryKey: ["deposit", hash, token, wallet], queryFn: () => checkDeposit(hash!, token, wallet), enabled: Boolean(hash), staleTime: 5 * 60_000, retry: 1 });
  const result = check.data;
  return <div className="rounded-lg border border-line px-3 py-2">
    <div className="flex items-center justify-between gap-2 text-[11.5px]">
      <b className="text-ink-2">{name} Deposit</b>
      {!hash ? <span className="text-ink-3">Not sent</span>
        : check.isLoading ? <span className="text-ink-3">Checking...</span>
        : check.isError ? <button type="button" onClick={() => void check.refetch()} className="font-semibold text-ink-2">Could not check, try again</button>
        : result?.ok ? <span className="flex items-center gap-1 font-bold text-up"><Check size={13} /> Received {result.amount}</span>
        : <span className="flex items-center gap-1 text-right font-bold text-down"><X size={13} className="shrink-0" /> {result?.reason}</span>}
    </div>
    {hash && <a href={`https://robinhoodchain.blockscout.com/tx/${hash}`} target="_blank" rel="noreferrer" className="mt-1 block break-all font-mono text-[10.5px] text-[#e8590c] hover:underline">{hash}</a>}
  </div>;
}

const TABS = [
  { id: "new", label: "New" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
] as const;

const chip = "rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#e8590c] hover:bg-surface-3";

/** Partner pool applications from /listing, for the signed-in admin. */
export function StakingApplications({ session, wallet }: { session: string; wallet: string }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<Application["status"]>("new");
  const list = useQuery({ queryKey: ["staking-applications", session], queryFn: () => call<{ applications: Application[] }>("staking-applications", session), refetchInterval: 60_000 });
  const decide = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "approved" | "rejected" }) => call(`staking-applications/${id}`, session, { method: "POST", body: JSON.stringify({ status }) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["staking-applications"] }),
  });
  const applications = list.data?.applications ?? [];
  const shown = applications.filter((item) => item.status === tab);
  const explorer = "https://robinhoodchain.blockscout.com";

  return <>
    <div className="grid grid-cols-3 gap-3">
      {TABS.map((item) => <button type="button" key={item.id} aria-pressed={tab === item.id} onClick={() => setTab(item.id)} className={`glass border-2 px-4 py-3 text-left ${tab === item.id ? "!border-[#ff7a1a]" : "border-transparent"}`}>
        <span className="block text-[11.5px] font-semibold text-ink-3">{item.label}</span>
        <span className="block text-[22px] font-extrabold text-ink">{applications.filter((entry) => entry.status === item.id).length}</span>
      </button>)}
    </div>
    {(list.error || decide.error) && <p role="alert" className="text-[12px] text-down">{(list.error || decide.error)?.message}</p>}
    {!shown.length ? <div className="glass p-10 text-center text-[12.5px] text-ink-3">{list.isLoading ? "Loading..." : tab === "new" ? "No new applications yet. Share app.mopao.xyz/listing to get some." : "Nothing here yet."}</div>
      : <div className="grid gap-3 lg:grid-cols-2">{shown.map((item) => <article key={item.id} className="glass flex flex-col gap-2.5 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-bold text-ink">{item.projectName} <span className="font-mono text-[11.5px] text-ink-3">${item.ticker}</span></h3>
            <p className="text-[11px] text-ink-3">{new Date(item.submittedAt).toLocaleString()}</p>
          </div>
          <span className="rounded-full bg-[#ff7a1a1f] px-2.5 py-1 text-[11.5px] font-bold text-[#e8590c]">{item.contact}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[12px]">
          <div className="rounded-lg bg-surface-2 px-3 py-2"><span className="block text-[10.5px] text-ink-3">Token Reward</span><b className="text-ink">{item.reward}</b></div>
          <div className="rounded-lg bg-surface-2 px-3 py-2"><span className="block text-[10.5px] text-ink-3">Pool Length</span><b className="text-ink">{item.days} days</b></div>
        </div>
        <p className="break-all font-mono text-[11px] text-ink-3">{item.contractAddress}</p>
        {item.note && <p className="whitespace-pre-line text-[12px] text-ink-2">{item.note}</p>}
        <div className="space-y-1.5">
          <DepositRow name="MOPAO" hash={item.mopaoTx} token={MOPAO} wallet={wallet} />
          <DepositRow name={item.ticker} hash={item.tokenTx} token={item.contractAddress} wallet={wallet} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <a className={chip} href={`${explorer}/token/${item.contractAddress}`} target="_blank" rel="noreferrer">Token</a>
          <a className={chip} href={item.lockUrl} target="_blank" rel="noreferrer noopener">Liquidity Lock</a>
          {item.website && <a className={chip} href={item.website} target="_blank" rel="noreferrer noopener">Website</a>}
        </div>
        {item.status === "new" && <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
          <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ id: item.id, status: "approved" })} className="flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-[#ff8f2e] to-[#f26a0a] py-2.5 text-[12.5px] font-bold text-white disabled:opacity-50"><Check size={14} /> Approve</button>
          <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ id: item.id, status: "rejected" })} className="flex items-center justify-center gap-1.5 rounded-xl border border-line py-2.5 text-[12.5px] font-semibold text-ink-2 disabled:opacity-50"><X size={14} /> Reject</button>
        </div>}
      </article>)}</div>}
  </>;
}
