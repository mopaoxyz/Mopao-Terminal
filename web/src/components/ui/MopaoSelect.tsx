import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import clsx from "clsx";
import { Check, ChevronDown, Search } from "lucide-react";

export type MopaoSelectOption = { value: string; label: string; detail?: string; symbol?: string; tag?: string; imageUrl?: string | null; assetIcon?: "eth" | "usdg" };

function same(a?: string, b?: string) { return Boolean(a && b && a.toLowerCase() === b.toLowerCase()); }

export function OptionIcon({ option, size }: { option?: MopaoSelectOption; size: number }) {
  if (option?.assetIcon === "eth") return <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-full border border-[#627eea]/20 bg-[#627eea]/10" style={{ width: size, height: size }}><svg viewBox="0 0 32 32" width={size * 0.65} height={size * 0.65} fill="none"><path d="m16 2.7-8.1 13L16 20.4l8.1-4.7L16 2.7Z" fill="#8b9df5"/><path d="m7.9 17.3 8.1 12 8.1-12-8.1 4.7-8.1-4.7Z" fill="#627eea"/></svg></span>;
  if (option?.assetIcon === "usdg") return <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ width: size, height: size, background: "#202c08" }}><svg viewBox="0 0 200 200" width={size} height={size}><circle cx="100" cy="100" r="74" fill="#c4e65b"/><path d="M62 134c-11-10-4-39 15-62 20-24 44-37 57-28 12 9 7 33-9 57-15 23-39 42-54 43-4 0-7-3-9-10Z" fill="#202c08"/><path d="M106 96h68v10h-68z" fill="#202c08"/></svg></span>;
  if (option?.imageUrl) return <img src={option.imageUrl} alt="" className="shrink-0 rounded-full bg-surface-2 object-cover" style={{ width: size, height: size }} />;
  return <span className="flex shrink-0 items-center justify-center rounded-full bg-surface-3 text-[10px] font-semibold text-ink-2" style={{ width: size, height: size }}>{option?.label.slice(0, 1).toUpperCase() ?? "?"}</span>;
}

export function MopaoSelect({
  value, options, onChange, label, searchable = false, compact = false, inlineMenu = false,
}: {
  value: string; options: MopaoSelectOption[]; onChange: (value: string) => void; label: string;
  searchable?: boolean; compact?: boolean; inlineMenu?:boolean;
}) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((option) => same(option.value, value)) ?? options[0];
  const filtered = searchable && query.trim()
    ? options.filter((option) => `${option.label} ${option.symbol ?? ""} ${option.detail ?? ""} ${option.value}`.toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    const focusTarget = window.setTimeout(() => {
      if (searchable) searchRef.current?.focus();
      else rootRef.current?.querySelector<HTMLButtonElement>("[role='option']")?.focus();
    }, 0);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.clearTimeout(focusTarget);
    };
  }, [open, searchable]);

  function close() { setOpen(false); setQuery(""); }
  function choose(option: MopaoSelectOption) { onChange(option.value); close(); triggerRef.current?.focus(); }
  function handleOptionKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (index + (event.key === "ArrowDown" ? 1 : filtered.length - 1)) % filtered.length;
      rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']")[next]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      rootRef.current?.querySelectorAll<HTMLButtonElement>("[role='option']")[event.key === "Home" ? 0 : filtered.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault(); close(); triggerRef.current?.focus();
    }
  }

  return <div ref={rootRef} className="relative min-w-0">
    <button
      ref={triggerRef} type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-options`}
      onClick={() => { if (open) close(); else setOpen(true); }}
      onKeyDown={(event) => { if (!open && ["ArrowDown", "Enter", " "].includes(event.key)) { event.preventDefault(); setOpen(true); } if (open && event.key === "Escape") { event.preventDefault(); close(); } }}
      className={clsx("group flex w-full items-center gap-2.5 rounded-xl border border-line bg-bg-2 text-left text-ink transition hover:border-line-2 hover:bg-surface-2", compact ? "min-w-[76px] justify-between px-2 py-1 font-mono text-[11px]" : "px-3 py-2.5 text-[12px]")}
    >
      {!compact && !inlineMenu && <OptionIcon option={selected} size={20} />}
      <span className="flex min-w-0 flex-1 items-center gap-2">{compact ? <span className="truncate">{selected?.label}</span> : <><span className="truncate">{selected?.label}</span>{selected?.symbol && <span className="shrink-0 rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[9px] font-medium text-ink-2">{selected.symbol}</span>}{selected?.tag && <span className="shrink-0 rounded-md border border-line px-1.5 py-0.5 text-[9px] text-ink-3">{selected.tag}</span>}</>}</span>
      <ChevronDown size={13} className={clsx("shrink-0 text-ink-3 transition-transform", open && "rotate-180")} />
    </button>
    {open && <div className={clsx(inlineMenu?"relative mt-2 w-full":"absolute right-0 top-[calc(100%+8px)] z-[80]", "max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-[0_22px_60px_-20px_rgba(0,0,0,.78)] ring-1 ring-white/[0.035]", compact ? "w-max min-w-[124px]" : "w-full min-w-[220px]")}>
      {searchable && <div className="border-b border-line/80 bg-bg-2/70 p-3">
        <div className="control-shell flex items-center gap-2 rounded-xl border border-line bg-bg px-3 shadow-inner transition focus-within:border-up/45 focus-within:ring-2 focus-within:ring-up/10">
          <Search size={13} className="shrink-0 text-ink-3" />
          <input ref={searchRef} className={clsx("embedded-control min-w-0 flex-1 border-0 bg-transparent py-2.5 text-ink outline-none placeholder:text-ink-3",inlineMenu?"text-base sm:text-xs":"text-[12px]")} role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls={`${id}-options`} aria-label={`Search ${label.toLowerCase()}`} value={query} onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); rootRef.current?.querySelector<HTMLButtonElement>("[role='option']")?.focus(); }
            else if (event.key === "Escape") { event.preventDefault(); close(); triggerRef.current?.focus(); }
          }} placeholder={`Search ${label.toLowerCase()}…`} />
          <span className="rounded-md border border-line/80 bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] text-ink-3">{filtered.length}</span>
        </div>
        <div className="mt-2 px-1 text-[9px] font-medium uppercase tracking-[0.12em] text-ink-3">{inlineMenu?"Available assets":"Robinhood Chain markets"}</div>
      </div>}
      <div id={`${id}-options`} role="listbox" aria-label={label} className="max-h-[min(360px,58vh)] overflow-y-auto overscroll-contain p-1.5 [scrollbar-color:var(--color-ink-3)_transparent] [scrollbar-width:thin]">
        {filtered.length ? filtered.map((option, index) => <button key={option.value.toLowerCase()} type="button" role="option" aria-selected={same(option.value, selected?.value)} onClick={() => choose(option)} onKeyDown={(event) => handleOptionKey(event, index)} className={clsx("group flex w-full items-center gap-3 rounded-xl border border-transparent px-2.5 py-2.5 text-left transition hover:border-line/80 hover:bg-surface-2 focus-visible:border-up/30 focus-visible:bg-surface-2 focus-visible:outline-none", compact && "gap-2 rounded-lg px-2.5 py-2", same(option.value, selected?.value) && "border-up/20 bg-up/5")}>
          {!compact && !inlineMenu && <OptionIcon option={option} size={28} />}
          <span className={clsx("min-w-0 flex-1", compact && "whitespace-nowrap")}><span className={clsx("flex min-w-0 items-center gap-2 text-[12px] text-ink", compact && "font-mono text-[11px]")}><span className="truncate">{option.label}</span>{option.symbol && <span className="shrink-0 rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[9px] font-medium text-ink-2">{option.symbol}</span>}{option.tag && <span className="shrink-0 rounded-md border border-line px-1.5 py-0.5 text-[9px] text-ink-3">{option.tag}</span>}</span>{option.detail && <span className="mt-1 block truncate font-mono text-[9px] text-ink-3">{option.detail}</span>}</span>
          {same(option.value, selected?.value) ? <Check size={14} className="shrink-0 text-up" /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-line opacity-0 transition group-hover:opacity-100" />}
        </button>) : <div className="px-3 py-5 text-center text-[11px] text-ink-3">No matching assets.</div>}
      </div>
    </div>}
  </div>;
}
