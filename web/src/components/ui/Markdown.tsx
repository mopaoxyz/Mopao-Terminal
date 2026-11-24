import { useMemo } from "react";
import { marked } from "marked";

marked.setOptions({ gfm: true, breaks: false });

const allowedTags = new Set("P BR HR STRONG EM DEL BLOCKQUOTE PRE CODE UL OL LI H1 H2 H3 H4 H5 H6 TABLE THEAD TBODY TR TH TD A".split(" "));
function safeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const element of Array.from(doc.body.querySelectorAll("*"))) {
    if (!allowedTags.has(element.tagName)) { element.remove(); continue; }
    const href = element.tagName === "A" ? element.getAttribute("href")?.trim() : null;
    for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name);
    if (href && /^(https?:|mailto:|\/(?!\/)|#)/i.test(href) && !/[\u0000-\u0020]/.test(href)) {
      element.setAttribute("href", href);
      element.setAttribute("rel", "noopener noreferrer");
    }
  }
  return doc.body.innerHTML;
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => safeHtml(marked.parse(text, { async: false }) as string), [text]);
  return <div className={`prose-mopao text-[13.5px] text-ink-2 ${className ?? ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
