import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CHAIN_META } from "../lib/chains";
import { CHAINS, DOCS_URL, SOCIALS, addressOf, age, column, num, usd, useCatalog, useFeed, type FeedToken } from "./landing-shared";
import { FEATURES, INTEGRATIONS, PartnerLogo, ArrowIcon, EnterApp } from "./landing-shared";
import { LiveProduct } from "./LandingProduct";
import { docsPath, isLandingHost } from "../lib/site";
import "./landing-cream.css";

/* Landing page (mopao.xyz, previewed at /welcome on the app host): the Light brand theme of the app (cream bao, warm orange).
   The hero shows the real Trenches page in Light; the "just launched" strip is the live Trenches feed. Nothing is invented. */

const THEME = "/themes/light";

/** Feature icon: the cream 3D icon, or the line icon when the file is missing. */
function FeatureIcon({ k, icon }: { k: string; icon: ReactNode }) {
  const [missing, setMissing] = useState(false);
  return (
    <span className="cr-feature-icon">
      {!missing ? <img src={`${THEME}/icon-${k}.webp`} alt="" onError={() => setMissing(true)} /> : icon}
    </span>
  );
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(id); }, [ms]);
  return now;
}

/** Paste the official contract here at launch. While empty, the landing shows nothing. */
const MOPAO_CA: string = '0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096';

/** The official $MOPAO contract: one quiet line under the buttons, copied with a click. */
function TokenAddress() {
  const [copied, setCopied] = useState(false);
  if (!MOPAO_CA) return null;
  const copy = () => navigator.clipboard.writeText(MOPAO_CA).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => {});
  return <button type="button" className="cr-ca" onClick={copy} title={MOPAO_CA} aria-label={`Copy the official $MOPAO contract on Robinhood Chain, ${MOPAO_CA}`}>
    <img src={CHAIN_META['4663'].logo} alt="" />
    <b>$MOPAO</b>
    <code className="cr-ca-full">{MOPAO_CA}</code>
    <code className="cr-ca-short">{MOPAO_CA.slice(0, 8)}…{MOPAO_CA.slice(-6)}</code>
    <span aria-live="polite">{copied
      ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
      : <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M15 5.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.500v6A2.5 2.5 0 0 0 5.500 15" /></svg>}
      <i>{copied ? 'Copied' : 'Copy'}</i></span>
  </button>;
}

/** One freshly launched token from the live feed. */
function LaunchChip({ token, now }: { token: FeedToken; now: number }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null; // a launch without a working logo stays in the app, not on the landing
  const mc = usd(num(token.market?.marketCapUsd));
  const created = age(num(token.createdTimestamp), now);
  const chain = CHAIN_META[token.chainIndex];
  return (
    <div className="cr-chip" data-key={`${token.chainIndex}-${token.tokenAddress || token.tokenContractAddress}`}>
      <span className="cr-chip-avatar">
        <img src={token.logoUrl} alt="" onError={() => setBroken(true)} />
        {chain && <img className="cr-chip-chain" src={chain.logo} alt={chain.name} />}
      </span>
      <span className="cr-chip-text">
        <b>{token.symbol}</b>
        <small>{[created, mc && `MC ${mc}`].filter(Boolean).join(" · ") || "New"}</small>
      </span>
    </div>
  );
}

function LiveLaunches() {
  const { lists, loading } = useFeed();
  const now = useNow();
  const latest = column(lists, "NEW", 30);
  const keyOf = (t: FeedToken) => `${t.chainIndex}-${t.tokenAddress || t.tokenContractAddress}`;
  // Dozens of tokens launch every few seconds across the chains; showing every refresh at once would make the strip flash.
  // Instead the strip starts with the newest 12 and then takes in one unseen, newer launch every 1.4s, like a ticker.
  const latestRef = useRef(latest);
  latestRef.current = latest;
  // The strip keeps its own copy of each token: launches leave the feed's top 30 within seconds, and a chip should not vanish then.
  const [shown, setShown] = useState<FeedToken[]>([]);
  useEffect(() => {
    if (!shown.length && latest.length) setShown(latest.slice(0, 12));
  }, [latest.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = window.setInterval(() => setShown(prev => {
      if (!prev.length) return prev;
      const newestShown = Math.max(...prev.map(t => num(t.createdTimestamp) ?? 0));
      const seen = new Set(prev.map(keyOf));
      const symbols = new Set(prev.map(t => t.symbol?.toLowerCase()));
      const next = latestRef.current
        .filter(t => !seen.has(keyOf(t)) && !symbols.has(t.symbol?.toLowerCase()) && (num(t.createdTimestamp) ?? 0) >= newestShown)
        .sort((a, b) => (num(a.createdTimestamp) ?? 0) - (num(b.createdTimestamp) ?? 0))[0];
      return next ? [next, ...prev].slice(0, 12) : prev;
    }), 1400);
    return () => window.clearInterval(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const byKey = new Map(latest.map(t => [keyOf(t), t]));
  const tokens = shown.map(t => byKey.get(keyOf(t)) ?? t); // fresher numbers when the feed still has the token
  const keys = tokens.map(keyOf).join("|");
  const rowRef = useRef<HTMLDivElement>(null);
  const positions = useRef<Map<string, number> | null>(null);
  const firstSeen = useRef(0);
  // New launches slide in from the left with a short orange flash; the chips already shown glide to their new place (FLIP).
  // The first load only records positions, so the whole strip does not flash at once.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const next = new Map<string, number>();
    row.querySelectorAll<HTMLElement>("[data-key]").forEach(el => {
      const key = el.dataset.key!, x = el.offsetLeft;
      next.set(key, x);
      // The five chains answer one after another on load: let that first wave settle (3s) before animating arrivals.
      if (!positions.current || Date.now() - firstSeen.current < 3000) return;
      const prev = positions.current.get(key);
      if (prev === undefined) { el.classList.remove("is-new"); void el.offsetWidth; el.classList.add("is-new"); }
      else if (prev !== x && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        el.animate([{ transform: `translateX(${prev - x}px)` }, { transform: "none" }], { duration: 480, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
    });
    if (next.size && !firstSeen.current) firstSeen.current = Date.now();
    if (next.size) positions.current = next; // stay "first load" until the feed has arrived
  }, [keys]);
  return (
    <div className="cr-live" aria-label="Just launched, live from the Trenches feed">
      <span className="cr-live-label"><i aria-hidden="true" />Just Launched</span>
      <div className="cr-live-row" ref={rowRef}>
        {tokens.length ? tokens.map(t => <LaunchChip key={keyOf(t)} token={t} now={now} />)
          : <span className="cr-live-empty">{loading ? "Loading the live feed…" : "Live feed unavailable right now"}</span>}
      </div>
    </div>
  );
}

/** Chain logos plus real stats: chains, launchpads in the Trenches catalog, tokens in the live feed now.
    A number that is not loaded yet is left out rather than guessed. */
function ProofStats() {
  const catalog = useCatalog();
  const { lists } = useFeed();
  const live = new Set(CHAINS.flatMap(c => Object.values(lists[c] ?? {}).flatMap(items => (items ?? []).map(t => `${t.chainIndex}:${addressOf(t)}`)))).size;
  return (
    <div className="cr-stats" id="chains">
      <span className="cr-chain-tiles">{CHAINS.map(c => <span key={c} title={CHAIN_META[c].name}><img src={CHAIN_META[c].logo} alt={CHAIN_META[c].name} /></span>)}</span>
      <span className="cr-stat" title={CHAINS.map(c => CHAIN_META[c].name).join(", ")}><b>{CHAINS.length}</b><small>Chains</small></span>
      {catalog && catalog.total > 0 && <span className="cr-stat"><b>{catalog.total}</b><small>Launchpads</small></span>}
      {live > 0 && <span className="cr-stat"><b>{live.toLocaleString("en-US")}</b><small>Tokens Tracked</small></span>}
    </div>
  );
}

/** One-line feature descriptions for the cream cards. */
const SHORT: Record<string, string> = {
  trenches: "Real-Time Token Discovery",
  spot: "Risk Checks & Limit Orders",
  perps: "Long Or Short, Up To 50x",
  portfolio: "Onchain Portfolio Tracking",
  ai: "Ask About Any Token",
  bridge: "Swap Any Token Across Chains",
};

/** Small floating callouts around the product card. */
const CALLOUTS = [
  { k: "trenches", cls: "cr-call--a", title: "Live Launches", text: "Be the first to trade new tokens" },
  { k: "spot", cls: "cr-call--b", title: "Trade", text: "Fast swaps on every chain" },
  { k: "portfolio", cls: "cr-call--c", title: "Portfolio", text: "Track your on-chain assets" },
];

/** Hero mascot: the goggles bao (bao-goggles.webp) when present, the plain cream bao otherwise. */
function Mascot() {
  const [src, setSrc] = useState(`${THEME}/bao-goggles.webp`);
  return <img className="cr-mascot" src={src} alt="" draggable={false} onError={() => setSrc(`${THEME}/bao-hero.webp`)} />;
}

/** Docs link: the in-repo docs (/docs), or VITE_MOPAO_DOCS_URL when it is set (e.g. a docs subdomain). */
function DocsLink({ page = "", children = "Docs", className }: { page?: string; children?: ReactNode; className?: string }) {
  if (DOCS_URL) return <a href={page ? `${DOCS_URL.replace(/\/+$/, "")}/${page}` : DOCS_URL} className={className}>{children}</a>;
  return <Link to={docsPath(page)} className={className}>{children}</Link>;
}

export default function LandingCream() {
  useEffect(() => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const previousFavicon = favicon?.getAttribute("href");
    if (favicon) favicon.href = "/mopao-landing-favicon-transparent.png?v=2";
    return () => {
      if (favicon && previousFavicon) favicon.href = previousFavicon;
    };
  }, []);

  return (
    <div className="cr">
      <div className="cr-bg" aria-hidden="true"><img src={`${THEME}/bg-landing.webp`} alt="" /></div>

      <header className="cr-nav">
        <Link to={isLandingHost() ? "/" : "/welcome"} className="cr-brand" aria-label="Mopao Terminal"><img src={`${THEME}/logo-full.webp`} alt="Mopao Terminal" /></Link>
        <nav className="cr-links" aria-label="Main">
          <DocsLink />
          <DocsLink page="tokenomics">Tokenomics</DocsLink>
          <DocsLink page="roadmap">Roadmap</DocsLink>
        </nav>
        <div className="cr-nav-actions">
          {SOCIALS.map(s => <a key={s.label} href={s.href} target="_blank" rel="noreferrer" aria-label={`Mopao on ${s.label}`} className="cr-round"><img src={s.icon} alt="" /></a>)}
          <EnterApp className="cr-btn cr-btn--sm">Launch App</EnterApp>
        </div>
      </header>

      <main className="cr-hero" id="top">
        <div className="cr-copy">
          <span className="cr-eyebrow"><i aria-hidden="true" />Multichain Trading Terminal</span>
          <h1>Every new launch, <em>served hot.</em></h1>
          <p>Find, check and trade fresh tokens across chains. Live launches, onchain trades and holders, risk checks and an AI assistant, all in one terminal.</p>
          <div className="cr-cta">
            <EnterApp className="cr-btn">Launch App</EnterApp>
            <DocsLink className="cr-btn cr-btn--ghost">
              <span>Learn More</span><ArrowIcon />
            </DocsLink>
          </div>
          <TokenAddress />
          <ProofStats />
        </div>
        <div className="cr-visual">
          <span className="cr-glow" aria-hidden="true" />
          <LiveProduct />
          {CALLOUTS.map(c => (
            <span key={c.k} className={`cr-call ${c.cls}`} aria-hidden="true">
              <img src={`${THEME}/icon-${c.k}.webp`} alt="" />
              <span><b>{c.title}</b><small>{c.text}</small></span>
            </span>
          ))}
          <span className="cr-spark" aria-hidden="true"><i /><i /><i /></span>
          <Mascot />
        </div>
      </main>

      <LiveLaunches />

      <section className="cr-features" id="features" aria-label="Features">
        {FEATURES.map(f => (
          <div key={f.key} className="cr-feature cr-feature--inactive" aria-disabled="true">
            <FeatureIcon k={f.key} icon={f.icon} />
            <span><b>{f.title}</b><small>{SHORT[f.key] ?? f.text}</small></span>
          </div>
        ))}
      </section>

      <section className="cr-partners" id="integrations" aria-label="Integrated with">
        <span className="cr-partners-title">Integrated With</span>
        <div className="cr-marquee">
          <div className="cr-marquee-row">
            {[...INTEGRATIONS, ...INTEGRATIONS].map((p, i) => (
              <span key={`${p.name}-${i}`} className="cr-logo" aria-hidden={i >= INTEGRATIONS.length}>
                <PartnerLogo name={p.name} slug={p.slug} logo={p.logo} />{p.name}
              </span>
            ))}
          </div>
        </div>
      </section>

      <footer className="cr-foot">
        <span>© {new Date().getFullYear()} Mopao Terminal</span>
        <span className="cr-foot-links">
          {SOCIALS.map(s => <a key={s.label} href={s.href} target="_blank" rel="noreferrer">{s.label}</a>)}
          <DocsLink />
          <DocsLink page="terms">Terms</DocsLink>
          <DocsLink page="privacy">Privacy</DocsLink>
        </span>
      </footer>
    </div>
  );
}
