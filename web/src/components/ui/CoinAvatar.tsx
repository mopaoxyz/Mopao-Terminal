import { useState } from "react";
import clsx from "clsx";

/** Resilient market-asset icon with a typographic fallback for missing remote images. */
export function CoinAvatar({ id, symbol, name, size = 32, className }: {
  id: number;
  symbol: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const initials = (symbol || name || "?").trim().slice(0, 1).toUpperCase();
  return (
    <span aria-hidden="true" className={clsx("relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 font-mono font-medium text-ink-2", className)} style={{ width: size, height: size, fontSize: Math.max(9, size * 0.38) }}>
      {initials}
      {!failed && <img src={`https://s2.coinmarketcap.com/static/img/coins/${size <= 32 ? "32" : "64"}x${size <= 32 ? "32" : "64"}/${id}.png`} alt="" loading="lazy" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={() => setFailed(true)} />}
    </span>
  );
}
