import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, Flame, Recycle, X } from 'lucide-react';
import { useMopaoWallet } from '../lib/mopao-wallet';
import { refreshTradingPortfolio } from '../lib/portfolio-data';
import { reclaimTokenAccounts, scanTokenAccounts, WSOL_MINT, type TokenAccountInfo } from '../lib/solana-reclaim';
import { friendlySolanaError } from '../lib/solana-preflight';
import { playTradeSound } from '../lib/trade-feedback';
import './reclaim-sol.css';

const DUST_USD = 0.01;
const sol = (lamports: number) => (lamports / 1e9).toLocaleString('en-US', { maximumFractionDigits: 6 });

async function rpc() {
  const { Connection } = await import('@solana/web3.js');
  const { SOLANA_RPC_HTTP } = await import('../lib/solana-rpc');
  return new Connection(SOLANA_RPC_HTTP, 'confirmed');
}

type Row = TokenAccountInfo & { kind: 'empty' | 'dust'; valueUsd: number | null };

/** Token accounts whose rent can be reclaimed: empty ones, plus dust worth under $0.01 (burned first). */
export function useReclaimable(owner: string | undefined, values: Map<string, number | null>) {
  const scan = useQuery({ queryKey: ['reclaim-scan', owner], enabled: Boolean(owner), staleTime: 30_000, refetchInterval: 60_000, retry: 1,
    queryFn: () => scanTokenAccounts(owner!) });
  const rows = useMemo<Row[]>(() => (scan.data ?? []).flatMap((a): Row[] => {
    if (a.blocked) return [];
    if (a.amount === 0n || a.mint === WSOL_MINT) return [{ ...a, kind: 'empty' as const, valueUsd: 0 }];
    const value = values.get(a.mint) ?? null;
    // Never offer to burn tokens with unknown or meaningful value.
    return value != null && value < DUST_USD ? [{ ...a, kind: 'dust' as const, valueUsd: value }] : [];
  }), [scan.data, values]);
  const emptyLamports = rows.filter(r => r.kind === 'empty').reduce((t, r) => t + r.lamports, 0);
  return { scan, rows, emptyLamports };
}

export function ReclaimSol({ owner, rows, onClose }: { owner: string; rows: Row[]; onClose: () => void }) {
  const wallet = useMopaoWallet();
  const client = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(rows.filter(r => r.kind === 'empty').map(r => r.pubkey)));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ lamports: number; signatures: string[] } | null>(null);
  const picked = rows.filter(r => selected.has(r.pubkey));
  const total = picked.reduce((t, r) => t + r.lamports, 0);
  const burning = picked.filter(r => r.kind === 'dust');

  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, [busy, onClose]);
  const toggle = (key: string) => setSelected(prev => { const next = new Set(prev); next.has(key) ? next.delete(key) : next.add(key); return next; });

  async function run() {
    setBusy(true); setError(''); setProgress('Reclaiming…');
    try {
      const signatures = await reclaimTokenAccounts(await rpc(), owner, picked, wallet.signSol, (d, t) => setProgress(t > 8 ? `Closed ${d} of ${t} accounts…` : 'Confirming…'));
      setDone({ lamports: total, signatures });
      playTradeSound('buy');
      refreshTradingPortfolio(client, '501', owner);
      void client.invalidateQueries({ queryKey: ['reclaim-scan', owner] });
    } catch (e) {
      const message = e instanceof Error ? friendlySolanaError(e) : 'Reclaim was not submitted';
      setError(/reject|denied|cancel/i.test(message) ? 'Cancelled.' : message);
    } finally { setBusy(false); setProgress(''); }
  }

  return <div className="rs-overlay" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div className="rs-sheet" role="dialog" aria-modal="true" aria-label="Reclaim SOL">
      <header><span className="rs-icon"><Recycle size={16} /></span><div><strong>Reclaim SOL</strong><small>Close unused token accounts and get their rent deposit back.</small></div><button aria-label="Close" disabled={busy} onClick={onClose}><X size={16} /></button></header>
      {done ? <div className="rs-done">
        <span className="rs-done-mark"><Check size={20} /></span>
        <strong>{sol(done.lamports)} SOL reclaimed</strong>
        <small>Returned to your Mopao Solana wallet.</small>
        <div className="rs-links">{done.signatures.map((s, i) => <a key={s} href={`https://solscan.io/tx/${s}`} target="_blank" rel="noreferrer">Transaction {done.signatures.length > 1 ? i + 1 : ''} <ExternalLink size={11} /></a>)}</div>
        <button className="rs-cta" onClick={onClose}>Done</button>
      </div> : <>
        {!rows.length ? <p className="rs-empty">No unused token accounts. Nothing to reclaim right now.</p> :
          <ul className="rs-list">{rows.map(r => {
            const on = selected.has(r.pubkey);
            return <li key={r.pubkey}><button type="button" role="checkbox" aria-checked={on} className={'rs-row' + (on ? ' is-on' : '')} disabled={busy} onClick={() => toggle(r.pubkey)}>
              <span className="rs-check" aria-hidden="true">{on && <Check size={12} strokeWidth={3} />}</span>
              <TokenMeta mint={r.mint} />
              <span className="rs-main"><strong><TokenSymbol mint={r.mint} /></strong><small>{r.kind === 'empty' ? (r.mint === WSOL_MINT ? 'Wrapped SOL · unwraps on close' : 'Empty account') : <><Flame size={10} /> Dust {r.uiAmount.toLocaleString('en-US', { maximumSignificantDigits: 4 })} · burned</>}</small></span>
              <span className="rs-amount">+{sol(r.lamports)} SOL</span>
            </button></li>;
          })}</ul>}
        {burning.length > 0 && <p className="rs-warn"><Flame size={13} /> {burning.length} dust {burning.length === 1 ? 'token' : 'tokens'} worth under $0.01 will be burned permanently before closing.</p>}
        {error && <p className="rs-error" role="alert">{error}</p>}
        <div className="rs-foot"><span>You receive <b>{sol(total)} SOL</b>{picked.length > 0 && <small>{picked.length} {picked.length === 1 ? 'account' : 'accounts'} · network fee ~0.000005 SOL</small>}</span><button className="rs-cta" disabled={busy || !picked.length} onClick={() => void run()}>{busy ? progress : picked.length ? 'Reclaim SOL' : 'Select accounts'}</button></div>
      </>}
    </div>
  </div>;
}

function useTokenMeta(mint: string) {
  return useQuery({ queryKey: ['token-logo', '501', mint], staleTime: 3_600_000, retry: 0,
    queryFn: async ({ signal }) => { const r = await fetch(`/api/trenches/quote?chain=501&address=${encodeURIComponent(mint)}`, { signal }); if (!r.ok) throw new Error('No metadata'); return (await r.json()) as { logo?: string; name?: string; symbol?: string }; } });
}
function TokenMeta({ mint }: { mint: string }) {
  const m = useTokenMeta(mint).data;
  return <span className="rs-token">{m?.logo ? <img src={m.logo} alt="" /> : <b>{(m?.symbol ?? mint).slice(0, 2).toUpperCase()}</b>}</span>;
}
function TokenSymbol({ mint }: { mint: string }) {
  const m = useTokenMeta(mint).data;
  return <>{m?.symbol ?? mint.slice(0, 4) + '…' + mint.slice(-4)}</>;
}
