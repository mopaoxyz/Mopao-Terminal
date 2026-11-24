import { AlertTriangle } from "lucide-react";

export function QueryNotice({
  title,
  description,
  stale = false,
}: {
  title: string;
  description?: string;
  stale?: boolean;
}) {
  return (
    <div role={stale ? "status" : "alert"} className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${stale ? "border-line bg-surface-2" : "border-down/25 bg-down-dim"}`}>
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertTriangle size={15} className={`mt-0.5 shrink-0 ${stale ? "text-ink-3" : "text-down"}`} />
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-ink">{title}</div>
          {description && <div className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{description}</div>}
        </div>
      </div>
    </div>
  );
}
