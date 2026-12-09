import { formatUnits, type Address } from 'viem';
import type { QueryClient } from '@tanstack/react-query';
import { paymentAssets } from '../components/PayFrom';
import { portfolioPublicClient } from './portfolio-chain';
import { refreshTradingPortfolio } from './portfolio-data';
import { explainSendFailure, friendlySolanaError } from './solana-preflight';
import { playTradeSound, render as renderToast } from './trade-feedback';
import type { MopaoWalletState } from './mopao-wallet';

/** Sells a share of the position in one token for the network's native coin. Mirrors Quick Buy; the wallet signs quietly in this browser. */

type Quote = {
  id: string; execution?: 'wallet' | 'jupiter'; expiresAt: number; provider: string;
  transaction: string | { to: `0x${string}`; data: `0x${string}`; value: string; from?: string };
  rate?: { amountOut: number | string }; routerResult?: { toTokenAmount: string; toToken?: { decimal: string } };
  approval?: { to: Address; data: `0x${string}` }; approvals?: { to: Address; data: `0x${string}` }[];
  feeTransfer?: { to: `0x${string}`; value: string } | null;
};

export type QuickSellInput = { chain: string; token: string; symbol: string; percent: number; wallet: MopaoWalletState; client: QueryClient };

const ERC20 = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
] as const;

function presetSlippage(chain: string) {
  try {
    const saved = JSON.parse(localStorage.getItem('mopao-trade-profiles-' + chain) || 'null');
    if (Array.isArray(saved) && saved[0]) return saved[0] as { buySlippage: string; priority: string; impact: string };
  } catch { /* fall back to defaults */ }
  return { buySlippage: '1', priority: '0.000005', impact: '10' };
}

/** How much of this token the wallet holds, in raw units, and the token's decimals. */
export async function readTokenBalance(chain: string, token: string, owner: string): Promise<{ raw: bigint; decimals: number }> {
  if (chain === '501') {
    const { Connection, PublicKey } = await import('@solana/web3.js');
    const { SOLANA_RPC_HTTP } = await import('./solana-rpc');
    const rpc = new Connection(SOLANA_RPC_HTTP, 'confirmed');
    const accounts = await rpc.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(token) });
    let raw = 0n, decimals = 0;
    for (const account of accounts.value) { const value = account.account.data.parsed.info.tokenAmount; raw += BigInt(value.amount); decimals = value.decimals; }
    return { raw, decimals };
  }
  const client = portfolioPublicClient(chain);
  if (!client) throw new Error('Unsupported network');
  const [raw, decimals] = await Promise.all([
    client.readContract({ address: token as Address, abi: ERC20, functionName: 'balanceOf', args: [owner as Address] }),
    client.readContract({ address: token as Address, abi: ERC20, functionName: 'decimals' }),
  ]);
  return { raw: raw as bigint, decimals: Number(decimals) };
}

/** Resolves true once the sale was sent (or submitted and still pending), false when it failed, was cancelled or there was nothing to sell. */
export async function quickSell({ chain, token, symbol, percent, wallet, client }: QuickSellInput): Promise<boolean> {
  const owner = chain === '501' ? wallet.solAddress : wallet.evmAddress;
  if (!owner) throw new Error('Sign in to trade');
  const native = paymentAssets(chain).find(a => a.native);
  if (!native) throw new Error('Unsupported network');
  if (!(percent > 0 && percent <= 100)) throw new Error('Invalid share');
  const paid = `${percent}% of your ${symbol}`;
  const toast = (state: 'pending' | 'success' | 'error', error = '', hash?: string, received?: string) =>
    renderToast(state, { side: 'sell', symbol, chain, hash, paid, received, tokenUrl: `/trade/spot/${chain}/${token}` }, error);

  toast('pending');
  try {
    const held = await readTokenBalance(chain, token, owner);
    const amount = percent >= 100 ? held.raw : held.raw * BigInt(Math.round(percent * 100)) / 10000n;
    if (held.raw <= 0n || amount <= 0n) throw new Error('Nothing to sell: this wallet holds none.');
    const p = presetSlippage(chain);
    const request = async (url: string, inputAmount: string) => {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain, from: token, to: native.address, amount: inputAmount, wallet: owner, slippage: p.buySlippage, priorityFee: p.priority, maxPriceImpact: p.impact }) });
      const body = await r.json() as Quote & { error?: string };
      if (!r.ok) throw new Error(body.error || 'Quote unavailable');
      return body;
    };
    const getQuote = async (): Promise<Quote> => {
      try { return await request('/api/markets/trade-quote', amount.toString()); }
      catch (spotError) {
        try { return await request('/api/trenches/trade-quote', chain === '501' ? formatUnits(amount, held.decimals) : amount.toString()); }
        catch (trenchError) { throw trenchError instanceof Error ? trenchError : spotError; }
      }
    };
    let quote = await getQuote();

    // EVM tokens must be approved for the router first. The route is quoted again once the allowance is on chain.
    if (chain !== '501') {
      const approvals = quote.approvals?.length ? quote.approvals : quote.approval ? [quote.approval] : [];
      if (approvals.length) {
        for (const step of approvals) {
          const approvalHash = await wallet.sendEvm({ to: step.to, data: step.data, chainId: Number(chain) }, true);
          const approved = await portfolioPublicClient(chain)!.waitForTransactionReceipt({ hash: approvalHash, timeout: 120_000 });
          if (approved.status !== 'success') throw new Error('Token approval reverted.');
        }
        quote = await getQuote();
        if ((quote.approvals?.length ?? 0) > 0 || quote.approval) throw new Error('Allowance is not ready. Try again.');
      }
    }
    if (Date.now() >= quote.expiresAt) throw new Error('Quote expired. Try again.');
    const out = quote.rate?.amountOut ?? (quote.routerResult?.toTokenAmount ? formatUnits(BigInt(quote.routerResult.toTokenAmount), Number(quote.routerResult.toToken?.decimal ?? 0)) : null);
    const received = out != null ? `${Number(out).toLocaleString('en-US', { maximumSignificantDigits: 4 })} ${native.symbol}` : undefined;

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
      if (tx.from && tx.from.toLowerCase() !== owner.toLowerCase()) throw new Error('Wallet changed. Try again.');
      hash = await wallet.sendEvm({ to: tx.to, data: tx.data, value: BigInt(tx.value || '0'), chainId: Number(chain) }, true);
      toast('pending', '', hash);
      const receipt = await portfolioPublicClient(chain)!.waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: 120_000 }).catch(() => null);
      if (!receipt) { renderToast('submitted', { side: 'sell', symbol, chain, hash, paid, tokenUrl: `/trade/spot/${chain}/${token}` }, ''); return true; }
      if (receipt.status !== 'success') throw new Error('Transaction reverted.');
      const fee = quote.feeTransfer;
      if (fee) void wallet.sendEvm({ to: fee.to, value: BigInt(fee.value), data: '0x', chainId: Number(chain) }, true).catch(() => {});
    }
    toast('success', '', hash, received);
    playTradeSound('sell');
    refreshTradingPortfolio(client, chain, owner);
    return true;
  } catch (e) {
    const message = e instanceof Error ? friendlySolanaError(e) : 'Sell failed';
    toast('error', /reject|denied|cancel/i.test(message) ? 'Cancelled.' : message);
    playTradeSound('error');
    return false;
  }
}
