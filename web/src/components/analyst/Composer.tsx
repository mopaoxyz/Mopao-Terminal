import type {MarketPage} from "../../lib/market-explorer";
/**
 * Message composer with "@" mentions from CMC and MOPAO Market.
 * Enter sends, Shift+Enter adds a line.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SendHorizontal, Square, AtSign } from "lucide-react";
import clsx from "clsx";
import { api } from "../../lib/api";
import { expandMentions } from "../../lib/mentions";
import { CoinAvatar } from "../ui/CoinAvatar";

type MentionOption = {
  kind: "cmc" | "robinhood";
  key: string;
  name: string;
  symbol: string;
  rank?: number | null;
  imageUrl?: string | null;
  tokenAddress?: string;
  poolAddress?: string;
  quoteSymbol?: string | null;
  chainName?: string;
};

export function Composer({ busy, onSend, onStop, autoFocus }: { busy: boolean; onSend: (q: string) => void; onStop: () => void; autoFocus?: boolean }) {
  const [value, setValue] = useState("");
  const [caret, setCaret] = useState(0);
  const [sel, setSel] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  // Detect an "@query" token at the caret before enabling any mention lookups.
  const mention = useMemo(() => {
    const pos = caret;
    const before = value.slice(0, pos);
    const m = before.match(/(^|\s)@([A-Za-z0-9.]{0,12})$/);
    return m ? { q: m[2], start: pos - m[2].length - 1, end: pos } : null;
  }, [value, caret]);
  const { data } = useQuery({ queryKey: ["coins", 200], queryFn: () => api.coins(200), staleTime: 60_000, enabled: Boolean(mention) });
  const robinhood = useQuery({
    queryKey: ["spot-mentions"],
    queryFn: async () => {
      const pages=await Promise.all(['56','501'].map(async chain=>{const r=await fetch(`/api/markets?chain=${chain}&kind=all&page=1`);if(!r.ok)return [] as MentionOption[];const data=await r.json() as MarketPage;return data.pools.map(p=>({kind:'robinhood' as const,key:p.chain+':'+p.base.address,name:p.base.name||p.name,symbol:p.base.symbol||'',imageUrl:p.base.logo||undefined,tokenAddress:p.base.address,poolAddress:p.address,quoteSymbol:p.quote.symbol||undefined,chainName:p.chain==='56'?'BSC':'Solana'}));}));return pages.flat();
    },
    staleTime: 60_000,
    enabled: Boolean(mention),
  });


  const matches = useMemo(() => {
    if (!mention) return [];
    const q = mention.q.toLowerCase();
    const cmc: MentionOption[] = (data?.coins ?? []).map((coin) => ({ kind: "cmc", key: `cmc:${coin.id}`, name: coin.name, symbol: coin.symbol, rank: coin.cmc_rank }));
    const robinhoodMatches = (robinhood.data ?? []).filter((pool) => {
      const matchesQuery = pool.symbol.toLowerCase().startsWith(q) || pool.name.toLowerCase().startsWith(q);
      return q ? matchesQuery : true;
    });
    const cmcMatches = cmc.filter((coin) => coin.symbol.toLowerCase().startsWith(q) || coin.name.toLowerCase().startsWith(q));
    return (q ? [...robinhoodMatches, ...cmcMatches] : robinhoodMatches).slice(0, 30);
  }, [mention, data, robinhood.data]);
  const activeSelection = Math.min(sel, Math.max(0, matches.length - 1));

  useEffect(() => { if (autoFocus) ta.current?.focus(); }, [autoFocus]);

  const pick = (option: MentionOption) => {
    if (!mention) return;
    const reference = option.kind === "cmc"
      ? `@${option.symbol}`
      : `${option.symbol}/${option.quoteSymbol||"USD"} (${option.chainName}; token ${option.tokenAddress})`;
    const next = value.slice(0, mention.start) + `${reference} ` + value.slice(mention.end);
    const nextCaret = mention.start + reference.length + 1;
    setValue(next);
    setCaret(nextCaret);
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(nextCaret, nextCaret); } });
  };

  const submit = () => {
    const q = value.trim();
    if (!q || busy) return;
    setValue("");
    setCaret(0);
    onSend(expandMentions(q, data?.coins));
  };

  return (
    <div className="relative">
      {mention && (
        <div className="scroll-thin glass absolute bottom-[calc(100%+8px)] left-3 z-30 max-h-[min(420px,55dvh)] w-[min(340px,calc(100vw-3.5rem))] overflow-y-auto p-1.5">
          <div className="px-2.5 pb-1.5 pt-1 font-mono text-[10px] uppercase tracking-wider text-ink-3">{mention.q ? "All Market results" : "Mopao Markets · Type @ + ticker to search"}</div>
          {matches.length ? matches.map((option, i) => (
            <button key={option.key} onMouseDown={(e) => { e.preventDefault(); pick(option); }} onMouseEnter={() => setSel(i)} className={clsx("flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left", i === activeSelection ? "bg-surface-2" : "")}>
              {option.kind === "cmc" ? <CoinAvatar id={Number(option.key.slice(4))} symbol={option.symbol} name={option.name} size={20} className="h-5 w-5" /> : option.imageUrl ? <img src={option.imageUrl} alt="" className="h-5 w-5 rounded-full bg-surface-2 object-cover" /> : <span className="flex h-5 w-5 items-center justify-center rounded-full bg-up-dim font-mono text-[9px] text-up">R</span>}
              <span className="min-w-0 truncate text-[13px]">{option.name}</span>
              <span className="font-mono text-[11px] text-ink-3">{option.symbol}</span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-3">{option.kind === "robinhood" ? `${option.chainName} · ${option.quoteSymbol ?? "pool"}` : `#${option.rank ?? "—"}`}</span>
            </button>
          )) : <div className="px-3 py-2.5 text-[12px] leading-relaxed text-ink-3">{mention.q ? "No matching asset found." : "Search BSC and Solana markets by ticker."}</div>}
        </div>
      )}
      <div className="analyst-composer glass flex items-end gap-2 p-2 pl-4">
        <textarea
          ref={ta}
          value={value}
          onChange={(e) => { setValue(e.currentTarget.value); setCaret(e.currentTarget.selectionStart); setSel(0); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (mention && matches.length) {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(matches.length - 1, s + 1)); return; }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); return; }
              if (e.key === "Tab" || e.key === "Enter") { e.preventDefault(); pick(matches[sel]!); return; }
            }
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
          }}
          placeholder={typeof window !== "undefined" && window.innerWidth < 640 ? "Ask Mopao · @ to find a token" : "Ask about a Spot pair. Type @ to choose a token, or paste its contract."}
          rows={1}
          className="embedded-control max-h-40 min-h-[40px] min-w-0 flex-1 resize-none bg-transparent py-2 text-base placeholder:text-ink-3 focus:outline-none sm:text-[14px]"
        />
        <button type="button" onClick={() => { setValue((v) => (v.endsWith(" ") || v === "" ? v + "@" : v + " @")); ta.current?.focus(); }} className="glass-2 hidden h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-3 hover:border-line-2 hover:text-ink sm:flex" aria-label="Mention an asset" title="Mention an asset">
          <AtSign size={16} />
        </button>
        {busy ? (
          <button onClick={onStop} className="glass-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:border-line-2 hover:text-ink" aria-label="Stop"><Square size={14} /></button>
        ) : (
          <button onClick={submit} disabled={!value.trim()} className="analyst-send flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gold text-bg hover:bg-gold-2 disabled:opacity-40" aria-label="Send"><SendHorizontal size={16} /></button>
        )}
      </div>
    </div>
  );
}
