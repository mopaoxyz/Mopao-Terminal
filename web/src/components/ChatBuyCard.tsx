import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Zap } from "lucide-react";
import { formatUnits } from "viem";
import { useMopaoWallet } from "../lib/mopao-wallet";
import { useNativePortfolioBalance } from "../lib/portfolio-chain";
import { usePortfolioBalanceSnapshot } from "../lib/portfolio-data";
import { NATIVE_RESERVE, quickBuy } from "../lib/quick-buy";
import { Link } from "react-router-dom";
import { chainMeta, isTradeChain, nativeDecimals, nativeSymbol } from "../lib/chains";
import { AGENT_RULES, MAX_ACTIVE_RULES, newRule, readState, writeState } from "../lib/auto-rules";

export interface BuyAction { chain: string; token: string; usd: number; symbol: string; side?: "sell"; percent?: number; trigger?: { kind: "below" | "above"; price: number } }

/** The one-tap confirmation for an order Mopao AI prepared. It shows what will happen, and nothing is sent until Buy is pressed. */
const VALID_TOKEN = /^0x[a-fA-F0-9]{40}$|^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function ChatBuyCard({ action }: { action: BuyAction }) {
  // Saved conversations come from local storage, so the card re-checks everything it is about to act on.
  if (!isTradeChain(action.chain) || !VALID_TOKEN.test(action.token) || !(action.side === "sell" ? Number(action.percent) > 0 && Number(action.percent) <= 100 : action.usd > 0 && action.usd <= 100000)) return null;
  if (action.trigger && !AGENT_RULES) return null;
  return action.trigger ? <RuleCard action={action} trigger={action.trigger} /> : <BuyCard action={action} />;
}

/** A price rule: creating it sends nothing. The engine buys later, only while Auto buy is on and Mopao is open. */
function RuleCard({ action, trigger }: { action: BuyAction; trigger: { kind: "below" | "above"; price: number } }) {
  const { chain, token, usd, symbol } = action;
  const selling = action.side === "sell";
  const [created, setCreated] = useState(false);
  const [problem, setProblem] = useState("");
  const state = readState();
  const when = `${trigger.kind === "below" ? "≤" : "≥"} $${trigger.price}`;

  function create() {
    const current = readState();
    if (current.rules.filter((rule) => rule.status === "active" || rule.status === "executing").length >= MAX_ACTIVE_RULES) { setProblem(`You already have ${MAX_ACTIVE_RULES} active rules. Stop one first.`); return; }
    writeState({ ...current, rules: [newRule({ chain, token, symbol, side: selling ? "sell" : "buy", usd, percent: action.percent, kind: trigger.kind, price: trigger.price }), ...current.rules] });
    setCreated(true);
  }

  return (
    <div className="glass-2 mt-4 rounded-2xl p-4 text-[13px]" data-testid="chat-rule-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[14px] font-semibold text-ink">{selling ? `Sell ${action.percent}% of your ${symbol}` : `Buy $${usd} of ${symbol}`} when price {when}</div>
          <div className="mt-0.5 text-[12px] text-ink-3">{chainMeta(chain).name} · <span className="font-mono">{token.slice(0, 6)}…{token.slice(-4)}</span> · expires in 7 days</div>
          <div className="mt-1 text-[12px] text-ink-2">{selling ? "Nothing is sold now. The fill price can differ from the trigger." : "Nothing is bought now."} Runs only while Mopao is open, inside your limits.</div>
          {!selling && usd > state.settings.maxPerOrderUsd && <div className="mt-1 text-[12px] text-down">${usd} is above your per-order limit of ${state.settings.maxPerOrderUsd}. Raise it on the Auto rules page or this rule will not run.</div>}
          {problem && <div className="mt-1 text-[12px] text-down">{problem}</div>}
        </div>
        <button type="button" onClick={create} disabled={created}
          className="pill inline-flex items-center gap-1.5 bg-gold px-4 py-2 text-[13px] font-semibold text-bg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
          {created ? "Created" : "Create rule"}
        </button>
      </div>
      {created && (
        <div className="mt-2 text-[12px] text-ink-3">
          Rule saved. {state.settings.enabled ? "Auto buy is on." : "Auto buy is still off."} <Link to="/auto" className="underline">Open Auto rules</Link> to {state.settings.enabled ? "manage it" : "turn it on"}.
        </div>
      )}
    </div>
  );
}

function BuyCard({ action }: { action: BuyAction }) {
  const { chain, token, usd, symbol } = action;
  const wallet = useMopaoWallet();
  const client = useQueryClient();
  const owner = chain === "501" ? wallet.solAddress : wallet.evmAddress;
  const snapshot = usePortfolioBalanceSnapshot(chain, owner);
  const balanceQuery = useNativePortfolioBalance(chain, owner);
  const [sent, setSent] = useState(false);
  const meta = chainMeta(chain);
  const native = nativeSymbol(chain);
  const price = snapshot.data?.assets?.find((asset) => asset.native)?.price;
  const nativePrice = price && price > 0 ? price : null;
  const balance = balanceQuery.data == null ? null : Number(formatUnits(BigInt(balanceQuery.data), nativeDecimals(chain)));
  const cost = nativePrice ? usd / nativePrice : null;
  const short = Boolean(owner) && cost !== null && balance !== null && balance < cost + (NATIVE_RESERVE[chain] ?? 0);
  const amount = (value: number) => value.toLocaleString("en-US", { maximumSignificantDigits: 4 });

  async function buy() {
    if (!owner) { void wallet.login(); return; }
    if (!nativePrice || sent) return;
    setSent(true);
    const logo = chain === "4663" && token.toLowerCase() === "0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096" ? "/mopao-token-logo.png" : undefined;
    await quickBuy({ chain, token, symbol, logo, usd, nativePrice, wallet, client });
  }

  return (
    <div className="glass-2 mt-4 rounded-2xl p-4 text-[13px]" data-testid="chat-buy-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[14px] font-semibold text-ink">Buy ${usd} of {symbol}</div>
          <div className="mt-0.5 text-[12px] text-ink-3">{meta.name} · <span className="font-mono">{token.slice(0, 6)}…{token.slice(-4)}</span></div>
          <div className="mt-1 text-[12px] text-ink-2">
            {cost !== null ? <>Pays about {amount(cost)} {native} at the live price, plus network fees.</> : owner ? <>Reading the {native} price…</> : <>Sign in to buy with your Mopao wallet.</>}
            {balance !== null && owner && <> Balance: {amount(balance)} {native}.</>}
          </div>
          {short && <div className="mt-1 text-[12px] text-down">Not enough {native} for ${usd} plus fees.</div>}
        </div>
        <button type="button" onClick={buy} disabled={sent || (Boolean(owner) && (!nativePrice || short))}
          className="pill inline-flex items-center gap-1.5 bg-gold px-4 py-2 text-[13px] font-semibold text-bg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
          <Zap size={13} aria-hidden="true" />{!owner ? "Sign in" : sent ? "Sent" : `Buy $${usd}`}
        </button>
      </div>
      {sent && <div className="mt-2 text-[12px] text-ink-3">Order sent. The result appears as a notification and in Portfolio. To buy again, ask again.</div>}
    </div>
  );
}
