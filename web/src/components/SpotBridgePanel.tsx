import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDownUp, ArrowLeftRight, Check, ChevronDown, ExternalLink, History, Layers, Repeat2, Wallet } from 'lucide-react';
import './spot-bridge.css';
import { useMopaoWallet } from '../lib/mopao-wallet';
import { portfolioPublicClient, useNativePortfolioBalance } from '../lib/portfolio-chain';
import { usePortfolioSnapshot } from '../lib/portfolio-data';
import { playTradeSound } from '../lib/trade-feedback';
import { assertSolanaSimulates, friendlySolanaError } from '../lib/solana-preflight';
import { formatUnits, parseUnits, type Address, type Hex } from 'viem';
import { estimateL1Fee } from 'viem/op-stack';

const networks = [
  { id: "501", name: "Solana", asset: "SOL" },
  { id: "56", name: "BNB Chain", asset: "BNB" },
  { id: "1", name: "Ethereum", asset: "ETH" },
  { id: "8453", name: "Base", asset: "ETH" },
  { id: "4663", name: "Robinhood", asset: "ETH" },
  { id: "99901", name: "Elysium", asset: "HYPE" },
] as const;
const netName = (id: string) => networks.find(n => n.id === id)?.name ?? id;
const netAsset = (id: string) => networks.find(n => n.id === id)?.asset ?? '';
const decimalsOf = (id: string) => id === '501' ? 9 : 18;
const logo = (id: string) => id === '501' ? '/networks/solana.png' : id === '56' ? '/networks/bsc.svg' : id === '1' ? '/networks/ethereum.png' : id === '8453' ? '/networks/base.png' : id === '99901' ? '/networks/elysium.png' : '/networks/robinhood.png';

type BridgeStatus = { active: boolean; relayConfigured: boolean; feeBps: number; feePercent: number; evmFeeRecipientConfigured: boolean; quoteReady: boolean };
type Money = { amount: string | null; formatted: string | null; usd: string | null; symbol: string | null } | null;
type EvmTx = { vm: 'evm'; chainId: number; to: string; data: string; value: string };
type SvmTx = { vm: 'svm'; instructions: { programId: string; data: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[] }[]; addressLookupTableAddresses: string[] };
type Quote = { requestId: string; txs: (EvmTx | SvmTx)[]; out: Money; fees: { gas: Money; relayer: Money; app: Money }; timeEstimate: number | null; expiresAt: number };
type HistoryItem = { id: string; owner: string; from: string; to: string; amountIn: string; out: string | null; status: string; time: number; inTx?: string; outTx?: string };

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
  const [from, setFrom] = useState("501");
  const [to, setTo] = useState("56");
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
  const sourceAsset = netAsset(from);
  const address = from === '501' ? wallet.solAddress : wallet.evmAddress;
  const recipient = to === '501' ? wallet.solAddress : wallet.evmAddress;
  const balance = useNativePortfolioBalance(from, address);
  const snapshot = usePortfolioSnapshot(from, address);
  const price = snapshot.data?.assets?.find(a => a.native)?.price;
  const decimals = decimalsOf(from);
  const balanceLabel = balance.data === undefined ? '—' : Number(formatUnits(BigInt(balance.data), decimals)).toLocaleString('en-US', { maximumFractionDigits: 6 });
  const dollar = Number(amount) <= 0 ? '' : price != null && Number(price) > 0 ? '≈ ' + usd(Number(amount || 0) * Number(price)).replace('< ', '') : 'USD estimate unavailable';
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
    const r = await fetch('/api/bridge/quote', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, amount: raw!.toString(), user: address, recipient }) });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || 'Quote unavailable');
    return body as Quote;
  }

  async function setMax() {
    if (!address || !recipient || !balance.data || !ready || from === to || busy) return;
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
    if (!ready || !address || !recipient || amountRaw === null || from === to || insufficient || busy) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => { setQuoting(true); fetchQuote(ctrl.signal).then(q => { quotedAt.current = Date.now(); setQuote(q); }).catch(e => { if (!ctrl.signal.aborted) setQuoteError(e instanceof Error ? e.message : 'Quote unavailable'); }).finally(() => { if (!ctrl.signal.aborted) setQuoting(false); }); }, 500);
    const refresh = setTimeout(() => setTick(t => t + 1), 8_000);
    return () => { ctrl.abort(); clearTimeout(timer); clearTimeout(refresh); setQuoting(false); };
  }, [from, to, amount, address, recipient, ready, insufficient, tick]); // eslint-disable-line react-hooks/exhaustive-deps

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
      if (usingMax || fresh.txs.some(tx => tx.vm === 'evm')) {
        const [latest, reserve] = await Promise.all([balance.refetch(), sourceFeeReserve(fresh, address)]);
        if (!latest.isSuccess || latest.data === undefined) throw new Error('Could not refresh the source balance.');
        const evmValue = fresh.txs.reduce((sum, tx) => tx.vm === 'evm' ? sum + BigInt(tx.value) : sum, 0n);
        const transferValue = evmValue > amountRaw ? evmValue : amountRaw;
        if (transferValue + reserve > BigInt(latest.data)) throw new Error('Keep a little ' + sourceAsset + ' for the network fee. Tap Max.');
      }
      let inTx: string | undefined;
      for (const tx of fresh.txs) {
        setBusy('Sending…');
        inTx = tx.vm === 'evm'
          ? await wallet.sendEvm({ to: tx.to as `0x${string}`, data: tx.data as `0x${string}`, value: BigInt(tx.value), chainId: tx.chainId }, true)
          : await sendSolana(tx, address, wallet.signSol);
      }
      const item: HistoryItem = { id: fresh.requestId, owner: address, from, to, amountIn: amount, out: fresh.out?.formatted ?? null, status: 'pending', time: Date.now(), inTx };
      setHistory(prev => { const list = [item, ...prev.filter(h => h.id !== item.id)]; writeHistory(list); return list; });
      setManualAmount(''); setQuote(null);
    } catch (e) {
      const message = e instanceof Error ? friendlySolanaError(e) : 'Bridge was not submitted';
      setError(/reject|denied|cancel/i.test(message) ? 'Transaction cancelled.'
        : /revert|insufficient funds|exceeds the balance/i.test(message) ? 'The network rejected this transfer. Keep more ' + sourceAsset + ' for the fee (tap Max) and try again.'
        : message.split(/ Request Arguments:| Details:/)[0]);
    } finally { setBusy(''); }
  }

  const pick = (side: 'from' | 'to', id: string) => { if (side === 'from') { setFrom(id); setManualAmount(''); } else setTo(id); };
  const signedIn = Boolean(wallet.solAddress || wallet.evmAddress);
  const noBalance = balance.data === undefined || BigInt(balance.data) === 0n;
  const networkFeeUsd = quote ? Number(quote.fees.gas?.usd ?? 0) + Number(quote.fees.relayer?.usd ?? 0) : null;
  const cta = !signedIn ? 'Sign in to bridge' : busy ? busy : status.isLoading ? 'Checking availability…' : !ready ? 'Bridge temporarily unavailable' : from === to ? 'Choose different networks' : amountRaw === null ? 'Enter an amount' : insufficient ? `Insufficient ${sourceAsset}` : quoting && !quote ? 'Getting quote…' : quoteError ? 'Quote unavailable' : quote ? `Bridge ${sourceAsset} to ${netName(to)}` : 'Getting quote…';
  const canBridge = signedIn && !busy && Boolean(quote) && !insufficient;
  const mine = history.filter(h => h.owner === wallet.solAddress || h.owner === wallet.evmAddress);

  return <div className="bx-page" data-phone-view={phoneView}>
  <header className="bx-pagehead">
    <span className="bx-pageicon" aria-hidden="true"><ArrowLeftRight size={26} /></span>
    <div><h1>Bridge</h1><p>Move native assets between networks in your Mopao wallet.</p></div>
    <span className="bx-badge"><Layers size={16} aria-hidden="true" />Multichain Bridge</span>
  </header>
  <div className="bridge-phone-switch" role="group" aria-label="Bridge view"><button type="button" aria-pressed={phoneView==="transfer"} onClick={()=>setPhoneView("transfer")}>Transfer</button><button type="button" aria-pressed={phoneView==="history"} onClick={()=>setPhoneView("history")}>History</button></div>
  <div className="bx-layout"><section className="bx" aria-label="Bridge assets">
    <header className="bx-cardhead"><Repeat2 size={18} aria-hidden="true" /><h2>Cross-chain Bridge</h2></header>
    <div className="bx-stack">
      <div className="bx-box">
        <div className="bx-row bx-top"><span>You send</span><span>Balance: <b>{balanceLabel} {sourceAsset}</b></span></div>
        <div className="bx-row"><input className="bx-amount" inputMode="decimal" placeholder="0.00" aria-label="Amount to send" disabled={Boolean(busy)} value={amount} onChange={e => { if (/^\d*\.?\d*$/.test(e.target.value)) setManualAmount(e.target.value); }} /><NetworkPicker disabled={Boolean(busy)} label="Source network" value={from} wallet={{ sol: wallet.solAddress, evm: wallet.evmAddress }} onPick={id => { if (id === to) setTo(from); pick('from', id); }} /></div>
        <div className="bx-row bx-bottom"><span>{dollar}</span><div className="bx-pct">{[25, 50, 75].map(p => <button key={p} disabled={noBalance || Boolean(busy)} onClick={() => percent(p)}>{p}%</button>)}<button type="button" disabled={noBalance || !ready || !recipient || Boolean(busy)} aria-pressed={usingMax} onClick={() => void setMax()}>Max</button></div></div>
      </div>
      <button className="bx-flip" aria-label="Reverse networks" disabled={Boolean(busy)} onClick={() => { setFrom(to); setTo(from); setManualAmount(''); }}><ArrowDownUp size={16} /></button>
      <div className="bx-box">
        <div className="bx-row bx-top"><span>You receive</span></div>
        <div className="bx-row"><span className={'bx-amount' + (quote ? '' : ' is-out')}>{quote ? trim(quote.out?.formatted) : quoting ? '…' : '—'}</span><NetworkPicker disabled={Boolean(busy)} label="Destination network" value={to} wallet={{ sol: wallet.solAddress, evm: wallet.evmAddress }} onPick={id => { if (id === from) setFrom(to); pick('to', id); }} /></div>
        <div className="bx-row bx-bottom"><span>{quote?.out?.usd ? '≈ ' + usd(Number(quote.out.usd)) : quoteError ? <span className="bx-error">{quoteError}</span> : ''}</span></div>
      </div>
    </div>
    <dl className="bx-route">
      <div><dt>Network fee</dt><dd>{networkFeeUsd === null ? '—' : usd(networkFeeUsd)}</dd></div>
      <div><dt>Est. time</dt><dd>{quote?.timeEstimate == null ? '—' : quote.timeEstimate < 60 ? `~${Math.max(1, quote.timeEstimate)}s` : `~${Math.round(quote.timeEstimate / 60)} min`}</dd></div>
    </dl>
    {error && <p className="bx-error bx-error-block" role="alert">{error}</p>}
    <button type="button" className="bx-cta" disabled={signedIn ? !canBridge : !wallet.configured || !wallet.ready} onClick={() => signedIn ? void execute() : void wallet.login()}>{cta}</button>
  </section>
  <aside className="bx-side">
    <section className="bx-card" aria-label="Your balances">
      <header><Wallet size={17} aria-hidden="true" /><h3>Your Balances</h3><small>Select to send from</small></header>
      {!signedIn ? <p className="bx-empty">Sign in to see your balances.</p> :
        <ul className="bx-balances">{networks.map(n => <BalanceRow key={n.id} id={n.id} name={n.name} asset={n.asset} address={n.id === '501' ? wallet.solAddress : wallet.evmAddress} active={from === n.id} onPick={() => { if (n.id === to) setTo(from); pick('from', n.id); }} />)}</ul>}
    </section>
    <section className="bx-card" aria-label="Bridge history">
      <header><History size={17} aria-hidden="true" /><h3>Bridge History</h3>{mine.length > 3 && <button type="button" className="bx-viewall" onClick={() => setShowAll(v => !v)}>{showAll ? 'Show less' : 'View all'}</button>}</header>
      {!mine.length ? <p className="bx-empty">No bridges yet. Completed transfers will appear here.</p> :
        <ul className="bx-history">{mine.slice(0, showAll ? 25 : 3).map(h => <li key={h.id}>
          <span className="bx-hist-route"><img src={logo(h.from)} alt="" /><img src={logo(h.to)} alt="" /></span>
          <span className="bx-hist-main"><b>{trim(h.amountIn)} {netAsset(h.from)} → {h.out ? trim(h.out) + ' ' : ''}{netAsset(h.to)}</b><small>{netName(h.from)} → {netName(h.to)} · {new Date(h.time).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></span>
          <a className={'bx-hist-status is-' + (h.status === 'success' ? 'ok' : h.status === 'refund' || h.status === 'failed' ? 'bad' : 'wait')} href={`https://relay.link/transaction/${h.id}`} target="_blank" rel="noreferrer" title="View transfer">{h.status === 'success' ? 'Done' : h.status === 'refund' ? 'Refunded' : h.status === 'failed' ? 'Failed' : 'Pending'} <ExternalLink size={10} /></a>
        </li>)}</ul>}
    </section>
  </aside></div></div>;
}

function BalanceRow({ id, name, asset, address, active, onPick }: { id: string; name: string; asset: string; address?: string; active: boolean; onPick: () => void }) {
  const balance = useNativePortfolioBalance(id, address);
  const snapshot = usePortfolioSnapshot(id, address);
  const price = snapshot.data?.assets?.find(a => a.native)?.price;
  const amount = balance.data === undefined ? null : Number(formatUnits(BigInt(balance.data), decimalsOf(id)));
  const value = amount !== null && price != null && Number(price) > 0 ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount * Number(price)) : null;
  return <li><button type="button" aria-pressed={active} onClick={onPick}><img src={logo(id)} alt="" /><span className="bx-bal-name"><b>{name}</b><small>{asset}</small></span><span className="bx-bal-val">{balance.isLoading ? <b>…</b> : amount === null ? <b>—</b> : <><b>{amount.toLocaleString('en-US', { maximumFractionDigits: 6 })} {asset}</b>{value && <small>{value}</small>}</>}</span></button></li>;
}

function NetworkPicker({ label, value, wallet, onPick, disabled }: { disabled?: boolean; label: string; value: string; wallet: { sol?: string; evm?: string }; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const current = networks.find(n => n.id === value) ?? networks[0];
  useEffect(() => { if (!open) return; const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener('pointerdown', out); return () => document.removeEventListener('pointerdown', out); }, [open]);
  useEffect(() => { if (open) { const i = networks.findIndex(n => n.id === value); setFocus(i < 0 ? 0 : i); } }, [open, value]);
  useEffect(() => { if (open) box.current?.querySelectorAll<HTMLButtonElement>('.bx-menu button')[focus]?.focus(); }, [open, focus]);
  const choose = (id: string) => { onPick(id); setOpen(false); box.current?.querySelector<HTMLButtonElement>('.bx-chip')?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); box.current?.querySelector<HTMLButtonElement>('.bx-chip')?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); open ? setFocus(f => (f + 1) % networks.length) : setOpen(true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); open ? setFocus(f => (f - 1 + networks.length) % networks.length) : setOpen(true); }
  };
  return <div className="bx-picker" ref={box} onKeyDown={onKey}>
    <button type="button" className="bx-chip" disabled={disabled} aria-label={label + ': ' + current.name} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <img src={logo(current.id)} alt="" /><span><b>{current.asset}</b><small>{current.name}</small></span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="bx-menu" role="listbox" aria-label={label}>
      <div className="bx-menu-head">Select network</div>
      {networks.map(n => <button type="button" role="option" disabled={disabled} aria-selected={n.id === value} key={n.id} onClick={() => choose(n.id)}>
        <img src={logo(n.id)} alt="" /><span className="bx-menu-name"><b>{n.name}</b><small>{n.asset}</small></span>
        <MenuBalance id={n.id} asset={n.asset} address={n.id === '501' ? wallet.sol : wallet.evm} />
        {n.id === value ? <Check size={14} className="bx-menu-check" aria-hidden="true" /> : <i className="bx-menu-check" />}
      </button>)}
    </div>}
  </div>;
}

function MenuBalance({ id, asset, address }: { id: string; asset: string; address?: string }) {
  const balance = useNativePortfolioBalance(id, address);
  if (!address || balance.data === undefined) return <span className="bx-menu-bal" />;
  const n = Number(formatUnits(BigInt(balance.data), decimalsOf(id)));
  return <span className={'bx-menu-bal' + (n === 0 ? ' is-zero' : '')}>{n.toLocaleString('en-US', { maximumFractionDigits: 6 })} {asset}</span>;
}
