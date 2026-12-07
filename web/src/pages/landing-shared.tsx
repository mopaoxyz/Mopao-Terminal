/* Shared pieces of the landing page (mopao.xyz): sign-up gate, live Trenches feed, partners and feature lists. */
import { useCallback, useEffect, useMemo, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { CHAIN_META, TRADE_CHAINS } from "../lib/chains";
import { appUrl, isDocsHost, isLandingHost } from "../lib/site";
import { useMopaoWallet } from "../lib/mopao-wallet";

/* Landing page (mopao.xyz). Sign up first, then the app.
   Every number comes from the live Trenches feed, the launchpad catalog or the app's chain config;
   unknown values are left out, never estimated. */

export type FeedToken = {
  chainIndex: string;
  tokenAddress?: string;
  tokenContractAddress?: string;
  symbol?: string;
  name?: string;
  logoUrl?: string;
  createdTimestamp?: string;
  protocolName?: string;
  protocolLogo?: string;
  bondingPercent?: string;
  market?: { marketCapUsd?: string; volumeUsd1h?: string };
  tags?: { totalHolders?: string };
};
export type Lists = Record<string, Record<string, FeedToken[] | null>>;
type Protocol = { chainIndex: string; protocolName: string };

export const STAGES = [
  { id: "NEW", label: "New", tone: "new" },
  { id: "MIGRATING", label: "Graduating", tone: "grad" },
  { id: "MIGRATED", label: "Graduated", tone: "done" },
] as const;
export type StageId = (typeof STAGES)[number]["id"];

export const CHAINS: string[] = (TRADE_CHAINS as readonly string[]).filter(id => CHAIN_META[id]);

const env = import.meta.env;
export const SOCIALS = [
  { label: "X", href: env.VITE_MOPAO_X_URL?.trim() || "https://x.com/mopaoxyz", icon: "/socials/x.svg" },
  { label: "Telegram", href: "https://t.me/mopaoxyz", icon: "/socials/telegram.svg" },
  { label: "GitHub", href: "https://github.com/mopaoxyz/Mopao-Terminal", icon: "/socials/github.svg" },
];
export const DOCS_URL = env.VITE_MOPAO_DOCS_URL?.trim() || "";

/** Names shown first when a chain's launchpads are listed (the catalog itself is alphabetical). */
const FEATURED = ["pump.fun", "bonk", "moonshot", "launchlab", "jupiter studio", "four.meme", "flap", "clanker", "zora", "flaunch", "virtuals", "bankr"];

/* ---------- sign up gate ---------- */

/** Sign up first (Privy modal in place), then continue to `path` in the app. Signed-in visitors go straight in. */
export function useEnterApp() {
  const wallet = useMopaoWallet();
  const navigate = useNavigate();
  const [target, setTarget] = useState<string | null>(null);
  const go = useCallback((path: string) => {
    if (isLandingHost() || isDocsHost() || /^\/(?:docs|welcome)(?:\/|$)/.test(window.location.pathname)) window.location.assign(appUrl(path + (path.includes("?") ? "&" : "?") + "signin=1"));
    else navigate(path);
  }, [navigate]);
  useEffect(() => {
    if (target && wallet.authenticated) { setTarget(null); go(target); }
  }, [target, wallet.authenticated, go]);
  const enter = useCallback((path = "/trenches") => {
    if (!wallet.configured || wallet.authenticated) { go(path); return; }
    setTarget(path);
    wallet.login().catch(() => setTarget(null));
  }, [wallet, go]);
  return { enter, authenticated: wallet.authenticated };
}

const Arrow = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg>
);

export function EnterApp({ className, arrow = false, path, children }: { className: string; arrow?: boolean; path?: string; children?: ReactNode }) {
  const { enter, authenticated } = useEnterApp();
  return (
    <button type="button" className={className} onClick={() => enter(path)}>
      {children ?? (authenticated ? "Open app" : "Enter app")}{arrow && <Arrow />}
    </button>
  );
}

/** Link into the app that asks the visitor to sign up first. */
export function GatedLink({ to, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const { enter } = useEnterApp();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    enter(to);
  };
  return <a href={appUrl(to)} onClick={onClick} {...rest} />;
}

/* ---------- data ---------- */

export const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
export const addressOf = (t: FeedToken) => t.tokenAddress || t.tokenContractAddress || "";

export function usd(value: number | null) {
  // Non-positive or impossible (> $100B for a launchpad token) values are bad feed data: show nothing.
  if (value == null || value <= 0 || value > 1e11) return null;
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

export function age(ms: number | null, now: number) {
  if (!ms) return null;
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** One fetch per chain × stage; the server caches and paces its upstream calls. */
export function useFeed() {
  const combos = CHAINS.flatMap(chain => STAGES.map(s => ({ chain, stage: s.id as StageId })));
  const [initialTimeout, setInitialTimeout] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setInitialTimeout(true), 8000);
    return () => window.clearTimeout(id);
  }, []);
  const results = useQueries({
    queries: combos.map(({ chain, stage }) => ({
      queryKey: ["landing-feed", chain, stage],
      queryFn: async () => {
        const r = await fetch(`/api/trenches?chain=${chain}&stage=${stage}`);
        if (!r.ok) throw Error("feed unavailable");
        return ((await r.json()).items ?? []) as FeedToken[];
      },
      refetchInterval: stage === "NEW" ? 4000 : 15000,
      staleTime: 3000,
      retry: 1,
    })),
  });
  return useMemo(() => {
    const lists: Lists = {};
    combos.forEach(({ chain, stage }, i) => { (lists[chain] ||= {})[stage] = results[i].data ?? null; });
    return { lists, loading: !initialTimeout && results.every(r => r.isLoading) };
  }, [results.map(r => r.dataUpdatedAt).join(","), initialTimeout]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The launchpad catalog the Trenches feed reads: total count and names per chain (null while unavailable). */
export function useCatalog() {
  const q = useQuery({
    queryKey: ["landing-protocols"],
    queryFn: async () => {
      const r = await fetch("/api/trenches/protocols");
      if (!r.ok) throw Error("catalog unavailable");
      return ((await r.json()).items ?? []) as Protocol[];
    },
    staleTime: Infinity,
    retry: 1,
  });
  return useMemo(() => {
    if (!q.data) return null;
    const items = q.data.filter(p => CHAINS.includes(p.chainIndex));
    const rank = (name: string) => { const i = FEATURED.indexOf(name.toLowerCase()); return i < 0 ? 99 : i; };
    const byChain: Record<string, string[]> = {};
    for (const c of CHAINS) {
      const names = [...new Set(items.filter(p => p.chainIndex === c).map(p => p.protocolName))];
      byChain[c] = names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    }
    return { total: new Set(items.map(p => p.protocolName)).size, byChain };
  }, [q.data]);
}

/** A preview column: sorted for the stage, tokens without a logo dropped, one card per symbol. */
export function column(lists: Lists, stage: StageId, size: number) {
  const all = CHAINS.flatMap(c => lists[c]?.[stage] ?? []).filter(t => t.logoUrl && t.symbol);
  if (stage === "NEW") all.sort((a, b) => (num(b.createdTimestamp) ?? 0) - (num(a.createdTimestamp) ?? 0));
  else if (stage === "MIGRATING") all.sort((a, b) => (num(b.bondingPercent) ?? 0) - (num(a.bondingPercent) ?? 0));
  // Graduated: most traded in the last hour (market cap alone surfaces thin, mispriced pools).
  else all.sort((a, b) => (num(b.market?.volumeUsd1h) ?? 0) - (num(a.market?.volumeUsd1h) ?? 0));
  const seen = new Set<string>();
  return all.filter(t => { const k = t.symbol!.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, size);
}

/* ---------- partners and features ---------- */

/** Services Mopao actually uses, shown in the bottom bar. A logo is /landing/partners/<slug>.png unless set;
    a missing file shows a letter tile until the logo is added. */
const PADS = "/launchpads";
export const INTEGRATIONS: { name: string; slug: string; logo?: string }[] = [
  { name: "Privy", slug: "privy" },
  { name: "pump.fun", slug: "pump-fun", logo: `${PADS}/pump-fun.png` },
  { name: "OKX DEX", slug: "okx" },
  { name: "DexScreener", slug: "dexscreener" },
  { name: "Jupiter", slug: "jupiter" },
  { name: "Helius", slug: "helius" },
  { name: "Four.meme", slug: "four-meme", logo: `${PADS}/four-meme.png` },
  { name: "KyberSwap", slug: "kyberswap" },
  { name: "Relay", slug: "relay" },
  { name: "GeckoTerminal", slug: "geckoterminal" },
  { name: "PancakeSwap", slug: "pancakeswap" },
  { name: "PublicNode", slug: "publicnode" },
  { name: "Raydium", slug: "raydium" },
  { name: "0x", slug: "0x" },
  { name: "GoPlus", slug: "goplus" },
  { name: "Meteora", slug: "meteora" },
  { name: "dRPC", slug: "drpc" },
  { name: "CoinGecko", slug: "coingecko" },
  { name: "Bonk", slug: "bonk", logo: `${PADS}/bonk.png` },
  { name: "1inch", slug: "1inch" },
  { name: "DefiLlama", slug: "defillama" },
  { name: "Flap", slug: "flap", logo: `${PADS}/flap.png` },
  { name: "Bitquery", slug: "bitquery" },
  { name: "Clanker", slug: "clanker", logo: `${PADS}/clanker.png` },
  { name: "Blockscout", slug: "blockscout" },
  { name: "Zora", slug: "zora", logo: `${PADS}/zora.png` },
  { name: "Solana Tracker", slug: "solana-tracker" },
  { name: "Virtuals", slug: "virtuals", logo: `${PADS}/virtuals.png` },
  { name: "Bankr", slug: "bankr", logo: `${PADS}/bankr.png` },
  { name: "PONS", slug: "pons", logo: `${PADS}/pons.png` },
];

export function PartnerLogo({ name, slug, logo }: { name: string; slug: string; logo?: string }) {
  const [missing, setMissing] = useState(false);
  return (
    <i className={missing ? "is-letter" : undefined}>
      {!missing ? <img src={logo ?? `/landing/partners/${slug}.png`} alt="" onError={() => setMissing(true)} /> : name.replace(/^[^a-z0-9]+/i, "").slice(0, 1).toUpperCase()}
    </i>
  );
}

export const Svg = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const ArrowIcon = () => <Svg size={18}><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></Svg>;

/** Feature cards: a 3D icon file when provided, a line icon otherwise. */
export const FEATURES = [
  { key: "trenches", title: "Trenches", text: "Find new launches early", to: "/trenches", icon: <Svg><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></Svg> },
  { key: "spot", title: "Spot Trading", text: "Trade tokens across chains", to: "/spot", icon: <Svg><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-8" /><path d="M22 20H2" /></Svg> },
  { key: "portfolio", title: "Portfolio", text: "Track your on-chain assets", to: "/portfolio", icon: <Svg><path d="m12 2 9 5-9 5-9-5 9-5z" /><path d="m3 12 9 5 9-5" /><path d="m3 17 9 5 9-5" /></Svg> },
  { key: "ai", title: "AI Assistant", text: "Ask Mopao about any token", to: "/analyst", icon: <Svg><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" /></Svg> },
  { key: "bridge", title: "Bridge", text: "Move assets across chains", to: "/bridge", icon: <Svg><path d="M3 17V9" /><path d="M21 17V9" /><path d="M3 11c3 0 6-3 9-3s6 3 9 3" /><path d="M8 17v-4M16 17v-4M12 17v-5" /></Svg> },
];
