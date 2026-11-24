import {useEffect, useRef, type ReactNode} from "react";
import {Layers} from "lucide-react";

export function PhoneNetworkFilter({label, children}: {label: string; children: ReactNode}) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (details.current?.open && event.target instanceof Node && !details.current.contains(event.target)) {
        details.current.open = false;
      }
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  return <details ref={details} className="trench-phone-networks" onKeyDown={event => {
    if (event.key === "Escape" && details.current?.open) {
      details.current.open = false;
      summary.current?.focus();
    }
  }}>
    <summary ref={summary}><Layers size={14}/><span>{label}</span></summary>
    <div className="trench-filters" role="group" aria-label="Filter by network">{children}</div>
  </details>;
}
