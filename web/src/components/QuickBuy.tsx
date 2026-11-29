import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Zap } from 'lucide-react';
import { formatUnits } from 'viem';
import { useMopaoWallet } from '../lib/mopao-wallet';
import { useNativePortfolioBalance } from '../lib/portfolio-chain';
import { usePortfolioBalanceSnapshot } from '../lib/portfolio-data';
import { NATIVE_RESERVE, quickBuy, readQuickBuyUsd, writeQuickBuyUsd } from '../lib/quick-buy';
import { nativeSymbol, nativeDecimals } from '../lib/chains';
import './quick-buy.css';

/** Shared Quick Buy state for a list: USD size, native prices and balances for every trade network. */
export function useQuickBuy() {
  const wallet = useMopaoWallet();
  const client = useQueryClient();
  const [usd, setUsdState] = useState(readQuickBuyUsd);
  const setUsd = (v: number) => { setUsdState(v); writeQuickBuyUsd(v); };
  // Fixed hook order: one snapshot + native balance per trade network.
  const snaps: Record<string, ReturnType<typeof usePortfolioBalanceSnapshot>> = {
    '501': usePortfolioBalanceSnapshot('501', wallet.solAddress), '56': usePortfolioBalanceSnapshot('56', wallet.evmAddress),
    '8453': usePortfolioBalanceSnapshot('8453', wallet.evmAddress), '1': usePortfolioBalanceSnapshot('1', wallet.evmAddress), '4663': usePortfolioBalanceSnapshot('4663', wallet.evmAddress), '99901': usePortfolioBalanceSnapshot('99901', wallet.evmAddress),
  };
  const balances: Record<string, ReturnType<typeof useNativePortfolioBalance>> = {
    '501': useNativePortfolioBalance('501', wallet.solAddress), '56': useNativePortfolioBalance('56', wallet.evmAddress),
    '8453': useNativePortfolioBalance('8453', wallet.evmAddress), '1': useNativePortfolioBalance('1', wallet.evmAddress), '4663': useNativePortfolioBalance('4663', wallet.evmAddress), '99901': useNativePortfolioBalance('99901', wallet.evmAddress),
  };
  const price = (chain: string) => { const p = snaps[chain]?.data?.assets?.find(a => a.native)?.price; return p && p > 0 ? p : null; };
  const balance = (chain: string) => { const raw = balances[chain]?.data; return raw == null ? null : Number(formatUnits(BigInt(raw), nativeDecimals(chain))); };
  return { wallet, client, usd, setUsd, price, balance };
}
export type QuickBuyCtx = ReturnType<typeof useQuickBuy>;

const PRESETS = [1, 5, 10, 25];
export function QuickBuySize({ ctx }: { ctx: QuickBuyCtx }) {
  const [draft, setDraft] = useState(String(ctx.usd));
  const commit = (v: string) => { const n = Number(v); if (n > 0 && n <= 10_000) ctx.setUsd(Math.round(n * 100) / 100); else setDraft(String(ctx.usd)); };
  return <div className="qb-size" title="Quick Buy size in USD — converted to the network's native coin at the live price">
    <Zap size={12} aria-hidden="true" /><span>Quick buy</span>
    <label className="qb-input">$<input inputMode="decimal" aria-label="Quick buy amount in USD" value={draft} onChange={e => { if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setDraft(e.target.value); }} onBlur={e => commit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} /></label>
    <div className="qb-presets">{PRESETS.map(v => <button key={v} type="button" aria-pressed={ctx.usd === v} onClick={() => { ctx.setUsd(v); setDraft(String(v)); }}>${v}</button>)}</div>
  </div>;
}

export function QuickBuyButton({ ctx, chain, token, symbol, logo }: { ctx: QuickBuyCtx; chain: string; token: string; symbol: string; logo?: string }) {
  const [busy, setBusy] = useState(false);
  const signedIn = Boolean(chain === '501' ? ctx.wallet.solAddress : ctx.wallet.evmAddress);
  const price = ctx.price(chain), balance = ctx.balance(chain);
  const needed = price ? ctx.usd / price + (NATIVE_RESERVE[chain] ?? 0) : null;
  const short = signedIn && needed !== null && balance !== null && balance < needed;
  const native = nativeSymbol(chain);
  const title = !signedIn ? 'Sign in to Quick Buy' : !price ? 'Price loading…' : short ? `Insufficient ${native} for $${ctx.usd} plus fees` : `Buy $${ctx.usd} of ${symbol} instantly (≈${(ctx.usd / price).toLocaleString('en-US', { maximumSignificantDigits: 3 })} ${native})`;
  return <button type="button" className={'qb-btn' + (short ? ' is-short' : '')} title={title} aria-label={title}
    disabled={busy || (signedIn && (!price || short))}
    onClick={async e => { e.stopPropagation(); if (!signedIn) { void ctx.wallet.login(); return; } if (!price) return; setBusy(true); try { await quickBuy({ chain, token, symbol, logo, usd: ctx.usd, nativePrice: price, wallet: ctx.wallet, client: ctx.client }); } finally { setBusy(false); } }}>
    <Zap size={12} aria-hidden="true" /><span className="qb-label">{busy ? '…' : `$${ctx.usd}`}</span>
  </button>;
}
