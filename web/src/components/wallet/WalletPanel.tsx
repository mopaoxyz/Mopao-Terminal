import { useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import type { Connector } from "wagmi";
import { LoaderCircle, LogOut, Wallet } from "lucide-react";
import { robinhoodChain } from "../../lib/wallet";

type Eip1193Provider = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };

function walletError(error: unknown): string {
  if (codeOf(error) === 4001) return "Connection was declined in your wallet.";
  return error instanceof Error ? error.message : "Wallet request failed. Try again.";
}

function codeOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const direct = "code" in error ? Number((error as { code?: unknown }).code) : NaN;
  if (Number.isFinite(direct)) return direct;
  const cause = "cause" in error ? (error as { cause?: unknown }).cause : undefined;
  return typeof cause === "object" && cause !== null && "code" in cause ? Number((cause as { code?: unknown }).code) : undefined;
}

function shortAddress(address: string): string { return `${address.slice(0, 6)}…${address.slice(-4)}`; }

export function WalletPanel({ compact = false }: { compact?: boolean }) {
  const account = useAccount();
  const { connectors, connectAsync, isPending: isConnecting, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync, isPending: isSwitching, error: switchError } = useSwitchChain();
  const [actionError, setActionError] = useState<string | null>(null);
  const isRobinhood = account.isConnected && account.chainId === robinhoodChain.id;

  const connectWallet = async (connector: Connector) => {
    setActionError(null);
    try { await connectAsync({ connector }); }
    catch (error) { setActionError(walletError(error)); }
  };

  const switchToRobinhood = async () => {
    setActionError(null);
    try {
      await switchChainAsync({ chainId: robinhoodChain.id });
    } catch (error) {
      if (codeOf(error) !== 4902) {
        setActionError(walletError(error));
        return;
      }
      try {
        const provider = await account.connector?.getProvider() as Eip1193Provider | undefined;
        if (!provider || typeof provider.request !== "function") throw new Error("This wallet cannot add Robinhood Chain automatically.");
        await provider.request({ method: "wallet_addEthereumChain", params: [{
          chainId: "0x1237",
          chainName: robinhoodChain.name,
          nativeCurrency: robinhoodChain.nativeCurrency,
          rpcUrls: robinhoodChain.rpcUrls.default.http,
          blockExplorerUrls: [robinhoodChain.blockExplorers.default.url],
        }] });
        await switchChainAsync({ chainId: robinhoodChain.id });
      } catch (addError) { setActionError(walletError(addError)); }
    }
  };

  return <div className={compact ? "mx-4 mt-3 border-y border-line py-3" : "rounded-2xl border border-line bg-surface-1 p-4"}>
    {!account.isConnected ? <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0"><div className="text-[12px] font-medium text-ink">Connect Robinhood Chain wallet</div><div className="mt-0.5 text-[10.5px] text-ink-3">Read-only connection · no signature required</div></div>
      <div className="flex flex-wrap items-center gap-2">
        {connectors.length ? connectors.map((connector) => <button key={connector.uid} disabled={isConnecting} onClick={() => void connectWallet(connector)} className="pill inline-flex items-center gap-1.5 bg-gold px-3 py-1.5 text-[11px] font-medium text-bg transition hover:bg-gold-2 disabled:opacity-60">
          {isConnecting ? <LoaderCircle size={12} className="animate-spin" /> : <Wallet size={12} />} {isConnecting ? "Connecting…" : `Connect ${connector.name}`}
        </button>) : <span className="text-[11px] text-ink-3">No compatible browser wallet detected.</span>}
      </div>
      {(actionError || connectError) && <div role="alert" className="w-full text-[11px] text-down">{actionError ?? walletError(connectError)}</div>}
      {account.status === "reconnecting" && <div className="w-full text-[10.5px] text-ink-3">Checking an existing wallet connection…</div>}
    </div> : <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${isRobinhood ? "bg-up" : "bg-gold"}`} />
          {account.address ? <a href={`https://robinhoodchain.blockscout.com/address/${account.address}`} target="_blank" rel="noreferrer" title="View wallet on Robinhood Chain Explorer" className="font-mono text-[11.5px] text-ink transition hover:text-up">{shortAddress(account.address)}</a> : <span className="font-mono text-[11.5px] text-ink">Connected</span>}
          <span className="pill bg-surface-2 px-2 py-0.5 text-[9.5px] text-ink-2">{isRobinhood ? robinhoodChain.name : `Chain ${account.chainId ?? "unknown"}`}</span>
        </div>
        <div className="mt-0.5 text-[10px] text-ink-3">{isRobinhood ? "Live wallet inventory · read only" : "Switch networks to load Robinhood Chain assets"}</div>
      </div>
      <div className="flex items-center gap-2">
        {!isRobinhood && <button disabled={isSwitching} onClick={() => void switchToRobinhood()} className="pill bg-gold px-3 py-1.5 text-[10.5px] font-medium text-bg hover:bg-gold-2 disabled:opacity-60">{isSwitching ? "Switching…" : "Switch network"}</button>}
        <button onClick={() => { setActionError(null); disconnect(); }} className="glass-2 pill inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10.5px] text-ink-2 transition hover:text-ink"><LogOut size={11} /> Disconnect</button>
      </div>
      {(actionError || switchError) && <div role="alert" className="w-full text-[11px] text-down">{actionError ?? walletError(switchError)}</div>}
    </div>}
  </div>;
}
