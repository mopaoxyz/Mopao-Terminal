import { useLayoutEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { X } from 'lucide-react';

const phoneQuery = '(max-width: 767px)';
function watchPhoneLayout(change: () => void) {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}
export function usePhoneTradeLayout() {
  return useSyncExternalStore(watchPhoneLayout, () => window.matchMedia(phoneQuery).matches, () => false);
}

export function TradePhoneDialog({ title, children, onClose, mark, className, lockPageScroll = false }: {
  title: string; children: ReactNode; onClose: () => void; mark?: ReactNode; className?: string; lockPageScroll?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const { scrollX, scrollY } = window;
    if (lockPageScroll) document.body.style.setProperty('--phone-dialog-scroll-top', `${-scrollY}px`);
    element.showModal();
    return () => {
      element.close();
      if (lockPageScroll) {
        document.body.style.removeProperty('--phone-dialog-scroll-top');
        window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
      }
    };
  }, [lockPageScroll]);
  return <dialog ref={dialog} className={className ? `trade-phone-dialog ${className}` : "trade-phone-dialog"} aria-labelledby={titleId} data-lock-page-scroll={lockPageScroll || undefined}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="trade-phone-dialog-frame">
      <header className="trade-phone-dialog-header">
        <h2 id={titleId}>{mark}{title}</h2>
        <button type="button" aria-label="Close" onClick={onClose}><X size={18}/></button>
      </header>
      <div className="trade-phone-dialog-scroll">{children}</div>
    </div>
  </dialog>;
}
