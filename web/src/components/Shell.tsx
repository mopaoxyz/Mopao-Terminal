import { Suspense } from "react";
import { CrashGuard } from "./CrashGuard";
import { TerminalNavigation } from "./TerminalNavigation";
import { TradeMenu } from "./TradeMenu";
import "./terminal-workspace.css";
import {languages, setLanguage, useLanguage, translate as translateLabel} from "../lib/language";
import "./terminal-navigation.css";
import { Coins, LayoutGrid, Flame, ChartCandlestick, MessageSquareText, ArrowLeftRight, Landmark, TrendingUp } from "lucide-react";
import { PERPS_PREVIEW, STAKING_PREVIEW } from "../lib/site";
import "./sidebar-nav.css";
import "./terminal-mobile.css";
import { DexPaidAlerts } from "./DexPaidAlerts";
import { NavLink, Outlet, useNavigate, useLocation } from "react-router-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { Search, Compass, Wallet, BookOpen, ChartNoAxesCombined, Bell, TriangleAlert, ShieldCheck, Ellipsis, ArrowUpRight, ArrowLeft, Globe, ChevronRight, Check } from "lucide-react";
import { docsPath, STOCKS_ENABLED } from "../lib/site";
import { ThemeToggle } from "./ThemeToggle";
import { TradePhoneDialog, usePhoneTradeLayout } from "./TradePhoneDialog";
import { SidebarWallet } from "./SidebarWallet";
import { AutoRuleRunner } from "./AutoRuleRunner";
import clsx from "clsx";
import { api } from "../lib/api";
import { MopaoMark } from "./ui/MopaoMark";
import { Palette, usePalette } from "./Palette";
import { AlertsPanel } from "./AlertsPanel";
import { OrderNotificationsWatcher } from "./OrderNotificationsWatcher";
import { useMarketNotices } from "../lib/market-notifications";
import { useOrderNotifications } from "../lib/order-notifications";
import { AlertsWatcher } from "./AlertsWatcher";

import { useAccount } from "wagmi";
import { Footer } from "./Footer";

const STOCK_ENABLED = false;
const NAV = [
  { to: "/", label: "Home", icon: LayoutGrid, end: true },
  { to: "/trenches", label: "Trenches", icon: Flame },
  { to: "/spot", label: "Spot", icon: ChartCandlestick },
  ...(STOCK_ENABLED ? [{ to: "/stock", label: "Stock", icon: Compass }] : []),
  { to: "/portfolio", label: "Portfolio", icon: Wallet },
  { to: "/analyst", label: "Mopao AI", icon: MessageSquareText },
];

const SIDE_GROUPS = [
  { label: "Markets", items: [
    { to: "/", label: "Home", icon: LayoutGrid, end: true },
    { to: "/trenches", label: "Trenches", icon: Flame },
  ] },
  { label: "Trade", items: [
    { to: "/spot", label: "Spot", icon: ChartCandlestick, match: (p: string) => p === "/spot" || p.startsWith("/trade/spot/") },
    ...(PERPS_PREVIEW ? [{ to: "/perps", label: "Perps", icon: TrendingUp }] : []),
    ...(STOCKS_ENABLED ? [{ to: "/stocks", label: "Stocks", icon: Landmark }] : []),
    { to: "/swap", label: "Swap", icon: ArrowLeftRight },
  ] },
  { label: "Personal", items: [
    { to: "/portfolio", label: "Portfolio", icon: Wallet },
    { to: "/analyst", label: "Mopao AI", icon: MessageSquareText },
    ...(STAKING_PREVIEW ? [{ to: "/staking", label: "Staking", icon: Coins }] : []),
  ] },
];

function SideNav({ collapsed }: { collapsed: boolean }) {
  const { pathname } = useLocation();
  return (
    <nav className="side-nav" aria-label="Main">
      {SIDE_GROUPS.map((group) => (
        <div key={group.label} className="side-nav-group">
          <div className="side-nav-label">{collapsed ? <span aria-hidden="true" /> : translateLabel(group.label)}</div>
          {group.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={"end" in item ? item.end : undefined}
              title={collapsed ? translateLabel(item.label) : undefined}
              className={({ isActive }) => clsx("side-nav-link", ("match" in item && item.match ? item.match(pathname) : isActive) && "is-active")}
            >
              <item.icon size={17} strokeWidth={1.8} aria-hidden="true" />
              <span>{translateLabel(item.label)}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
}

function Logo() {
  return (
    <NavLink to="/" aria-label="Mopao Terminal home" className="group flex shrink-0 items-center gap-2.5">
      <img src="/themes/light/logo-full.webp" alt="Mopao Terminal" className="mopao-logo-full" draggable={false} />
      <img src="/themes/dark/logo-full.webp" alt="Mopao Terminal" className="mopao-logo-full-dark" draggable={false} />
      <span className="mopao-logo-compact">
        <MopaoMark size={36} glow={false} className="transition-transform duration-300 group-hover:rotate-6" />
        <span className="mopao-logo-text"><b>Mopao</b><small>Terminal</small></span>
      </span>
    </NavLink>
  );
}

const mopaoLinks = [
  { label: "Docs", href: docsPath, icon: <BookOpen size={17} aria-hidden="true" /> },
  { label: "Telegram", href: () => "https://t.me/mopaoxyz", icon: <img src="/socials/telegram-official.svg" alt="" /> },
  { label: "X", href: () => "https://x.com/mopaoxyz", icon: <img className="community-brand-x" src="/socials/x.svg" alt="" /> },
];

function PhoneAbout() {
  const phone = usePhoneTradeLayout();
  const {language} = useLanguage();
  const [view, setView] = useState<"about" | "language" | null>(null);
  const languageView = view === "language";
  const languageButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const switchView = (next: "about" | "language") => {
    setView(next);
    requestAnimationFrame(() => (next === "about" ? languageButton : backButton).current?.focus());
  };
  return phone && <>
    <button type="button" className="mopao-phone-about-trigger" aria-label="About Mopao" aria-haspopup="dialog" aria-expanded={view !== null} onClick={() => setView("about")}>
      <Ellipsis size={20} />
    </button>
    {view && <TradePhoneDialog title={languageView ? "Language" : "About Mopao"} className="mopao-about-dialog" lockPageScroll
      mark={!languageView && <img className="mopao-about-logo" src="/mopao-landing-favicon-transparent.png" alt="" />} onClose={() => setView(null)}>
      {languageView ? <ul className="mopao-about-links">
        <li>
          <button ref={backButton} type="button" onClick={() => switchView("about")}>
            <ArrowLeft size={17} aria-hidden="true" />
            <span>About Mopao</span>
          </button>
        </li>
        {languages.map(([id, name]) => (
          <li key={id}>
            <button className="mopao-about-language-option" type="button" lang={id} aria-pressed={language === id}
              onClick={() => { setLanguage(id); switchView("about"); }}>
              <span>{name}</span>
              {language === id && <Check size={16} aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul> : <ul className="mopao-about-links">
        {mopaoLinks.map(({label, href, icon}) => (
          <li key={label}>
            <a href={href()} target="_blank" rel="noopener noreferrer" onClick={() => setView(null)}>
              <span className="mopao-about-icon">{icon}</span>
              <span>{label}</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </li>
        ))}
        <li>
          <button ref={languageButton} type="button" className="mopao-about-language-trigger" onClick={() => switchView("language")}>
            <Globe size={17} aria-hidden="true" />
            <span>Language</span>
            <span className="mopao-about-language-current">{languages.find(([id]) => id === language)?.[1]}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </li>
      </ul>}
    </TradePhoneDialog>}
  </>;
}


function poolAddressFromInput(value: string): string | null {
  const candidate = value.trim();
  if (/^0x[a-fA-F0-9]{40}$/.test(candidate)) return candidate;
  try {
    const url = new URL(candidate);
    const segments = url.pathname.split("/").filter(Boolean);
    if (url.protocol === "https:" && ["geckoterminal.com", "www.geckoterminal.com"].includes(url.hostname.toLowerCase()) && segments[0] === "robinhood" && segments[1] === "pools" && segments[2]) return decodeURIComponent(segments[2]);
  } catch { /* Normal ticker/name searches are not URLs. */ }
  return null;
}

function SearchBox() {
  const [q, setQ] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQ(q.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [q]);
  const { data } = useQuery({ queryKey: ["search", searchQ], queryFn: () => api.search(searchQ), enabled: searchQ.length >= 2 });
  const results = (data ?? []).filter((r) => r.rank).slice(0, 6);
  const poolAddress = poolAddressFromInput(q);
  const openPool = () => {
    if (!poolAddress) return false;
    nav(`/robinhood/pool/${encodeURIComponent(poolAddress)}`);
    setOpen(false);
    setQ("");
    return true;
  };

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    // "/" focuses search from anywhere, like GitHub.
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") { e.preventDefault(); inputRef.current?.focus(); }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, []);

  return (
    <div ref={box} className="relative w-[200px] xl:w-[280px]">
      <div className="control-shell glass-2 pill flex items-center gap-2 px-3.5 py-2">
        <Search size={15} className="text-ink-3" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === "Enter" && !openPool() && results[0]) { nav(`/coin/${results[0].id}`); setOpen(false); setQ(""); } }}
          placeholder="Search tokens"
          className="embedded-control w-full min-w-0 bg-transparent text-[13px] text-ink placeholder:text-ink-3 focus:outline-none"
        />
      </div>
      {open && (poolAddress || results.length > 0) && (
        <div className="glass absolute left-0 right-0 top-[calc(100%+8px)] z-30 overflow-hidden p-1.5">
          {poolAddress && (
            <button onClick={openPool} className="flex w-full items-center justify-between rounded-2xl px-3 py-2 text-left hover:bg-surface-2">
              <span className="text-[13px]">Open Robinhood pool <span className="text-ink-3">from pasted address</span></span>
              <span className="font-mono text-[10.5px] text-ink-3">{poolAddress.slice(0, 6)}…{poolAddress.slice(-4)}</span>
            </button>
          )}
          {results.map((r) => (
            <button
              key={r.id}
              onClick={() => { nav(`/coin/${r.id}`); setOpen(false); setQ(""); }}
              className="flex w-full items-center justify-between rounded-2xl px-3 py-2 text-left hover:bg-surface-2"
            >
              <span className="text-[13px]">{r.name} <span className="text-ink-3">{r.symbol}</span></span>
              <span className="font-mono text-[11px] text-ink-3">#{r.rank}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const TABS = [
  { to: "/", label: "Home", icon: LayoutGrid, end: true, center: false },
  { to: "/trenches", label: "Trenches", icon: Flame, end: false, center: false },
  ...(!STOCK_ENABLED ? [{ to: "/analyst", label: "Mopao AI", icon: MessageSquareText, end: false, center: true }] : []),
  { to: "__trade", label: "Trade", icon: ChartCandlestick, end: false, center: false },
  ...(STOCK_ENABLED ? [{ to: "/stock", label: "Stock", icon: ChartNoAxesCombined, end: false, center: false }] : []),
  { to: "/portfolio", label: "Portfolio", icon: Wallet, end: false, center: false },
  ...(STOCK_ENABLED ? [{ to: "/analyst", label: "Mopao AI", icon: MessageSquareText, end: false, center: false }] : []),
];

/**
 * Floating bottom tab bar for phones: glass, rounded, safe-area aware, with a raised
 * bright Mopao action in the centre and a sliding active indicator.
 */
function MobileTabBar({ onSearch, showAdmin }: { onSearch: () => void; showAdmin: boolean }) {
  const loc = useLocation();
  const nav = useNavigate();
  const isActive = (to: string, end: boolean) => (end ? loc.pathname === to : loc.pathname.startsWith(to));
  return (
    <div data-tour="nav-mobile" className="fixed inset-x-3 z-30 lg:hidden" style={{ bottom: "max(12px, env(safe-area-inset-bottom))" }}>
      <nav
        className="relative flex items-end justify-between rounded-[28px] border border-line px-2 pb-2 pt-2"
        style={{
          background: "var(--color-surface-glass)",
          backdropFilter: "blur(16px) saturate(120%)",
          WebkitBackdropFilter: "blur(16px) saturate(120%)",
          boxShadow: "0 1px 0 rgba(255,255,255,.9) inset, 0 16px 38px -24px rgba(79,142,176,.24)",
        }}
      >
        {(showAdmin && !STOCK_ENABLED ? [...TABS, { to: "/admin/listings", label: "Admin", icon: ShieldCheck, end: false, center: false }] : TABS).map((t) => {
          if (t.to === "__trade") return <TradeMenu key="trade" variant="mobile" />;
          if (t.center && !STOCK_ENABLED) {
            const active = isActive(t.to, false);
            return (
              <button key={t.to} onClick={() => nav(t.to)} className="relative -mt-7 flex flex-1 flex-col items-center gap-1 pb-1.5" aria-label="Open MOPAO Analyst">
                <span
                  className={clsx("flex h-14 w-14 items-center justify-center rounded-full border-[3px] border-bg transition-transform active:scale-95", active ? "bg-gold-2" : "bg-gold")}
                  style={{ boxShadow: "0 10px 30px -8px rgba(92,189,174,.38), 0 0 0 1px rgba(92,189,174,.24)" }}
                >
                  <t.icon size={22} className="text-bg" />
                </span>
                <span className={clsx("text-[10.5px] font-medium", active ? "text-gold" : "text-ink-2")}>{translateLabel(t.label)}</span>
              </button>
            );
          }
          const search = t.to === "__search";
          const active = !search && isActive(t.to, t.end);
          return (
            <button key={t.to} onClick={() => (search ? onSearch() : nav(t.to))} className="relative flex min-w-0 flex-1 flex-col items-center gap-1 py-2" aria-label={translateLabel(t.label)}>
              {active && (
                <motion.span layoutId="tab-pill" className="absolute inset-x-0.5 top-0 h-full rounded-2xl bg-gold-dim" transition={{ type: "spring", stiffness: 400, damping: 32 }} />
              )}
              <t.icon size={20} className={clsx("relative", active || (STOCK_ENABLED && t.to === "/analyst") ? "text-gold" : "text-ink-2")} fill={active && t.label === "Watchlist" ? "currentColor" : "none"} />
              <span className={clsx("relative text-[9px] font-medium leading-tight", active || (STOCK_ENABLED && t.to === "/analyst") ? "text-gold" : "text-ink-2")}>{translateLabel(t.label)}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export function Shell() {
 useLanguage();
  const [sidebarCollapsed,setSidebarCollapsed]=useState(()=>{try{return localStorage.getItem("mopao-sidebar-collapsed")==="true";}catch{return false;}});
  const [portfolioSidebarOpen,setPortfolioSidebarOpen]=useState(false);
  const togglePortfolioSidebar=()=>{setPortfolioSidebarOpen(value=>!value);setSidebarCollapsed(value=>{try{localStorage.setItem("mopao-sidebar-collapsed",String(!value));}catch{}return !value;});};
  const toggleSidebar=()=>setSidebarCollapsed(value=>{try{localStorage.setItem("mopao-sidebar-collapsed",String(!value));}catch{}return !value;});
  useEffect(() => { try { localStorage.removeItem("mopao.openrouterKey"); } catch { /* storage may be unavailable */ } }, []);
  const palette = usePalette();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [seenListingAt, setSeenListingAt] = useState<string | null>(() => {
    try { return localStorage.getItem("mopao.listing-alerts-seen-at"); } catch { return null; }
  });
  const { data: mopaoListings } = useQuery({ queryKey: ["mopao-listings"], queryFn: api.mopaoListings, staleTime: 30_000, refetchInterval: 60_000 });
  const adminListings = mopaoListings?.listings ?? [];
  const unseenListings = adminListings.filter((listing) => !seenListingAt || Date.parse(listing.listedAt) > Date.parse(seenListingAt));
  const latestListingAt = adminListings.reduce((latest, listing) => listing.listedAt > latest ? listing.listedAt : latest, "");
  const markListingAlertsSeen = useCallback(() => {
    if (!latestListingAt) return;
    try { localStorage.setItem("mopao.listing-alerts-seen-at", latestListingAt); } catch { /* Storage can be unavailable. */ }
    setSeenListingAt(latestListingAt);
  }, [latestListingAt]);
  useEffect(() => {
    if (!adminListings.length) return;
    const newest = [...adminListings].sort((a, b) => Date.parse(b.listedAt) - Date.parse(a.listedAt))[0];
    if (!newest) return;
    // First visit establishes a baseline; only listings added after that can notify.
    if (seenListingAt === null) {
      try { localStorage.setItem("mopao.listing-alerts-seen-at", newest.listedAt); } catch { /* Storage can be unavailable. */ }
      setSeenListingAt(newest.listedAt);
      return;
    }
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const newerListings = adminListings.filter((listing) => Date.parse(listing.listedAt) > Date.parse(seenListingAt));
    if (!newerListings.length) return;
    const newestUnnotified = newerListings.sort((a, b) => Date.parse(b.listedAt) - Date.parse(a.listedAt))[0];
    try {
      const lastNotified = localStorage.getItem("mopao.listing-alerts-notified-at") ?? "";
      if (Date.parse(newestUnnotified.listedAt) <= Date.parse(lastNotified)) return;
      new Notification("New Mopao Listed token", { body: `${newestUnnotified.name} (${newestUnnotified.symbol}) has been listed on Mopao Terminal.`, icon: "/mopao-mascot.png" });
      localStorage.setItem("mopao.listing-alerts-notified-at", newestUnnotified.listedAt);
    } catch { /* Browser notifications can be unavailable in private browsing. */ }
  }, [adminListings, seenListingAt]);
  const account = useAccount();
  const orderNotifications = useOrderNotifications(account.address);
  const marketNotices=useMarketNotices();
  useEffect(() => { const open = () => setAlertsOpen(true); window.addEventListener("mopao-open-notifications",open); return () => window.removeEventListener("mopao-open-notifications",open); }, []);
  const { data: adminConfig } = useQuery({ queryKey: ["mopao-admin-status"], queryFn: api.mopaoAdminStatus, staleTime: 60_000 });
  const showAdmin = Boolean(account.address && adminConfig?.adminAddress && account.address.toLowerCase() === adminConfig.adminAddress.toLowerCase());
  const armed = unseenListings.length + orderNotifications.unread + marketNotices.unread;
  const loc = useLocation();
  // On phones the Analyst takes over the whole screen: no global header, the tab bar becomes the composer.
  const analyst = loc.pathname.startsWith("/analyst");
  return (
    <div data-portfolio-sidebar={portfolioSidebarOpen?"open":"closed"} data-sidebar={sidebarCollapsed?"collapsed":"expanded"} data-route={loc.pathname === "/stocks" ? "/spot" : loc.pathname} className={clsx("mopao-app mx-auto flex min-h-full w-full max-w-[1440px] flex-col overflow-x-clip px-4 pt-4 sm:px-6 lg:px-8", analyst ? "pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-6" : "pb-[calc(112px+env(safe-area-inset-bottom))] md:pb-8")}>
      <Palette open={palette.open} onClose={() => palette.setOpen(false)} />
      <AlertsPanel open={alertsOpen} onClose={() => setAlertsOpen(false)} listings={adminListings} unseenListingAddresses={new Set(unseenListings.map((listing) => listing.tokenAddress.toLowerCase()))} />
      <AlertsWatcher />
      <OrderNotificationsWatcher />
      <AutoRuleRunner />
      <DexPaidAlerts />
      <TerminalNavigation />
      <header className={clsx("site-header -mx-4 mb-6 min-w-0 items-center gap-3 border-b border-line px-4 py-3 sm:-mx-6 sm:gap-4 sm:px-6 lg:-mx-8 lg:px-8", analyst ? "hidden lg:flex" : "flex")}>
        <Logo />
        <nav data-tour="nav" className="glass-2 pill mx-auto hidden shrink-0 items-center gap-0.5 p-1 lg:flex">
          {NAV.filter(n=>n.to!=="/spot").map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                clsx("pill px-2.5 py-2 text-[12px] font-medium transition-colors xl:px-3.5 xl:text-[13px]", isActive ? "bg-gold-dim text-gold" : "text-ink-2 hover:text-ink")
              }
            >
              {translateLabel(n.label)}
            </NavLink>
          ))}
          <TradeMenu variant="top" />
          {showAdmin && <NavLink to="/admin/listings" className={({ isActive }) => clsx("pill inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium transition-colors", isActive ? "bg-gold-dim text-gold" : "text-ink-2 hover:text-ink")}><ShieldCheck size={13} /> Admin</NavLink>}
        </nav>
        <div className="mopao-top-tools ml-auto flex min-w-0 items-center gap-3">
          <div className="mopao-header-search hidden sm:block"><SearchBox /></div>
          <button onClick={() => palette.setOpen(true)} className="mopao-header-search glass-2 flex h-10 w-10 items-center justify-center rounded-full text-ink-2 sm:hidden" aria-label="Search">
            <Search size={17} />
          </button>
          <ThemeToggle compact />
          <div className="mopao-alert-mobile-host" />
          <PhoneAbout />
          <button onClick={() => { markListingAlertsSeen(); setAlertsOpen(true); }} className="mopao-legacy-notifications glass-2 relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink sm:h-9 sm:w-9" aria-label="Notifications" title="Notifications">
            <Bell size={16} />
            {armed > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 font-mono text-[9.5px] font-semibold text-bg">{armed}</span>}
          </button>
          <details className="mopao-profile">
            <summary aria-label="Mopao links">Links</summary>
            <div className="mopao-profile-menu">
              <a href={docsPath()} target="_blank" rel="noopener noreferrer"><BookOpen size={15}/> Docs</a>
              <a href="https://t.me/mopaoxyz" target="_blank" rel="noopener noreferrer"><img src="/socials/telegram-official.svg" width="15" height="15" alt=""/> Telegram</a>
              <a href="https://x.com/mopaoxyz" target="_blank" rel="noopener noreferrer"><img src="/socials/x.svg" width="15" height="15" alt=""/> X</a>
            </div>
          </details>
        </div>
      </header>
      <aside className="mopao-side glass" aria-label="Workspace navigation"><button className="mopao-sidebar-toggle" onClick={toggleSidebar} title={sidebarCollapsed?"Expand sidebar":"Collapse sidebar"} aria-label={sidebarCollapsed?"Expand sidebar":"Collapse sidebar"} aria-expanded={!sidebarCollapsed}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>{sidebarCollapsed?<path d="m13 9 3 3-3 3"/>:<path d="m17 9-3 3 3 3"/>}</svg></button>
        <Logo />
        <SideNav collapsed={sidebarCollapsed} />
        {!sidebarCollapsed && <SidebarWallet />}
        <ThemeToggle />
      </aside>
      <main className="page-canvas flex-1">
        <RouteAtmosphere route={loc.pathname} />
        <KeyHealthBanner />
        <CrashGuard resetKey={loc.pathname}><Suspense fallback={<div className="page-loading" role="status" aria-label="Loading page" />}><Outlet context={{portfolioSidebarOpen,togglePortfolioSidebar}} /></Suspense></CrashGuard>
      </main>
      {!analyst && <NavLink to="/analyst" data-tour="ask" className="mopao-ask-float"><MopaoMark size={38} glow={false} /><span>Ask Mopao</span><span aria-hidden="true">↗</span></NavLink>}
      {!analyst && <Footer />}
      {!analyst && <MobileTabBar onSearch={() => palette.setOpen(true)} showAdmin={showAdmin} />}
    </div>
  );
}

/** Route-specific depth cues stay behind the interface so each workspace has a quiet identity. */
function RouteAtmosphere({ route }: { route: string }) {
  if (route === "/robinhood") return <div className="route-motif route-motif--market" aria-hidden="true"><i /><i /><i /><i /></div>;
  if (route === "/watchlist" || route === "/portfolio") return <div className="route-motif route-motif--portfolio" aria-hidden="true"><i /><i /><i /></div>;
  if (route === "/analyst") return <div className="route-motif route-motif--analyst" aria-hidden="true"><i /><i /><i /></div>;
  return null;
}

/**
 * Shown only when OpenRouter has rejected the site's shared key. Says plainly what still
 * works and how to keep asking, instead of letting answers fail one by one.
 */
function KeyHealthBanner() {
  const { data } = useQuery({ queryKey: ["keys"], queryFn: api.keys, staleTime: 60_000, refetchInterval: 5 * 60_000 });
  if (!data?.serverKey || data.serverKeyHealthy !== false) return null;
  return (
    <div role="status" className="mb-4 flex flex-col gap-2.5 rounded-2xl border border-down/30 bg-down-dim px-4 py-3 text-[12.5px] sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5 text-ink-2">
        <TriangleAlert size={15} className="mt-0.5 shrink-0 text-down" />
        <span>
          <span className="font-medium text-ink">The analyst is temporarily unavailable.</span> Market data, stories and the brief still work.{" "}
          MOPAO is reconnecting the server AI service. No personal key is needed.
        </span>
      </div>
    </div>
  );
}
