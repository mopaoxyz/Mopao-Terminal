/** The wallet used on the staking page, and the three things it can do there. */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { useAccount, useConnect, useDisconnect, useSendTransaction, useSwitchChain, type Connector } from "wagmi";
import { useMopaoWallet } from "./mopao-wallet";
import { robinhoodChain } from "./wallet";
import { readPool, readStaker, stakingAbi, stakingClient, STAKING_ADDRESS, STAKING_TOKEN, type StakePosition } from "./staking";

export type WalletSource = "mopao" | "browser";
const SOURCE_KEY = "mopao.staking.wallet";

export type BrowserWallet = { connector: Connector; name: string; icon?: string };
type Provider = { request?: unknown; isOkxWallet?: boolean; isOKExWallet?: boolean; isRabby?: boolean; isBitKeep?: boolean; isTrust?: boolean; isMetaMask?: boolean };

/** Most wallets copy the MetaMask flag, so the more specific flags are checked first. */
const nameOf = (p: Provider) =>
  p.isOkxWallet || p.isOKExWallet ? "OKX Wallet" : p.isRabby ? "Rabby" : p.isBitKeep ? "Bitget Wallet" : p.isTrust ? "Trust Wallet" : p.isMetaMask ? "MetaMask" : "Browser Wallet";

/** For wallets that do not send their own logo, such as the one built into a phone app's browser. */
const LOGO_SITES: [RegExp, string][] = [[/okx/i, "okx.com"], [/metamask/i, "metamask.io"], [/rabby/i, "rabby.io"], [/bitget/i, "web3.bitget.com"], [/trust/i, "trustwallet.com"], [/coinbase/i, "wallet.coinbase.com"], [/phantom/i, "phantom.com"], [/binance/i, "binance.com"]];
const logoFor = (name: string) => {
  const site = LOGO_SITES.find(([pattern]) => pattern.test(name))?.[1];
  return site && `https://www.google.com/s2/favicons?domain=${site}&sz=64`;
};

/** Every wallet this browser offers: extensions, or the one built into a wallet app's browser. */
function useBrowserWallets(connectors: readonly Connector[]) {
  const [wallets, setWallets] = useState<BrowserWallet[]>([]);
  useEffect(() => {
    let alive = true;
    void Promise.all(
      connectors.map(async (connector): Promise<BrowserWallet | null> => {
        try {
          const provider = (await connector.getProvider()) as Provider | undefined;
          if (typeof provider?.request !== "function") return null;
          const name = connector.id === "injected" ? nameOf(provider) : connector.name;
          return { connector, name, icon: connector.icon || logoFor(name) };
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      const usable = found.filter((w): w is BrowserWallet => w !== null);
      // Wallets that announce themselves also answer as the generic one, so list that only when it is all there is.
      const announced = usable.filter((w) => w.connector.id !== "injected");
      if (alive) setWallets(announced.length ? announced : usable);
    });
    return () => { alive = false; };
  }, [connectors]);
  return wallets;
}

export function useStaker() {
  const mopao = useMopaoWallet();
  const external = useAccount();
  const { connectors, connectAsync } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const { sendTransactionAsync } = useSendTransaction();
  const { switchChainAsync } = useSwitchChain();
  const queries = useQueryClient();
  const wallets = useBrowserWallets(connectors);
  const [source, setSource] = useState<WalletSource>(() => { try { return localStorage.getItem(SOURCE_KEY) === "browser" ? "browser" : "mopao"; } catch { return "mopao"; } });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const address = (source === "browser" ? external.address : mopao.authenticated ? mopao.evmAddress : undefined) as Address | undefined;

  const pool = useQuery({ queryKey: ["staking-pool"], queryFn: readPool, refetchInterval: 15_000 });
  const account = useQuery({ queryKey: ["staking-account", address], queryFn: () => readStaker(address!), enabled: Boolean(address), refetchInterval: 15_000 });

  const choose = (next: WalletSource) => {
    setSource(next);
    setError("");
    setDone("");
    try { localStorage.setItem(SOURCE_KEY, next); } catch { /* the choice just is not remembered */ }
  };

  const connect = async (next: WalletSource, connector?: Connector) => {
    choose(next);
    try {
      if (next === "mopao") { if (!mopao.authenticated) await mopao.login(); return; }
      if (!connector) return;
      if (external.address) await disconnectAsync();
      await connectAsync({ connector });
    } catch (cause) { setError(reason(cause)); }
  };

  const send = async (to: Address, data: Hex) => {
    let hash: Hex;
    if (source === "browser") {
      await switchChainAsync({ chainId: robinhoodChain.id });
      hash = await sendTransactionAsync({ to, data, chainId: robinhoodChain.id });
    } else {
      hash = await mopao.sendEvm({ to, data, chainId: robinhoodChain.id }, true);
    }
    const receipt = await stakingClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== "success") throw new Error("The transaction failed onchain.");
  };

  const run = async (label: string, success: string, job: () => Promise<void>) => {
    if (busy) return false;
    setBusy(label);
    setError("");
    setDone("");
    try {
      if (account.data && account.data.gas === 0n) throw new Error("You need a little ETH on Robinhood Chain for gas.");
      await job();
      setDone(success);
      return true;
    } catch (cause) {
      setError(reason(cause));
      return false;
    } finally {
      setBusy("");
      await Promise.all([queries.invalidateQueries({ queryKey: ["staking-pool"] }), queries.invalidateQueries({ queryKey: ["staking-account"] })]);
    }
  };

  const stake = (amount: bigint, lockDays: number) => run("stake", "Staked.", async () => {
    const allowance = await stakingClient.readContract({ address: STAKING_TOKEN, abi: erc20Abi, functionName: "allowance", args: [address!, STAKING_ADDRESS] });
    if (allowance < amount) await send(STAKING_TOKEN, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [STAKING_ADDRESS, amount] }));
    await send(STAKING_ADDRESS, encodeFunctionData({ abi: stakingAbi, functionName: "stake", args: [amount, lockDays] }));
  });
  const claim = (position: StakePosition) => run(`claim-${position.id}`, "Rewards claimed.", () => send(STAKING_ADDRESS, encodeFunctionData({ abi: stakingAbi, functionName: "claim", args: [position.id] })));
  const unstake = (position: StakePosition) => run(`unstake-${position.id}`, "Unstaked.", () => send(STAKING_ADDRESS, encodeFunctionData({ abi: stakingAbi, functionName: "unstake", args: [position.id, position.amount] })));

  const clear = () => { setError(""); setDone(""); };

  return { source, address, connect, wallets, pool: pool.data, account: account.data, loading: account.isLoading, busy, error, done, clear, stake, claim, unstake };
}

export type Staker = ReturnType<typeof useStaker>;

function reason(cause: unknown): string {
  const error = cause as { shortMessage?: string; message?: string; name?: string };
  const text = error.shortMessage || error.message || "Something went wrong. Try again.";
  if (/reject|denied|cancel/i.test(`${error.name} ${text}`)) return "You cancelled in your wallet.";
  return text.slice(0, 180);
}
