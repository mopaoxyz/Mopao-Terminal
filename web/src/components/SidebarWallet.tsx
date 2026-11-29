import { useState } from "react";
import { NavLink } from "react-router-dom";
import { ArrowDownToLine, Wallet } from "lucide-react";
import { useMopaoWallet } from "../lib/mopao-wallet";
import { formatUsd, knownTotal, usePortfolioBalanceSnapshot } from "../lib/portfolio-data";
import { WalletDeposit } from "./WalletDeposit";

/** Small wallet card at the bottom of the sidebar: real balance across the trade chains + Deposit.
    Uses the balances-only ("lite") snapshot that Quick Buy already polls, so it adds no PnL quota usage. */
export function SidebarWallet() {
  const wallet = useMopaoWallet();
  const [depositOpen, setDepositOpen] = useState(false);
  const sol = usePortfolioBalanceSnapshot("501", wallet.solAddress);
  const bsc = usePortfolioBalanceSnapshot("56", wallet.evmAddress);
  const base = usePortfolioBalanceSnapshot("8453", wallet.evmAddress);
  const eth = usePortfolioBalanceSnapshot("1", wallet.evmAddress);
  const hood = usePortfolioBalanceSnapshot("4663", wallet.evmAddress);
  const ely = usePortfolioBalanceSnapshot("99901", wallet.evmAddress);

  if (!wallet.configured) return null;
  if (!wallet.authenticated) {
    return (
      <div className="mopao-side-wallet">
        <span className="msw-label"><Wallet aria-hidden="true" />Wallet</span>
        <p className="msw-hint">Sign in to trade with your Mopao wallet.</p>
        <button type="button" className="msw-primary" onClick={() => void wallet.login()}>Sign in</button>
      </div>
    );
  }

  const snaps = [sol, bsc, base, eth, hood, ely];
  const values = snaps.map(q => knownTotal(q.data)).filter((v): v is number => typeof v === "number");
  const loading = values.length === 0 && snaps.some(q => q.isLoading);
  const total = values.length ? values.reduce((a, b) => a + b, 0) : null;
  const partial = values.length > 0 && snaps.some(q => q.isLoading);

  return (
    <div className="mopao-side-wallet">
      <NavLink to="/portfolio" className="msw-head">
        <span className="msw-label"><Wallet aria-hidden="true" />Wallet</span>
        <b className="msw-total">{loading ? <i className="msw-skeleton" /> : total == null ? "Unavailable" : formatUsd(total)}</b>
        {partial && <small className="msw-note">Some networks still loading</small>}
      </NavLink>
      <button type="button" className="msw-primary" onClick={() => setDepositOpen(true)}><ArrowDownToLine aria-hidden="true" />Deposit</button>
      {depositOpen && <WalletDeposit evmAddress={wallet.evmAddress} solAddress={wallet.solAddress} onClose={() => setDepositOpen(false)} />}
    </div>
  );
}
