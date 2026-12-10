import { useEffect, useState } from "react";
import { LoaderCircle, LogOut, ShieldCheck, Wallet } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useConnect, useDisconnect, useSignMessage } from "wagmi";
import { ApiError, api, getMopaoAdminSession, setMopaoAdminSession } from "../lib/api";
import { StakingApplications } from "../components/StakingApplications";

const short = (value: string) => `${value.slice(0, 6)}...${value.slice(-4)}`;

/** Owner-only page: sign in with the admin wallet, then review staking pool applications. */
export default function MopaoListings() {
  const queryClient = useQueryClient();
  const account = useAccount();
  const { connectors, connectAsync, isPending: connecting } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const status = useQuery({ queryKey: ["mopao-admin-status"], queryFn: api.mopaoAdminStatus, staleTime: 60_000 });
  const [session, setSession] = useState(getMopaoAdminSession);
  const [error, setError] = useState("");
  const admin = status.data?.adminAddress ?? "";
  const ownerWallet = Boolean(account.address && admin && account.address.toLowerCase() === admin.toLowerCase());
  const sessionQuery = useQuery({ queryKey: ["mopao-admin-session", session], queryFn: () => api.mopaoAdminSession(session), enabled: ownerWallet && Boolean(session), staleTime: 0, retry: false });
  const authenticated = ownerWallet && Boolean(session) && sessionQuery.data?.authenticated === true;

  useEffect(() => {
    if (session && sessionQuery.data?.authenticated === false) { setMopaoAdminSession(""); setSession(""); }
  }, [session, sessionQuery.data?.authenticated]);

  // A browser can hold several wallets: drop the current one, then ask the chosen one for its account.
  const pickWallet = async (connector: (typeof connectors)[number]) => {
    setError("");
    try {
      if (account.address) await disconnectAsync();
      await connectAsync({ connector });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Wallet connection failed."); }
  };

  const signIn = async () => {
    if (!account.address) return;
    setError("");
    try {
      const challenge = await api.mopaoAdminChallenge(account.address);
      const signature = await signMessageAsync({ message: challenge.message });
      const result = await api.mopaoAdminVerify(account.address, challenge.message, signature);
      setMopaoAdminSession(result.token);
      setSession(result.token);
      await queryClient.invalidateQueries({ queryKey: ["mopao-admin-session"] });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : cause instanceof Error && cause.name === "UserRejectedRequestError" ? "You declined the signature." : "Sign in failed. Try again.");
    }
  };

  const signOut = () => { setMopaoAdminSession(""); setSession(""); };

  return <div className="mx-auto max-w-[1180px] space-y-3 pb-6">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-br from-[#ff9a3c] to-[#e8590c] px-5 py-4 text-white">
      <div>
        <h1 className="text-[24px] font-extrabold leading-tight">Listing Admin</h1>
        <p className="mt-1 text-[12.5px] opacity-95">Review the projects that want a staking pool.</p>
      </div>
      {authenticated && <div className="flex items-center gap-2 text-[12px] font-semibold">
        <span className="rounded-full bg-white/95 px-3 py-1.5 font-mono text-[#33170a]">{short(admin)}</span>
        <button type="button" onClick={signOut} className="flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5"><LogOut size={13} /> Sign Out</button>
      </div>}
    </header>

    {authenticated ? <StakingApplications session={session} wallet={admin} /> : <section className="glass mx-auto flex max-w-md flex-col items-center gap-3 p-7 text-center">
      <ShieldCheck size={34} className="text-[#e8590c]" />
      {status.isLoading ? <LoaderCircle size={18} className="animate-spin text-ink-3" />
        : !admin ? <p className="text-[13px] text-ink-2">The admin wallet is not set on the server.</p>
        : ownerWallet ? <>
          <h2 className="text-[16px] font-bold text-ink">Admin Wallet Connected</h2>
          <p className="text-[12px] text-ink-3">Sign a message to open the page. It is free and moves no funds.</p>
          <button type="button" disabled={signing} onClick={() => void signIn()} className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#ff8f2e] to-[#f26a0a] py-3 text-[13.5px] font-bold text-white disabled:opacity-60">{signing && <LoaderCircle size={15} className="animate-spin" />} Sign In</button>
        </> : <>
          <h2 className="text-[16px] font-bold text-ink">Connect the Admin Wallet</h2>
          <p className="text-[12px] text-ink-3">{account.address ? <>You are connected with {short(account.address)}. The admin is {short(admin)}.</> : <>The admin is {short(admin)}.</>}</p>
          <div className="mt-1 grid w-full gap-2">{connectors.map((connector) => <button key={connector.uid} type="button" disabled={connecting} onClick={() => void pickWallet(connector)} className="flex items-center justify-center gap-2 rounded-xl border border-line bg-surface-2 py-2.5 text-[13px] font-semibold text-ink hover:bg-surface-3 disabled:opacity-50">{connector.icon ? <img src={connector.icon} alt="" className="h-4 w-4 rounded" /> : <Wallet size={14} />}{connector.name}</button>)}</div>
        </>}
      {error && <p role="alert" className="text-[12px] text-down">{error}</p>}
    </section>}
  </div>;
}
