/* Docs page list. Text lives in ./content/<slug>.md (first "# " line is the page title).
   To add a page: create the .md file and add an entry here. Order here = sidebar order. */
import { parseMarkdown, plain, type DocBlock } from "./markdown";

const files = import.meta.glob("./content/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
// Chinese edition: ./content/zh/<slug>.md (same slugs). A page without a translation falls back to English.
const zhFiles = import.meta.glob("./content/zh/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
export type DocLang = "en" | "zh";

/** banner: true shows public/themes/light/banner-<slug>.webp (1440x433, title drawn in the image) instead of the text header. */
type Entry = { slug: string; group: string; icon?: string; banner?: boolean };

const ENTRIES: Entry[] = [
  { slug: "about", banner: true, group: "Welcome", icon: "bao-about" },
  { slug: "getting-started", banner: true, group: "Welcome", icon: "bao-start" },
  { slug: "official-links", banner: true, icon: "bao-links", group: "Welcome" },
  { slug: "tokenomics", banner: true, group: "Welcome", icon: "bao-coin" },
  { slug: "roadmap", banner: true, group: "Welcome", icon: "bao-map" },
  { slug: "create-account", banner: true, icon: "icon-account", group: "Account" },
  { slug: "trading-wallets", banner: true, icon: "icon-wallet", group: "Account" },
  { slug: "export-wallet", banner: true, icon: "icon-export", group: "Account" },
  { slug: "deposit", banner: true, group: "Assets", icon: "icon-deposit" },
  { slug: "withdraw", banner: true, group: "Assets", icon: "icon-withdraw" },
  { slug: "reclaim-sol", banner: true, icon: "icon-reclaim", group: "Assets" },
  { slug: "how-to-trade", banner: true, group: "Trading", icon: "icon-trade" },
  { slug: "quick-buy", banner: true, group: "Trading", icon: "icon-quickbuy" },
  { slug: "trade-settings", banner: true, icon: "icon-settings", group: "Trading" },
  { slug: "limit-orders", banner: true, group: "Trading", icon: "icon-limit" },
  { slug: "fees", banner: true, icon: "icon-fees", group: "Trading" },
  { slug: "trenches", banner: true, group: "Products", icon: "icon-trenches" },
  { slug: "spot", banner: true, group: "Products", icon: "icon-spot" },
  { slug: "perps", group: "Products", icon: "icon-trade" },
  { slug: "stocks", group: "Products", icon: "icon-spot" },
  { slug: "portfolio", banner: true, group: "Products", icon: "icon-portfolio" },
  { slug: "mopao-ai", banner: true, group: "Products", icon: "icon-ai" },
  { slug: "bridge", banner: true, group: "Products", icon: "icon-bridge" },
  { slug: "staking", group: "Products", icon: "bao-coin" },
  { slug: "list-your-token", group: "Products", icon: "bao-links" },
  { slug: "risk-checks", banner: true, group: "Security", icon: "icon-risk" },
  { slug: "security", banner: true, group: "Security", icon: "icon-security" },
  { slug: "troubleshooting", group: "Help", icon: "bao-sad" },
  { slug: "faq", group: "Help", icon: "icon-faq" },
  { slug: "terms", group: "Legal" },
  { slug: "privacy", group: "Legal" },
];

export type DocHeading = { id: string; text: string; level: 2 | 3 };
export type DocPage = Entry & { title: string; blocks: DocBlock[]; headings: DocHeading[]; summary: string };

const build = (lang: DocLang): DocPage[] => ENTRIES.map(entry => {
  const source = (lang === "zh" ? zhFiles[`./content/zh/${entry.slug}.md`] : undefined) ?? files[`./content/${entry.slug}.md`] ?? `# ${entry.slug}

Text coming soon.`;
  const { title, blocks } = parseMarkdown(source);
  const headings = blocks.flatMap(b => (b.type === "h2" || b.type === "h3" ? [{ id: b.id, text: b.text, level: b.type === "h2" ? 2 : 3 } as DocHeading] : []));
  const first = blocks.find(b => b.type === "p");
  return { ...entry, title: title || entry.slug, blocks, headings, summary: first?.type === "p" ? plain(first.text) : "" };
});
const built: Partial<Record<DocLang, DocPage[]>> = {};
/** Pages in the reader's language (Chinese UI -> Chinese docs, anything else -> English). */
export const docPages = (lang: DocLang = "en") => (built[lang] ??= build(lang));
export const DOC_PAGES: DocPage[] = docPages("en");

export const DOC_GROUPS = [...new Set(DOC_PAGES.map(p => p.group))];

export const findDoc = (slug?: string, lang: DocLang = "en") => { const pages = docPages(lang); return pages.find(p => p.slug === (slug || pages[0].slug)); };
