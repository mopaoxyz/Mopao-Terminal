import clsx from "clsx";
import type { HTMLAttributes, ReactNode } from "react";

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={clsx("glass min-w-0 p-5", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardTitle({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={clsx("card-heading mb-4 flex flex-wrap items-center justify-between gap-3", className)}>
      <h3 className="text-[13px] font-semibold text-ink">{children}</h3>
      {right}
    </div>
  );
}
