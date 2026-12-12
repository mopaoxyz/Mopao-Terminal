import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ArrowDownUp, ArrowLeftRight, ExternalLink, History, Repeat2, Wallet } from 'lucide-react';
import './spot-bridge.css';
import { useMopaoWallet } from '../lib/mopao-wallet';
import { robinhoodChain } from '../lib/wallet';
import { portfolioPublicClient, useNativePortfolioBalance } from '../lib/portfolio-chain';
import { usePortfolioSnapshot } from '../lib/portfolio-data';
import { playTradeSound } from '../lib/trade-feedback';
import { assertSolanaSimulates, friendlySolanaError } from '../lib/solana-preflight';
import { formatUnits, parseUnits, type Address, type Hex } from 'viem';
import { estimateL1Fee } from 'viem/op-stack';
import { FEATURED, MOPAO, NETWORKS, USDG, isNative, nativeToken, network, tokenKey, useTokenBalance, type BridgeToken } from '../lib/bridge-tokens';
import { TokenLogo, TokenPicker, searchTokens } from './BridgeTokenPicker';
import type { PortfolioAsset } from '../lib/portfolio-data';

/** What was swapped, as kept in history. Older entries only stored a network id, e.g. "4663-usdg". */
const sideToken = (id: string, saved?: BridgeToken) => saved ?? (id === '4663-usdg' ? USDG : nativeToken(id));

type BridgeStatus = { active: boolean; relayConfigured: boolean; feeBps: number; feePercent: number; evmFeeRecipientConfigured: boolean; quoteReady: boolean };
type Money = { amount: string | null; formatted: string | null; usd: string | null; symbol: string | null } | null;
type EvmTx = { vm: 'evm'; chainId: number; to: string; data: string; value: string };
type SvmTx = { vm: 'svm'; instructions: { programId: string; data: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[] }[]; addressLookupTableAddresses: string[] };
type Quote = { requestId: string; txs: (EvmTx | SvmTx)[]; out: Money; fees: { gas: Money; relayer: Money; app: Money }; timeEstimate: number | null; expiresAt: number; in: Money; minOut: string | null };
type HistoryItem = { id: string; owner: string; from: string; to: string; sell?: BridgeToken; buy?: BridgeToken; amountIn: string; out: string | null; status: string; time: number; inTx?: string; outTx?: string };

/** Stand-in wallets so prices show before sign-in. Nothing is ever signed or sent with them. */
const PREVIEW_EVM = '0x000000000000000000000000000000000000dEaD';
const PREVIEW_SOL = '9WzDXwBbmkg8ZTbNMqUxvqRAyrZzDsGYdLVL9zWYtAWM';

const HISTORY_KEY = 'mopao.bridge-history.v1';
function readHistory(): HistoryItem[] { try { const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function writeHistory(items: HistoryItem[]) { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 25))); } catch { /* storage unavailable */ } }

const trim = (v: string | null | undefined, max = 6) => v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: Number(v) < 1 ? max : 4 });
const usd = (v: number) => v < 0.01 ? '< $0.01' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);

async function prepareSolana(tx: SvmTx, owner: string) {
  const { Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js');
  const { SOLANA_RPC_HTTP } = await import('../lib/solana-rpc');
  const rpc = new Connection(SOLANA_RPC_HTTP, 'confirmed');
  const hex = (h: string) => Uint8Array.from((h.replace(/^0x/, '').match(/.{2}/g) ?? []).map(b => parseInt(b, 16)));
  const instructions = tx.instructions.map(ix => new TransactionInstruction({ programId: new PublicKey(ix.programId), data: hex(ix.data) as any, keys: ix.keys.map(k => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })) }));
  const tables = (await Promise.all(tx.addressLookupTableAddresses.map(a => rpc.getAddressLookupTable(new PublicKey(a)).then(r => r.value)))).filter(Boolean) as NonNullable<Awaited<ReturnType<typeof rpc.getAddressLookupTable>>['value']>[];
  const { blockhash } = await rpc.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({ payerKey: new PublicKey(owner), recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
  return { rpc, message, unsigned: new VersionedTransaction(message) };
}

async function sendSolana(tx: SvmTx, owner: string, sign: (bytes: Uint8Array, quiet?: boolean) => Promise<Uint8Array>) {
  const { rpc, unsigned } = await prepareSolana(tx,owner);
  await assertSolanaSimulates(rpc, unsigned);
  const signed = await sign(unsigned.serialize(), true);
  return await rpc.sendRawTransaction(signed, { skipPreflight: false, maxRetries: 2n as any });
}

async function sourceFeeReserve(quote: Quote, owner: string): Promise<bigint> {
  const fees = await Promise.all(quote.txs.map(async (tx, index) => {
    if (tx.vm === 'svm') {
      const { rpc, message } = await prepareSolana(tx, owner);
      const [{ value }, minimumBalance] = await Promise.all([
        rpc.getFeeForMessage(message),
        index === 0 ? rpc.getMinimumBalanceForRentExemption(0) : Promise.resolve(0),
      ]);
      if (value === null) throw new Error('Could not estimate the SOL network fee. Try Max again.');
      return { fee: BigInt(value), minimumBalance: BigInt(minimumBalance) };
    }

    const client = portfolioPublicClient(String(tx.chainId));
    if (!client) throw new Error('Source network fee estimate unavailable.');
    const transaction = { account: owner as Address, to: tx.to as Address, data: tx.data as Hex, value: BigInt(tx.value) };
    const [gas, price, dataFee] = await Promise.all([
      client.estimateGas(transaction),
      client.estimateFeesPerGas().then(fees => fees.maxFeePerGas).catch(() => client.getGasPrice()),
      tx.chainId === 8453 ? estimateL1Fee(client, { ...transaction, chain: undefined }) : Promise.resolve(0n),
    ]);
    return { fee: gas * price + dataFee, minimumBalance: 0n };
  }));
  const total = fees.reduce((sum, cost) => sum + cost.fee, 0n);
  const minimumBalance = fees.reduce((sum, cost) => sum + cost.minimumBalance, 0n);
  // The wallet sets its own gas limit and fee cap, which can be about 2.4x this estimate. If value + cap exceeds the
  // balance the send fails (Elysium reports it as "execution reverted"), so Max keeps 2.5x aside.
  return (total * 250n + 99n) / 100n + minimumBalance;
}

export function SpotBridgePanel() {
  const [phoneView, setPhoneView] = useState<"transfer" | "history">("transfer");
  const wallet = useMopaoWallet();
  const wantsUsdg = new URLSearchParams(window.location.search).get('to') === 'usdg';
  const [sell, setSell] = useState<BridgeToken>(() => nativeToken(wantsUsdg ? '4663' : '501'));
  const [buy, setBuy] = useState<BridgeToken>(() => wantsUsdg ? USDG : MOPAO);
  const from = sell.chain, to = buy.chain;
  const [amount, setAmount] = useState("");
  const [usingMax, setUsingMax] = useState(false);
  const setManualAmount = (next: string) => { setUsingMax(false); setAmount(next); };
  const [quote, setQuote] = useState<Quote | null>(null);
  // When the shown quote was fetched: a fresh one is executed directly (no extra round trip on click).
  const quotedAt = useRef(0);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>(readHistory);
  const [showAll, setShowAll] = useState(false);
  const sourceAsset = sell.symbol;
  const native = isNative(sell);
  const different = tokenKey(sell) !== tokenKey(buy);
  const address = from === '501' ? wallet.solAddress : wallet.evmAddress;
  const recipient = to === '501' ? wallet.solAddress : wallet.evmAddress;
  const guest = !wallet.solAddress && !wallet.evmAddress;
  const quoteUser = guest ? (from === '501' ? PREVIEW_SOL : PREVIEW_EVM) : address;
  const quoteRecipient = guest ? (to === '501' ? PREVIEW_SOL : PREVIEW_EVM) : recipient;
  const balance = useTokenBalance(sell, address);
  // Selling a token still costs gas in the network's own coin.
  const gasBalance = useNativePortfolioBalance(from, address);
  const snapshot = usePortfolioSnapshot(from, address);
  const price = native ? snapshot.data?.assets?.find(a => a.native)?.price : undefined;
  const decimals = sell.decimals;
  const balanceLabel = balance.data === undefined ? '—' : Number(formatUnits(BigInt(balance.data), decimals)).toLocaleString('en-US', { maximumFractionDigits: 6 });
  const percent = (value: number) => { if (balance.data !== undefined) setManualAmount(formatUnits(BigInt(balance.data) * BigInt(value) / 100n, decimals)); };
  const status = useQuery<BridgeStatus>({ queryKey: ["bridge-status"], queryFn: async () => {
    const response = await fetch("/api/bridge/status");
    if (!response.ok) throw new Error("Bridge status unavailable");
    return response.json() as Promise<BridgeStatus>;
  }, staleTime: 30_000 });
  const ready = Boolean(status.data?.active && status.data.quoteReady);

  let amountRaw: bigint | null = null;
  try { amountRaw = amount && Number(amount) > 0 ? parseUnits(amount, decimals) : null; } catch { amountRaw = null; }
  const insufficient = amountRaw !== null && balance.data !== undefined && amountRaw > BigInt(balance.data);

  async function fetchQuote(signal?: AbortSignal, raw = amountRaw): Promise<Quote> {
    const r = await fetch('/api/bridge/quote', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, fromToken: sell.address, toToken: buy.address, amount: raw!.toString(), user: quoteUser, recipient: quoteRecipient }) });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || 'Quote unavailable');
    return body as Quote;
  }

  async function setMax() {
    if (!address || !recipient || !balance.data || !ready || !different || busy) return;
    // A token pays its gas in the network's coin, so all of it can be sold.
    if (!native) { setError(''); setAmount(formatUnits(BigInt(balance.data), decimals)); setUsingMax(true); return; }
    setBusy('Estimating network fee…');
    setError('');
    try {
      const currentBalance = BigInt(balance.data);
      const probe = currentBalance * 9n / 10n;
      if (probe <= 0n) throw new Error('Balance is too low to bridge.');
      const estimate = quote ?? await fetchQuote(undefined, probe);
      const reserve = await sourceFeeReserve(estimate, address);
      const spend = currentBalance - reserve;
      if (spend <= 0n) throw new Error('Insufficient ' + sourceAsset + ' to cover the network fee.');
      setUsingMax(true);
      // Eight decimals, rounded down, so the amount fits the field.
      const step = decimals > 8 ? 10n ** BigInt(decimals - 8) : 1n;
      setAmount(formatUnits(spend / step * step, decimals));
      setTick(t => t + 1);
    } catch (error) {
      setError(error instanceof Error ? friendlySolanaError(error) : 'Could not estimate the network fee. Try Max again.');
    } finally {
      setBusy('');
    }
  }

  // Live quote, debounced; refreshed every 8s while idle so a click can use it without re-quoting.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setQuote(null); setQuoteError('');
    if (!ready || !quoteUser || !quoteRecipient || amountRaw === null || !different || insufficient || busy) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => { setQuoting(true); fetchQuote(ctrl.signal).then(q => { quotedAt.current = Date.now(); setQuote(q); }).catch(e => { if (!ctrl.signal.aborted) setQuoteError(e instanceof Error ? e.message : 'Quote unavailable'); }).finally(() => { if (!ctrl.signal.aborted) setQuoting(false); }); }, 500);
    const refresh = setTimeout(() => setTick(t => t + 1), 8_000);
    return () => { ctrl.abort(); clearTimeout(timer); clearTimeout(refresh); setQuoting(false); };
  }, [tokenKey(sell), tokenKey(buy), amount, quoteUser, quoteRecipient, ready, insufficient, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // One-time re-check of transfers the earlier status mapping wrongly marked "failed".
  useEffect(() => {
    const suspect = history.filter(h => h.status === 'failed' && Date.now() - h.time < 24 * 60 * 60_000);
    for (const item of suspect) void fetch(`/api/bridge/status/${item.id}`).then(r => r.ok ? r.json() : null).then((s: { status: string; txHashes: string[] } | null) => {
      if (!s) return;
      const next = s.status === 'success' ? 'success' : s.status === 'refunded' || s.status === 'refund' ? 'refund' : s.status === 'failure' ? 'failed' : 'pending';
      if (next !== 'failed') setHistory(prev => { const list = prev.map(h => h.id === item.id ? { ...h, status: next, outTx: s.txHashes?.[0] ?? h.outTx } : h); writeHistory(list); return list; });
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll pending transfers until they settle.
  useEffect(() => {
    const pending = history.filter(h => !['success', 'refund', 'failed'].includes(h.status) && Date.now() - h.time < 60 * 60_000);
    if (!pending.length) return;
    let running = false;
    const check = async () => {
      if (running) return; running = true;
      try { for (const item of pending) {
        try {
          const r = await fetch(`/api/bridge/status/${item.id}`); if (!r.ok) continue;
          const s = await r.json() as { status: string; txHashes: string[]; inTxHashes: string[]; refundFailReason: string | null };
          // Relay statuses: waiting, pending, submitted, delayed, success, refunded, failure. Trust the status itself:
          // destination hashes can be missing (seen on Robinhood) and refundFailReason is not a failure on its own.
          const next = s.status === 'success' ? 'success' : s.status === 'refunded' || s.status === 'refund' ? 'refund' : s.status === 'failure' ? 'failed' : s.status;
          if (next !== item.status) {
            setHistory(prev => { const list = prev.map(h => h.id === item.id ? { ...h, status: next, outTx: s.txHashes[0] ?? h.outTx, inTx: h.inTx ?? s.inTxHashes[0] } : h); writeHistory(list); return list; });
            if (next === 'success') { playTradeSound('buy'); void balance.refetch(); }
            if (next === 'refund' || next === 'failed') playTradeSound('error');
          }
        } catch { /* retry next tick */ }
      } } finally { running = false; }
    };
    // Relay usually fills in a few seconds: check right away, then every second.
    void check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [history]); // eslint-disable-line react-hooks/exhaustive-deps

  async function execute() {
    if (!address || !recipient || amountRaw === null) return;
    const shown = quote, age = Date.now() - quotedAt.current;
    setBusy(shown && age < 12_000 ? 'Sending…' : 'Getting final quote…'); setError('');
    try {
      // The shown quote always matches the inputs (cleared on any change); re-quote only if it is getting old.
      const fresh = shown && age < 12_000 ? shown : await fetchQuote();
      if (!native) {
        const gas = await gasBalance.refetch();
        if (!gas.data || BigInt(gas.data) === 0n) throw new Error(`You need a little ${network(from).coin} on ${network(from).name} for the network fee.`);
      } else if (usingMax || fresh.txs.some(tx => tx.vm === 'evm')) {
        const [latest, reserve] = await Promise.all([balance.refetch(), sourceFeeReserve(fresh, address)]);
        if (!latest.isSuccess || latest.data === undefined) throw new Error('Could not refresh the source balance.');
        const evmValue = fresh.txs.reduce((sum, tx) => tx.vm === 'evm' ? sum + BigInt(tx.value) : sum, 0n);
        const transferValue = evmValue > amountRaw ? evmValue : amountRaw;
        if (transferValue + reserve > BigInt(latest.data)) throw new Error('Keep a little ' + sourceAsset + ' for the network fee. Tap Max.');
      }
      let inTx: string | undefined;
      for (const [index, tx] of fresh.txs.entries()) {
        const approving = index < fresh.txs.length - 1;
        setBusy(approving ? `Approving ${sourceAsset}…` : 'Swapping…');
        inTx = tx.vm === 'evm'
          ? await wallet.sendEvm({ to: tx.to as `0x${string}`, data: tx.data as `0x${string}`, value: BigInt(tx.value), chainId: tx.chainId }, true)
          : await sendSolana(tx, address, wallet.signSol);
        // The next transaction needs this one on chain first.
        if (approving && tx.vm === 'evm') {
          const receipt = await portfolioPublicClient(String(tx.chainId))!.waitForTransactionReceipt({ hash: inTx as Hex, timeout: 90_000 });
          if (receipt.status !== 'success') throw new Error('The approval failed on chain.');
        }
      }
      const item: HistoryItem = { id: fresh.requestId, owner: address, from, to, sell, buy, amountIn: amount, out: fresh.out?.formatted ?? null, status: 'pending', time: Date.now(), inTx };
      setHistory(prev => { const list = [item, ...prev.filter(h => h.id !== item.id)]; writeHistory(list); return list; });
      setManualAmount(''); setQuote(null);
    } catch (e) {
      const message = e instanceof Error ? friendlySolanaError(e) : 'Swap was not submitted';
      setError(/reject|denied|cancel/i.test(message) ? 'Transaction cancelled.'
        : /revert|insufficient funds|exceeds the balance/i.test(message) ? 'The network rejected this swap. Keep more ' + network(from).coin + ' for the fee and try again.'
        : message.split(/ Request Arguments:| Details:/)[0]);
      void balance.refetch();
    } finally { setBusy(''); }
  }

  // Picking the token already on the other side swaps the two.
  const pickSell = (token: BridgeToken) => { if (tokenKey(token) === tokenKey(buy)) setBuy(sell); setSell(token); setManualAmount(''); };
  const pickBuy = (token: BridgeToken) => { if (tokenKey(token) === tokenKey(sell)) { setSell(buy); setManualAmount(''); } setBuy(token); };
  const signedIn = Boolean(wallet.solAddress || wallet.evmAddress);
  const noBalance = balance.data === undefined || BigInt(balance.data) === 0n;
  const networkFeeUsd = quote ? Number(quote.fees.gas?.usd ?? 0) + Number(quote.fees.relayer?.usd ?? 0) : null;
  const dollar = Number(amount) <= 0 ? '' : price != null && Number(price) > 0 ? '≈ ' + usd(Number(amount) * Number(price)).replace('< ', '') : quote?.in?.usd ? '≈ ' + usd(Number(quote.in.usd)) : '';
  // How much value is lost between what goes in and what comes out, fees included.
  const inUsd = Number(quote?.in?.usd ?? 0), outUsd = Number(quote?.out?.usd ?? 0);
  const impact = inUsd > 0 && outUsd > 0 ? Math.max(0, (1 - outUsd / inUsd) * 100) : null;
  const minReceived = quote?.minOut ? Number(formatUnits(BigInt(quote.minOut), buy.decimals)) : null;
  const action = from === to ? 'Swap' : sell.symbol === buy.symbol ? 'Bridge' : 'Swap';
  const cta = !signedIn ? 'Sign in to swap' : busy ? busy : status.isLoading ? 'Checking availability…' : !ready ? 'Swap temporarily unavailable' : !different ? 'Choose two different tokens' : amountRaw === null ? 'Enter an amount' : insufficient ? `Insufficient ${sourceAsset}` : quoting && !quote ? 'Getting quote…' : quoteError ? 'Quote unavailable' : quote ? `${action} ${sell.symbol} to ${buy.symbol}` : 'Getting quote…';
  const canBridge = signedIn && !busy && Boolean(quote) && !insufficient;
  const mine = history.filter(h => h.owner === wallet.solAddress || h.owner === wallet.evmAddress);

  return <div className="bx-page" data-phone-view={phoneView}>
  <header className="bx-pagehead">
    <span className="bx-pageicon" aria-hidden="true"><ArrowLeftRight size={26} /></span>
    <div><h1>Multichain Swap</h1><p>Swap any token, on the same network or across networks.</p></div>
    <span className="bx-badge bx-networks">{NETWORKS.map(n => <img key={n.id} src={n.logo} alt={n.name} title={n.name} />)}<b>{NETWORKS.length} networks</b></span>
  </header>
  <div className="bridge-phone-switch" role="group" aria-label="Bridge view"><button type="button" aria-pressed={phoneView==="transfer"} onClick={()=>setPhoneView("transfer")}>Transfer</button><button type="button" aria-pressed={phoneView==="history"} onClick={()=>setPhoneView("history")}>History</button></div>
  <div className="bx-layout"><section className="bx" aria-label="Bridge assets">
    <header className="bx-cardhead"><Repeat2 size={18} aria-hidden="true" /><h2>Swap</h2></header>
    <div className="bx-stack">
      <div className="bx-box">
        <div className="bx-row bx-top"><span>You send</span><span>Balance: <b>{balanceLabel} {sourceAsset}</b></span></div>
        <div className="bx-row"><input className="bx-amount" inputMode="decimal" placeholder="0.00" aria-label="Amount to send" disabled={Boolean(busy)} value={amount} onChange={e => { if (/^\d*\.?\d*$/.test(e.target.value)) setManualAmount(e.target.value); }} /><TokenPicker disabled={Boolean(busy)} label="Token to send" value={sell} onPick={pickSell} /></div>
        <div className="bx-row bx-bottom"><span>{dollar}</span><div className="bx-pct">{[25, 50, 75].map(p => <button key={p} disabled={noBalance || Boolean(busy)} onClick={() => percent(p)}>{p}%</button>)}<button type="button" disabled={noBalance || !ready || !recipient || Boolean(busy)} aria-pressed={usingMax} onClick={() => void setMax()}>Max</button></div></div>
      </div>
      <button className="bx-flip" aria-label="Reverse tokens" disabled={Boolean(busy)} onClick={() => { setSell(buy); setBuy(sell); setManualAmount(''); }}><ArrowDownUp size={16} /></button>
      <div className="bx-box">
        <div className="bx-row bx-top"><span>You receive</span></div>
        <div className="bx-row"><span className={'bx-amount' + (quote ? '' : ' is-out')}>{quote ? trim(quote.out?.formatted) : quoting ? '…' : '—'}</span><TokenPicker disabled={Boolean(busy)} label="Token to receive" value={buy} onPick={pickBuy} /></div>
        <div className="bx-row bx-bottom"><span>{quote?.out?.usd ? '≈ ' + usd(Number(quote.out.usd)) : quoteError ? <span className="bx-error">{quoteError}</span> : ''}</span></div>
      </div>
    </div>
    {quote && <dl className="bx-details">
      {Number(quote.out?.formatted) > 0 && <div><dt>Rate</dt><dd>1 {sell.symbol} ≈ {trim(String(Number(quote.out!.formatted) / Number(amount)))} {buy.symbol}</dd></div>}
      {minReceived !== null && <div><dt>Minimum received</dt><dd>{trim(String(minReceived))} {buy.symbol}</dd></div>}
      <div><dt>Network fee</dt><dd>{networkFeeUsd === null ? '—' : usd(networkFeeUsd)}</dd></div>
      <div><dt>Arrives in</dt><dd>{quote.timeEstimate == null ? '—' : quote.timeEstimate < 60 ? `~${Math.max(1, quote.timeEstimate)}s` : `~${Math.round(quote.timeEstimate / 60)} min`}</dd></div>
    </dl>}
    {!buy.verified && <p className="bx-warn">{buy.symbol} is not a verified token. Check the contract address before you swap.</p>}
    {impact !== null && impact >= 5 && <p className="bx-warn" role="alert">You lose about {impact.toFixed(1)}% on this swap (price impact and fees). Try a smaller amount.</p>}
    {error && <p className="bx-error bx-error-block" role="alert">{error}</p>}
    <button type="button" className="bx-cta" disabled={signedIn ? !canBridge : !wallet.configured || !wallet.ready} onClick={() => signedIn ? void execute() : void wallet.login()}>{cta}</button>
  </section>
  <aside className="bx-side">
    <section className="bx-card" aria-label="Your balances">
      <header><Wallet size={17} aria-hidden="true" /><h3>Your Balances</h3><small>Select to send from</small></header>
      {!signedIn ? <p className="bx-empty">Sign in to see your balances.</p> :
        <ul className="bx-balances">{NETWORKS.map(n => <ChainHoldings key={n.id} id={n.id} address={n.id === '501' ? wallet.solAddress : wallet.evmAddress} sell={sell} onPick={pickSell} />)}</ul>}
    </section>
    <section className="bx-card" aria-label="Bridge history">
      <header><History size={17} aria-hidden="true" /><h3>Swap History</h3>{mine.length > 3 && <button type="button" className="bx-viewall" onClick={() => setShowAll(v => !v)}>{showAll ? 'Show less' : 'View all'}</button>}</header>
      {!mine.length ? <p className="bx-empty">No swaps yet. Your transfers will appear here.</p> :
        <ul className="bx-history">{mine.slice(0, showAll ? 25 : 3).map(h => { const a = sideToken(h.from, h.sell), b = sideToken(h.to, h.buy); return <li key={h.id}>
          <span className="bx-hist-route"><TokenLogo token={a} badge={false} /><TokenLogo token={b} badge={false} /></span>
          <span className="bx-hist-main"><b>{trim(h.amountIn)} {a.symbol} → {h.out ? trim(h.out) + ' ' : ''}{b.symbol}</b><small>{network(a.chain).name} → {network(b.chain).name}, {new Date(h.time).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></span>
          <a className={'bx-hist-status is-' + (h.status === 'success' ? 'ok' : h.status === 'refund' || h.status === 'failed' ? 'bad' : 'wait')} href={h.id === h.inTx ? `${robinhoodChain.blockExplorers?.default.url}/tx/${h.id}` : `https://relay.link/transaction/${h.id}`} target="_blank" rel="noreferrer" title="View transfer">{h.status === 'success' ? 'Done' : h.status === 'refund' ? 'Refunded' : h.status === 'failed' ? 'Failed' : 'Pending'} <ExternalLink size={10} /></a>
        </li>; })}</ul>}
    </section>
  </aside></div></div>;
}


/** One chain's holdings worth showing: coins and tokens with a balance, dust hidden. Click to sell one. */
function ChainHoldings({ id, address, sell, onPick }: { id: string; address?: string; sell: BridgeToken; onPick: (token: BridgeToken) => void }) {
  const snapshot = usePortfolioSnapshot(id, address);
  const [note, setNote] = useState('');
  // Airdropped junk often carries a fake price, so only coins and verified tokens are listed. Others stay reachable by search.
  const verified = useQuery({ queryKey: ['bridge-tokens', id, ''], staleTime: 60_000, retry: 1, queryFn: ({ signal }) => searchTokens(id, '', signal) });
  const safe = new Set([...(FEATURED[id] ?? []), ...(verified.data ?? []).filter(t => t.verified)].map(t => t.address.toLowerCase()));
  const rows = (snapshot.data?.assets ?? []).filter(a => !a.risk && Number(a.balance) > 0 && (a.value == null ? a.native : a.value >= 0.01) && (a.native || safe.has(a.address.toLowerCase()))).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 4);
  async function pick(asset: PortfolioAsset) {
    setNote('');
    if (asset.native) return onPick(nativeToken(id));
    const hit = (await searchTokens(id, asset.address).catch(() => [])).find(t => t.address.toLowerCase() === asset.address.toLowerCase());
    if (hit) onPick(hit); else setNote(`${asset.symbol} cannot be swapped here yet.`);
  }
  return <>{rows.map(a => {
    const active = sell.chain === id && (a.native ? isNative(sell) : sell.address.toLowerCase() === a.address.toLowerCase());
    return <li key={a.address + a.symbol}><button type="button" aria-pressed={active} onClick={() => pick(a)}>
      <img src={a.native ? network(id).logo : network(id).logo} alt="" /><span className="bx-bal-name"><b>{a.symbol}</b><small>{network(id).name}</small></span>
      <span className="bx-bal-val"><b>{Number(a.balance).toLocaleString('en-US', { maximumFractionDigits: Number(a.balance) < 1 ? 6 : 4 })}</b>{a.value != null && <small>{usd(a.value)}</small>}</span>
    </button></li>;
  })}{note && <li className="bx-empty">{note}</li>}</>;
}
