// Page translator: every UI text node and placeholder / title / aria-label in the app is shown in the chosen language
// when lib/i18n-dict.ts (or the t() table in language.ts) knows it, including text React adds or changes later.
// The English original of each node is remembered, so switching back (or React re-rendering) is lossless.
// Exact matches only (plus a few label patterns in translateText), so token names, numbers and addresses never change.
// Opt-outs: translate="no" / class "notranslate" on an element; data-i18n="Key" on an element picks the dictionary
// key for its text when the English word is ambiguous (e.g. sound "Volume" vs trading "Volume").
import {getLanguage, translateText} from './language';

const ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const SKIP = 'script,style,code,pre,textarea,[translate="no"],.notranslate,[contenteditable="true"]';
const SKIP_ATTR = 'script,style,[translate="no"],.notranslate'; // inputs keep their typed text, but placeholders/titles translate
type Rec = {src: string; out: string};
const texts = new WeakMap<Text, Rec>();
const attrs = new WeakMap<Element, Partial<Record<string, Rec>>>();

const render = (src: string, key?: string | null) => {
  const core = src.trim();
  if (!core || getLanguage() === 'en') return src;
  const out = translateText(key || core);
  if (out === (key || core)) return src;
  const lead = src.slice(0, src.length - src.trimStart().length), trail = src.slice(src.trimEnd().length);
  return lead + out + trail;
};

function textNode(n: Text) {
  const parent = n.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  const current = n.nodeValue ?? '';
  let rec = texts.get(n);
  if (!rec || current !== rec.out) rec = {src: current, out: current}; // new node or React wrote a new value
  const out = render(rec.src, parent.getAttribute('data-i18n'));
  rec.out = out;
  texts.set(n, rec);
  if (out !== current) n.nodeValue = out;
}

function elementAttrs(el: Element) {
  if (el.closest(SKIP_ATTR)) return;
  let map = attrs.get(el);
  for (const name of ATTRS) {
    const current = el.getAttribute(name);
    if (current == null) continue;
    map ??= {};
    let rec = map[name];
    if (!rec || current !== rec.out) rec = {src: current, out: current};
    rec.out = render(rec.src);
    map[name] = rec;
    if (rec.out !== current) el.setAttribute(name, rec.out);
  }
  if (map) attrs.set(el, map);
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) { textNode(root as Text); return; }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) elementAttrs(root as Element);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = it.nextNode(); n; n = it.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) textNode(n as Text); else elementAttrs(n as Element);
  }
}

let started = false;
/** Start once (main.tsx). Cheap when English: nodes are only remembered, nothing is rewritten. */
export function startAutoTranslate() {
  if (started || typeof document === 'undefined') return;
  started = true;
  const observer = new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'characterData') textNode(r.target as Text);
      else if (r.type === 'attributes') elementAttrs(r.target as Element);
      else r.addedNodes.forEach(walk);
    }
  });
  observer.observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS]});
  walk(document.body);
  window.addEventListener('mopao-language', () => walk(document.body));
  window.addEventListener('storage', e => { if (e.key === 'mopao.language') walk(document.body); });
}
