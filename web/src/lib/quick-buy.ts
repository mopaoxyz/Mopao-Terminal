import { formatUnits, parseUnits } from 'viem';
import type { QueryClient } from '@tanstack/react-query';
import { paymentAssets } from '../components/PayFrom';
import { portfolioPublicClient } from './portfolio-chain';
import { refreshTradingPortfolio } from './portfolio-data';
import { explainSendFailure, friendlySolanaError } from './solana-preflight';
import { playTradeSound, render as renderToast } from './trade-feedback';
import type { MopaoWalletState } from './mopao-wallet';
import { CHAIN_META, TRADE_CHAINS } from './chains';

/** Quick Buy is sized in USD so one setting means the same on every network. */
export const QUICK_BUY_KEY = 'mopao.quick-buy-usd';
export const QUICK_BUY_DEFAULT = 5;
export function readQuickBuyUsd() { try { const v = Number(localStorage.getItem(QUICK_BUY_KEY)); return v > 0 ? v : QUICK_BUY_DEFAULT; } catch { return QUICK_BUY_DEFAULT; } }
export function writeQuickBuyUsd(v: number) { try { localStorage.setItem(QUICK_BUY_KEY, String(v)); } catch { /* storage unavailable */ } }

/** Native coin kept aside for fees (and the Solana token-account rent). */
export const NATIVE_RESERVE: Record<string, number> = Object.fromEntries(TRADE_CHAINS.map(c => [c, CHAIN_META[c].reserve]));

function presetP1(chain: string) {
  try {
    const saved = JSON.parse(localStorage.getItem('mopao-trade-profiles-' + chain) || 'null');
    if (Array.isArray(saved) && saved[0]) return saved[0] as { buySlippage: string; priority: string; impact: string };
  } catch { /* fall back to defaults */ }
  return { buySlippage: '1', priority: '0.000005', impact: '10' };
}

type Quote = { id: string; execution?: 'wallet' | 'jupiter'; expiresAt: number; provider: string; transaction: string | { to: `0x${string}`; data: `0x${string}`; value: string }; rate?: { amountOut: number | string }; routerResult?: { toTokenAmount: string; toToken?: { decimal: string } }; feeTransfer?: { to: `0x${string}`; value: string } | null };

export type QuickBuyInput = { chain: string; token: string; symbol: string; logo?: string; usd: number; nativePrice: number; wallet: MopaoWalletState; client: QueryClient };

/** Resolves true once the order was sent (or submitted and still pending), false when it failed or was cancelled. */
export async function quickBuy({ chain, token, symbol, logo, usd, nativePrice, wallet, client }: QuickBuyInput): Promise<boolean> {
  const owner = chain === '501' ? wallet.solAddress : wallet.evmAddress;
  if (!owner) throw new Error('Sign in to trade');
  const native = paymentAssets(chain).find(a => a.native);
  if (!native) throw new Error('Unsupported network');
  const decimals = chain === '501' ? 9 : 18;
  const amountNative = usd / nativePrice;
  const raw = parseUnits(amountNative.toFixed(chain === '501' ? 9 : 12), decimals);
  const paid = `$${usd} (${amountNative.toLocaleString('en-US', { maximumSignificantDigits: 3 })} ${native.symbol})`;
  const toast = (state: 'pending' | 'success' | 'error', error = '', hash?: string, received?: string) =>
    renderToast(state, { side: 'buy', symbol, logo, chain, hash, paid, received, tokenUrl: `/trade/spot/${chain}/${token}` }, error);

  toast('pending');
  try {
    const p = presetP1(chain);
    const request = async (url: string, amount: string) => {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain, from: native.address, to: token, amount, wallet: owner, slippage: p.buySlippage, priorityFee: p.priority, maxPriceImpact: p.impact }) });
      const body = await r.json() as Quote & { error?: string };
      if (!r.ok) throw new Error(body.error || 'Quote unavailable');
      return body;
    };
    // Spot router first; bonding-curve / launchpad tokens only route through the Trenches router.
    // (The Trenches router takes Solana amounts in SOL units, EVM amounts in wei.)
    let quote: Quote;
    try { quote = await request('/api/markets/trade-quote', raw.toString()); }
    catch (spotError) {
      try { quote = await request('/api/trenches/trade-quote', chain === '501' ? amountNative.toFixed(9) : raw.toString()); }
      catch (trenchError) { throw trenchError instanceof Error ? trenchError : spotError; }
    }
    if (Date.now() >= quote.expiresAt) throw new Error('Quote expired. Try again.');
    const out = quote.rate?.amountOut ?? (quote.routerResult?.toTokenAmount ? formatUnits(BigInt(quote.routerResult.toTokenAmount), Number(quote.routerResult.toToken?.decimal ?? 0)) : null);
    const received = out != null ? `${Number(out).toLocaleString('en-US', { maximumSignificantDigits: 4 })} ${symbol}` : undefined;
    let hash: string;
    if (chain === '501') {
      const bytes = Uint8Array.from(atob(quote.transaction as string), c => c.charCodeAt(0));
      const signed = await wallet.signSol(bytes, true);
      if (quote.execution === 'jupiter') {
        const signedTransaction = btoa(Array.from(signed, b => String.fromCharCode(b)).join(''));
        const res = await fetch('/api/markets/trade-execute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: quote.id, signedTransaction }) });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Swap execution unavailable');
        hash = body.signature;
      } else {
        const { Connection, VersionedTransaction } = await import('@solana/web3.js');
        const { SOLANA_RPC_HTTP } = await import('./solana-rpc');
        const rpc = new Connection(SOLANA_RPC_HTTP, 'confirmed');
        hash = await rpc.sendRawTransaction(signed, { skipPreflight: false, maxRetries: 2n as any })
          .catch(async (e: unknown) => { throw new Error(await explainSendFailure(rpc, VersionedTransaction.deserialize(bytes), e)); });
      }
      toast('pending', '', hash);
      const { Connection } = await import('@solana/web3.js');
      const { SOLANA_RPC_HTTP } = await import('./solana-rpc');
      const rpc = new Connection(SOLANA_RPC_HTTP, 'confirmed');
      for (let i = 0; i < 40; i++) {
        const s = await rpc.getSignatureStatuses([hash]).then(v => v.value[0]).catch(() => null);
        if (s?.err) throw new Error('Transaction reverted.');
        if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') break;
        await new Promise(res => setTimeout(res, 500));
      }
    } else {
      const tx = quote.transaction as Exclude<Quote['transaction'], string>;
      hash = await wallet.sendEvm({ to: tx.to, data: tx.data, value: BigInt(tx.value || '0'), chainId: Number(chain) }, true);
      toast('pending', '', hash);
      const receipt = await portfolioPublicClient(chain)!.waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: 120_000 }).catch(() => null);
      // Not seen within 2 min: it may still land, so say "submitted" instead of a false failure.
      if (!receipt) { renderToast('submitted', { side: 'buy', symbol, logo, chain, hash, paid, tokenUrl: `/trade/spot/${chain}/${token}` }, ''); return true; }
      if (receipt.status !== 'success') throw new Error('Transaction reverted.');
      // Venues that can't take the Mopao fee inside the trade: fee transfer after the buy confirmed.
      const fee = quote.feeTransfer;
      if (fee) void wallet.sendEvm({ to: fee.to, value: BigInt(fee.value), data: '0x', chainId: Number(chain) }, true).catch(() => {});
    }
    toast('success', '', hash, received);
    playTradeSound('buy');
    refreshTradingPortfolio(client, chain, owner);
    return true;
  } catch (e) {
    const message = e instanceof Error ? friendlySolanaError(e) : 'Buy failed';
    toast('error', /reject|denied|cancel/i.test(message) ? 'Cancelled.' : message);
    playTradeSound('error');
    return false;
  }
}
