import { MOPAO_DOCS } from "./mopao-docs.generated.js";

const STOP_WORDS = new Set([
  "about", "after", "are", "can", "does", "from", "have", "how", "into", "mopao", "that", "the", "their", "there", "these", "this", "what", "when", "where", "which", "with", "would", "your",
  "apa", "atau", "bisa", "buat", "dan", "dari", "dengan", "di", "dimana", "gimana", "ini", "itu", "kah", "kami", "kamu", "ke", "kenapa", "kita", "kok", "mana", "mau", "nya", "oleh", "pada", "saya", "tidak", "untuk", "yang",
]);

const ALIASES: Record<string, string[]> = {
  safe: ["security", "protect", "risk", "wallet"],
  aman: ["safe", "security", "protect", "risk"],
  save: ["safe", "security", "protect"],
  safety: ["safe", "security", "protect"],
  secure: ["security", "protect", "risk"],
  protected: ["protect", "security", "privy", "guarantee"],
  protection: ["protect", "security", "privy"],
  guarantee: ["guarantee", "risk", "availability"],
  tim: ["team", "private", "key", "access"],
  team: ["team", "private", "key", "access"],
  akses: ["access", "private", "key", "control"],
  access: ["access", "private", "key", "control"],
  kunci: ["key", "private", "wallet"],
  keys: ["key", "private", "wallet"],
  key: ["key", "private", "wallet"],
  dompet: ["wallet", "embedded", "privy"],
  wallet: ["wallet", "embedded", "privy"],
  privy: ["privy", "embedded", "authentication"],
  data: ["information", "privacy", "stored", "process"],
  privacy: ["privacy", "information", "stored", "process"],
};

function tokens(value: string): string[] {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function termsFor(query: string): Set<string> {
  const terms = new Set<string>();
  for (const token of tokens(query)) {
    if (token.length < 3 || STOP_WORDS.has(token)) continue;
    terms.add(token);
    for (const alias of ALIASES[token] ?? []) terms.add(alias);
  }
  return terms;
}

type Section = { slug: string; pageTitle: string; heading: string; text: string };

const SECTIONS: Section[] = MOPAO_DOCS.flatMap((doc) => {
  const blocks = doc.content.split(/(?=^#{1,3}\s+)/m).map((part) => part.trim()).filter(Boolean);
  return blocks.map((block) => {
    const heading = block.match(/^#{1,3}\s+(.+)$/m)?.[1] ?? doc.title;
    return { slug: doc.slug, pageTitle: doc.title, heading, text: block };
  });
});

/** Return short, relevant excerpts from the published Docs for product and policy questions. */
export function retrieveMopaoDocs(question: string, limit = 5): string | null {
  const terms = termsFor(question);
  if (!terms.size) return null;

  const matches = SECTIONS.map((section) => {
    const bodyTokens = tokens(section.text);
    const bodySet = new Set(bodyTokens);
    const headingSet = new Set(tokens(`${section.pageTitle} ${section.heading}`));
    let score = 0;
    for (const term of terms) {
      if (headingSet.has(term)) score += 4;
      if (bodySet.has(term)) score += 2;
    }
    return { section, score };
  }).filter((item) => item.score >= 4).sort((a, b) => b.score - a.score);

  const selected: typeof matches = [];
  const pages = new Set<string>();
  for (const match of matches) {
    if (selected.length >= limit) break;
    if (pages.has(match.section.slug)) continue;
    pages.add(match.section.slug);
    selected.push(match);
  }
  if (!selected.length) return null;

  const excerpts = selected.map(({ section }) => {
    const text = section.text.slice(0, 1800).trim();
    return `[${section.pageTitle} — ${section.heading}] (https://mopao.xyz/docs/${section.slug})\n${text}`;
  });
  return `<official_mopao_docs>\n${excerpts.join("\n\n")}\n</official_mopao_docs>`;
}
