// Which site this bundle is serving: the marketing site (mopao.xyz) or the app (app.mopao.xyz, localhost).
// The same build serves both hosts; only the hostname decides.
const env = import.meta.env;

const LANDING_HOSTS = (env.VITE_MOPAO_LANDING_HOSTS?.trim() || "mopao.xyz,www.mopao.xyz")
  .split(",").map((h: string) => h.trim().toLowerCase()).filter(Boolean);

// Optional docs subdomain (e.g. docs.mopao.xyz). /docs works on every host without it.
const DOCS_HOSTS = (env.VITE_MOPAO_DOCS_HOSTS?.trim() || "")
  .split(",").map((h: string) => h.trim().toLowerCase()).filter(Boolean);

export const APP_ORIGIN = (env.VITE_MOPAO_APP_URL?.trim() || "https://app.mopao.xyz").replace(/\/+$/, "");

export const LANDING_ORIGIN = (env.VITE_MOPAO_LANDING_URL?.trim() || "https://mopao.xyz").replace(/\/+$/, "");

export const isDocsHost = () => typeof window !== "undefined" && DOCS_HOSTS.includes(window.location.hostname.toLowerCase());

export const isLandingHost = () => typeof window !== "undefined" && LANDING_HOSTS.includes(window.location.hostname.toLowerCase());

/** App route → URL that works from the current host (absolute app URL on the landing host, path otherwise). */
export const appUrl = (path: string) => (isLandingHost() || isDocsHost() ? `${APP_ORIGIN}${path}` : path);

/** Docs page path on the current host: /docs/<slug> normally, /<slug> on a docs subdomain. */
export const docsPath = (slug = "") => (isDocsHost() ? `/${slug}` : slug ? `/docs/${slug}` : "/docs");

/** Landing page link from the current host. */
export const landingHref = () => (isDocsHost() ? `${LANDING_ORIGIN}/` : isLandingHost() ? "/" : "/welcome");

/** Switch for the Stocks menu, tab and /stocks page. */
export const STOCKS_ENABLED: boolean = true;

/** Switch for the Staking menu and /staking page. */
export const STAKING_PREVIEW: boolean = true;

/** Switch for the Perps menu and /perps page. */
export const PERPS_PREVIEW: boolean = true;

/** Per-token PnL share card, released. */
export const PNL_CARD_PREVIEW = true;
