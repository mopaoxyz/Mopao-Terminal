import {useEffect, useRef, useState} from 'react';
import {KeyRound, ListOrdered, ChevronRight, X, ShieldCheck} from 'lucide-react';
import {useMopaoWallet} from '../lib/mopao-wallet';

export function WalletExport({chain, network, onClose, onExport}: {chain: string; network: string; onClose: () => void; onExport: () => void}) {
  const wallet = useMopaoWallet();
  const phraseAvailable = chain !== '501' && wallet.seedPhraseAvailable;
  const [format, setFormat] = useState<'key' | 'phrase'>('key');
  const panel = useRef<HTMLDivElement>(null);
  const address = chain === '501' ? wallet.solAddress : wallet.evmAddress;
  useEffect(() => {
    const before = document.activeElement, overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; panel.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        if (!buttons?.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {event.preventDefault(); last.focus();}
        else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first.focus();}
      }
    };
    document.addEventListener('keydown', key);
    return () => {document.body.style.overflow = overflow; document.removeEventListener('keydown', key); if (before instanceof HTMLElement) before.focus();};
  }, [onClose]);
  return <div className="wallet-deposit-overlay" onClick={event => {if (event.target === event.currentTarget) onClose();}}>
    <div className="mopao-export-panel" role="dialog" aria-modal="true" aria-labelledby="mopao-export-title" ref={panel} tabIndex={-1}>
      <header><div><small>WALLET RECOVERY</small><h2 id="mopao-export-title">Export Wallet</h2></div><button aria-label="Close export" onClick={onClose}><X size={17}/></button></header>
      <div className="mopao-export-wallet"><span>{chain === '501' ? 'Solana' : 'EVM'} wallet <small>{network}</small></span><code>{address ? address.slice(0, 7) + '…' + address.slice(-5) : 'Wallet unavailable'}</code></div>
      <div className="mopao-export-formats" role="group" aria-label="Export format">
        <button aria-pressed={format === 'key'} onClick={() => setFormat('key')}><KeyRound size={20}/><span><strong>Private Key</strong><small>Export this wallet’s private key.</small></span><i aria-hidden="true"/></button>
        <button aria-pressed={format === 'phrase'} disabled={!phraseAvailable} onClick={() => setFormat('phrase')}><ListOrdered size={20}/><span><strong>Seed Phrase</strong><small>{phraseAvailable ? 'Recovery phrase for this EVM wallet.' : chain === '501' ? 'Not available for this Solana wallet.' : 'Not available for this wallet.'}</small></span>{phraseAvailable ? <i aria-hidden="true"/> : <em>Unavailable</em>}</button>
      </div>
      <p className="mopao-export-warning"><ShieldCheck size={16}/><span>Keep it private. Anyone with your key or phrase can control this wallet.</span></p>
      <button className="mopao-export-continue" disabled={!address} onClick={() => {onClose(); setTimeout(onExport, 0);}}>Continue securely <ChevronRight size={16}/></button>
      <p className="mopao-export-caption">Choose <strong>{format === 'key' ? 'Copy key' : 'Copy seed phrase'}</strong> in the Privy window. Recovery details stay inside Privy’s secure view.</p>
    </div>
  </div>;
}
