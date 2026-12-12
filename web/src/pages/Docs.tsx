/* Mopao docs (/docs on every host, / on a docs subdomain). Text: web/src/docs/content/*.md, page list: web/src/docs/pages.ts. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { DOC_GROUPS, docPages, findDoc, type DocLang } from "../docs/pages";
import { setLanguage, useLanguage } from "../lib/language";
import { DocBlocks } from "../docs/markdown";
import { docsPath, landingHref } from "../lib/site";
import { SOCIALS, GatedLink } from "./landing-shared";
import "./docs.css";

const THEME = "/themes/light";

type Hit = { slug: string; title: string; heading?: string; id?: string };

function search(query: string, lang: DocLang): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Hit[] = [];
  for (const page of docPages(lang)) {
    if (page.title.toLowerCase().includes(q)) hits.push({ slug: page.slug, title: page.title });
    for (const h of page.headings) if (h.text.toLowerCase().includes(q)) hits.push({ slug: page.slug, title: page.title, heading: h.text, id: h.id });
  }
  return hits.slice(0, 8);
}

function Search({ onPick }: { onPick: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { language } = useLanguage();
  const lang: DocLang = language === "zh" ? "zh" : "en";
  const hits = useMemo(() => search(query, lang), [query, lang]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "/" && !/input|textarea/i.test(target.tagName)) { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const go = (hit: Hit) => {
    navigate(docsPath(hit.slug) + (hit.id ? `#${hit.id}` : ""));
    setQuery(""); setOpen(false); input.current?.blur(); onPick();
  };

  return (
    <div className="dc-search" role="search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input
        ref={input} type="search" value={query} placeholder="Search docs" aria-label="Search docs"
        onChange={e => { setQuery(e.target.value); setActive(0); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={e => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, hits.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && hits[active]) go(hits[active]);
          if (e.key === "Escape") { setQuery(""); input.current?.blur(); }
        }}
      />
      <kbd aria-hidden="true">/</kbd>
      {open && query.trim() && (
        <div className="dc-search-results" role="listbox">
          {hits.length ? hits.map((h, i) => (
            <button key={`${h.slug}-${h.id ?? ""}`} type="button" role="option" aria-selected={i === active} onMouseDown={e => e.preventDefault()} onClick={() => go(h)}>
              <b>{h.heading ?? h.title}</b>{h.heading && <small>{h.title}</small>}
            </button>
          )) : <p>No results for “{query.trim()}”</p>}
        </div>
      )}
    </div>
  );
}

/** Banner drawn in code, same layout as the image banners (label pill, title, underline, art on the right).
    Used for pages that have no banner-<slug>.webp yet. */
function CodedBanner({ group, title, image }: { group: string; title: string; image: string }) {
  const words = title.split(" ");
  const lead = words.length > 1 ? words.slice(0, -1).join(" ") : "";
  const key = words[words.length - 1];
  return (
    <header className="dc-cb">
      <svg className="dc-cb-waves" viewBox="0 0 1440 433" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="dc-cb-w1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffc58f" /><stop offset="1" stopColor="#f58a2e" /></linearGradient>
          <linearGradient id="dc-cb-w2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe0c2" /><stop offset="1" stopColor="#ffb877" /></linearGradient>
        </defs>
        <circle cx="560" cy="-20" r="120" fill="#ffd9b3" opacity=".55" />
        <path d="M0 330 C 220 270 420 380 700 330 S 1180 250 1440 300 V433 H0 Z" fill="url(#dc-cb-w2)" opacity=".8" />
        <path d="M0 375 C 260 330 470 420 760 380 S 1200 320 1440 360 V433 H0 Z" fill="url(#dc-cb-w1)" />
        <path d="M0 375 C 260 330 470 420 760 380 S 1200 320 1440 360" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="3" />
      </svg>
      <div className="dc-cb-copy">
        <span className="dc-cb-pill">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.5" /><path d="m5.6 5.6 3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9" /></svg>
          {group}
        </span>
        <h1>{lead && <>{lead} </>}<em className={lead ? undefined : "is-solo"}>{key}</em></h1>
        <svg className="dc-cb-line" viewBox="0 0 300 24" aria-hidden="true"><path d="M6 18 C 90 4 210 2 294 10" /></svg>
      </div>
      <span className="dc-cb-spark" aria-hidden="true"><i /><i /><i /></span>
      <img className="dc-cb-art" src={image} alt="" />
    </header>
  );
}

function SmartLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return href.startsWith("http") ? <a href={href} className={className}>{children}</a> : <Link to={href} className={className}>{children}</Link>;
}

export default function Docs() {
  const { slug } = useParams();
  const { hash } = useLocation();
  const [menu, setMenu] = useState(false);
  // Docs come in English and Chinese: the Chinese UI language shows the Chinese edition (English where a page has none).
  const { language } = useLanguage();
  const lang: DocLang = language === "zh" ? "zh" : "en";
  const pages = docPages(lang);
  const page = findDoc(slug, lang);
  const index = page ? pages.indexOf(page) : -1;
  const prev = pages[index - 1];
  const next = pages[index + 1];

  // A shared link can pick the edition: /docs?lang=zh or ?lang=en.
  const { search: query } = useLocation();
  useEffect(() => {
    const wanted = new URLSearchParams(query).get("lang");
    if (wanted === "zh" || wanted === "en") setLanguage(wanted);
  }, [query]);

  useEffect(() => {
    if (!page) return;
    document.title = `${page.title} · Mopao Docs`;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const previousFavicon = favicon?.getAttribute("href");
    if (favicon) favicon.href = "/mopao-docs-favicon.png?v=2";
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" });
    else window.scrollTo(0, 0);
    return () => {
      if (favicon && previousFavicon) favicon.href = previousFavicon;
    };
  }, [page, hash]);

  useEffect(() => { document.body.style.overflow = menu ? "hidden" : ""; return () => { document.body.style.overflow = ""; }; }, [menu]);

  if (!page) return <Navigate to={docsPath()} replace />;

  return (
    <div className="dc">
      <div className="dc-bg" aria-hidden="true"><img src={`${THEME}/bg-landing.webp`} alt="" /></div>

      <header className="dc-top">
        <button type="button" className="dc-menu" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} onClick={() => setMenu(m => !m)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{menu ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}</svg>
        </button>
        <SmartLink href={landingHref()} className="dc-brand"><img src={`${THEME}/logo-full.webp`} alt="Mopao Terminal" /><span>Docs</span></SmartLink>
        <Search onPick={() => setMenu(false)} />
        <button type="button" className="dc-lang" translate="no" aria-label={lang === "zh" ? "Switch to English" : "切换到中文"} onClick={() => setLanguage(lang === "zh" ? "en" : "zh")}>{lang === "zh" ? "EN" : "中文"}</button>
        <nav className="dc-top-links" aria-label="Links">
          <a href="https://x.com/mopaoxyz" target="_blank" rel="noreferrer">Community</a>
          <a href="https://github.com/mopaoxyz/Mopao-Terminal" target="_blank" rel="noreferrer">GitHub</a>
          <GatedLink to="/trenches" className="dc-btn">Enter App</GatedLink>
        </nav>
      </header>

      <div className="dc-layout">
        {menu && <div className="dc-scrim" onClick={() => setMenu(false)} aria-hidden="true" />}
        <aside className={"dc-side" + (menu ? " is-open" : "")} aria-label="Docs pages">
          {DOC_GROUPS.map(group => (
            <div key={group} className="dc-side-group">
              <span>{group}</span>
              {pages.filter(p => p.group === group).map(p => (
                <Link key={p.slug} to={docsPath(p.slug)} className={p.slug === page.slug ? "is-active" : undefined} aria-current={p.slug === page.slug ? "page" : undefined} onClick={() => setMenu(false)}>
                  {p.icon ? <img src={`${THEME}/${p.icon}.webp`} alt="" /> : <i aria-hidden="true" />}
                  {p.title}
                </Link>
              ))}
            </div>
          ))}
          <GatedLink to="/trenches" className="dc-btn dc-side-app">Enter App</GatedLink>
          <div className="dc-side-foot">
            <a href="https://t.me/mopaoxyz" target="_blank" rel="noreferrer">Telegram</a>
            <a href={SOCIALS[0].href} target="_blank" rel="noreferrer">X</a>
          </div>
        </aside>

        <main className="dc-main">
          <article className="dc-article">
            {page.banner && lang === "en" ? ( /* banner images carry English titles */
              <header className="dc-banner">
                <img src={`${THEME}/banner-${page.slug}.webp`} alt="" width={1440} height={433} />
                <h1 className="dc-sr">{page.title}</h1>
              </header>
            ) : (
              <CodedBanner group={page.group} title={page.title} image={`${THEME}/${page.icon ?? "bao-docs"}.webp`} />
            )}
            <DocBlocks blocks={page.blocks} />
            <nav className="dc-pager" aria-label="More pages">
              {prev ? <Link to={docsPath(prev.slug)}><small>Previous</small><b>{prev.title}</b></Link> : <span />}
              {next ? <Link to={docsPath(next.slug)} className="is-next"><small>Next</small><b>{next.title}</b></Link> : <span />}
            </nav>
          </article>
          {page.headings.length > 1 && (
            <nav className="dc-toc" aria-label="On this page">
              <span>On This Page</span>
              {page.headings.filter(h => h.level === 2).map(h => <a key={h.id} href={`#${h.id}`} className={hash === `#${h.id}` ? "is-active" : undefined}>{h.text}</a>)}
            </nav>
          )}
        </main>
      </div>
    </div>
  );
}
