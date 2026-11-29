import { playSound, slotOf, soundEnabled, soundFor, setSoundEnabled, unlockAudio, type SoundEvent } from './trade-sounds';
import {useEffect} from 'react';
import '../styles/trade-feedback.css';

export type TradeToastContext = {
  side: 'buy' | 'sell';
  symbol: string;
  logo?: string;
  chain: string;
  hash?: string;
  /** What left the wallet, e.g. "0.01 BNB". */
  paid?: string;
  /** Quoted output (estimate, shown with ≈), e.g. "51.35 QUQ". */
  received?: string;
  /** In-app link to the token's trade page (shown after Quick Buy). */
  tokenUrl?: string;
};

const PENDING = new Set(['Checking transaction…', 'Submitting order…', 'Waiting for confirmation…', 'Approving token…', 'Token approved. Refreshing route…']);
const SUBMITTED = 'Transaction submitted; confirmation pending. Check the explorer before retrying.';


// Sounds live in ./trade-sounds (library, selection, volume); these wrappers keep the existing call sites.
export function tradeSoundEnabled() { return soundEnabled(); }
export function setTradeSound(on: boolean) { setSoundEnabled(on); }
export function playTradeSound(kind: SoundEvent) { if (soundEnabled()) playSound(soundFor(slotOf(kind)), kind); }

function explorerTx(chain: string, hash: string) {
  if (chain === '501') return `https://solscan.io/tx/${hash}`;
  if (chain === '56') return `https://bscscan.com/tx/${hash}`;
  if (chain === '8453') return `https://basescan.org/tx/${hash}`;
  if (chain === '1') return `https://etherscan.io/tx/${hash}`;
  if (chain === '4663') return `https://robinhoodchain.blockscout.com/tx/${hash}`;
  if (chain === '99901') return `https://elysium.kinetiq.xyz/tx/${hash}`;
  return '';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node;
}

let timer: ReturnType<typeof setTimeout> | undefined;

const recorded = new Set<string>();
/** Adds a confirmed trade to the server-side Mopao ledger (Portfolio PnL without an indexer). The server re-reads
 *  the transaction on-chain, so only the chain + hash are sent. Fire-and-forget; a failure only costs ledger PnL. */
export function recordLedgerTrade(chain: string, hash?: string) {
  if (!hash || recorded.has(hash)) return;
  recorded.add(hash);
  void fetch('/api/trenches/ledger', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({chain, txHash: hash})})
    .then(r => { if (!r.ok && r.status !== 422) recorded.delete(hash); }).catch(() => recorded.delete(hash));
}
export function render(state: 'pending' | 'success' | 'submitted' | 'error', c: TradeToastContext | undefined, error: string) {
  if ((state === 'success' || state === 'submitted') && c?.hash) recordLedgerTrade(c.chain, c.hash);
  let toast = document.querySelector<HTMLDivElement>('.mopao-trade-toast');
  if (!toast) { toast = el('div'); document.body.append(toast); }
  const side = c?.side ?? 'buy';
  toast.className = `mopao-trade-toast is-${state} is-${side}`;
  toast.setAttribute('role', state === 'error' ? 'alert' : 'status');
  toast.replaceChildren();

  const badge = el('span', 'mtt-avatar');
  if (c?.logo) { const img = el('img'); img.src = c.logo; img.alt = ''; img.onerror = () => img.replaceWith(el('b', '', c.symbol.slice(0, 2).toUpperCase())); badge.append(img); }
  else badge.append(el('b', '', (c?.symbol ?? '?').slice(0, 2).toUpperCase()));
  badge.append(el('i', 'mtt-mark', state === 'error' ? '!' : state === 'success' ? '✓' : ''));

  const verb = side === 'buy' ? 'Bought' : 'Sold', verbIng = side === 'buy' ? 'Buying' : 'Selling';
  const sym = c?.symbol ?? 'token';
  const body = el('div', 'mtt-body');
  const title = state === 'success' ? (side === 'buy' && c?.received ? `${verb} ≈ ${c.received}` : side === 'sell' && c?.paid ? `${verb} ${c.paid}` : `${verb} ${sym}`)
    : state === 'pending' ? `${verbIng} ${sym}…` : state === 'submitted' ? 'Submitted, confirming…' : `${side === 'buy' ? 'Buy' : 'Sell'} failed`;
  body.append(el('strong', '', title));
  const detail = state === 'error' ? (error || 'Transaction reverted.')
    : side === 'buy' ? (c?.paid ? `Paid ${c.paid}` : '') : (c?.received ? `Received ≈ ${c.received}` : '');
  if (detail) body.append(el('small', '', detail));
  const url = c?.hash ? explorerTx(c.chain, c.hash) : '';
  const meta = el('div', 'mtt-meta');
  if (url) { const a = el('a', 'mtt-link', `${c!.hash!.slice(0, 6)}…${c!.hash!.slice(-4)}`); a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; meta.append(a); }
  if (state === 'success') {
    // In-app navigation without a full reload (react-router listens to popstate).
    const go = (path: string) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); toast!.remove(); };
    const link = (label: string, path: string) => { const b = el('button', 'mtt-action', label); b.type = 'button'; b.onclick = () => go(path); return b; };
    if (c?.tokenUrl) meta.append(link('View token', c.tokenUrl));
    meta.append(link('Portfolio', '/portfolio'));
  }
  if (meta.childElementCount) body.append(meta);

  const close = el('button', 'mtt-close', '×'); close.setAttribute('aria-label', 'Dismiss notification');
  close.onclick = () => toast!.remove();
  toast.append(badge, body, close);

  clearTimeout(timer);
  const ttl = state === 'success' ? 6000 : state === 'error' ? 8000 : state === 'submitted' ? 12000 : 0;
  if (ttl) { toast.style.setProperty('--mtt-ttl', `${ttl}ms`); timer = setTimeout(() => toast!.remove(), ttl); }
}

export function useTradeFeedback(status: string, error: string, context?: TradeToastContext) {
  useEffect(() => { const unlock = () => unlockAudio(); document.addEventListener('pointerdown', unlock, {once: true}); return () => document.removeEventListener('pointerdown', unlock); }, []);
  useEffect(() => {
    const success = status === 'Transaction confirmed.';
    const failed = Boolean(error) || status === 'Transaction reverted.';
    if (success) { render('success', context, ''); playTradeSound(context?.side ?? 'buy'); }
    else if (failed) { render('error', context, error); playTradeSound('error'); }
    else if (status === SUBMITTED) render('submitted', context, '');
    else if (PENDING.has(status)) render('pending', context, '');
  }, [status, error, context?.hash]); // eslint-disable-line react-hooks/exhaustive-deps
}
