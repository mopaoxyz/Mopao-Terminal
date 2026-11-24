import type { ReactNode } from "react";
import clsx from "clsx";

/** Shared page intro: consistent hierarchy while keeping each route's own content. */
export function PageHeader({
  eyebrow,
  title,
  description,
  meta,
  action,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <header className={clsx("page-header", className)}>
      <div className="min-w-0 flex-1">
        {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {(meta || action) && <div className="page-actions">{meta}{action}</div>}
    </header>
  );
}
