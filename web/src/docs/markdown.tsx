/* Tiny Markdown subset for the docs: # ## ### headings, paragraphs, - and 1. lists, > notes, | tables |,
   **bold**, `code` and [links](url). Enough for product docs; no raw HTML. */
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { docsPath } from "../lib/site";

export type DocBlock =
  | { type: "h2" | "h3"; id: string; text: string }
  | { type: "p" | "note"; text: string }
  | { type: "ul" | "ol"; items: string[] }
  | { type: "table"; head: string[]; rows: string[][] };

export const slugify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());

export function parseMarkdown(source: string): { title: string; blocks: DocBlock[] } {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: DocBlock[] = [];
  let title = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    if (line.startsWith("# ")) { title = line.slice(2).trim(); i++; continue; }
    if (line.startsWith("## ") || line.startsWith("### ")) {
      const h3 = line.startsWith("### ");
      const text = line.slice(h3 ? 4 : 3).trim();
      blocks.push({ type: h3 ? "h3" : "h2", id: slugify(text) || `section-${blocks.length + 1}`, text }); // non-Latin headings (Chinese docs) get a positional id
      i++; continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) { rows.push(cells(lines[i])); i++; }
      const body = rows.slice(1).filter(r => !r.every(c => /^:?-{3,}:?$/.test(c)));
      blocks.push({ type: "table", head: rows[0], rows: body });
      continue;
    }
    const list = line.match(/^(-|\d+\.)\s/);
    if (list) {
      const ordered = list[1] !== "-";
      const items: string[] = [];
      while (i < lines.length && /^(-|\d+\.)\s/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^(-|\d+\.)\s+/, "")); i++; }
      blocks.push({ type: ordered ? "ol" : "ul", items });
      continue;
    }
    const quote = line.startsWith(">");
    const parts: string[] = [];
    while (i < lines.length) {
      const next = lines[i].trim();
      if (!next || (quote ? !next.startsWith(">") : /^(#|\||>|-\s|\d+\.\s)/.test(next))) break;
      parts.push(quote ? next.replace(/^>\s?/, "") : next);
      i++;
    }
    blocks.push({ type: quote ? "note" : "p", text: parts.join(" ") });
  }
  return { title, blocks };
}

/** Plain text of inline Markdown, for search and summaries. */
export const plain = (text: string) => text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`(.+?)`/g, "$1").replace(/\[(.+?)\]\((.+?)\)/g, "$1");

function DocLink({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith("/docs")) {
    const [path, hash] = href.split("#");
    const slug = path.replace(/^\/docs\/?/, "");
    return <Link to={docsPath(slug) + (hash ? `#${hash}` : "")}>{children}</Link>;
  }
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}

export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`(.+?)`|\[(.+?)\]\((.+?)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={m.index}>{m[1]}</strong>);
    else if (m[2]) out.push(<code key={m.index}>{m[2]}</code>);
    else out.push(<DocLink key={m.index} href={m[4]}><Inline text={m[3]} /></DocLink>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out.map((n, k) => <Fragment key={k}>{n}</Fragment>)}</>;
}

export function DocBlocks({ blocks }: { blocks: DocBlock[] }) {
  return <>{blocks.map((b, k) => {
    switch (b.type) {
      case "h2": return <h2 key={k} id={b.id}><a href={`#${b.id}`} aria-hidden="true" tabIndex={-1}>#</a>{b.text}</h2>;
      case "h3": return <h3 key={k} id={b.id}>{b.text}</h3>;
      case "p": return <p key={k}><Inline text={b.text} /></p>;
      case "note": return <aside key={k} className="dc-note"><Inline text={b.text} /></aside>;
      case "ul": return <ul key={k}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ul>;
      case "ol": return <ol key={k}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ol>;
      case "table": return (
        <div key={k} className="dc-table"><table>
          <thead><tr>{b.head.map((h, j) => <th key={j}><Inline text={h} /></th>)}</tr></thead>
          <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, x) => <td key={x}><Inline text={c} /></td>)}</tr>)}</tbody>
        </table></div>
      );
    }
  })}</>;
}
