// Language packs (G1): show the page in the pack's language. Every text the app puts on the page (text nodes and the
// title, aria-label, placeholder and alt attributes) is looked up in the active pack as it appears, and swapped when the
// pack has it; anything the pack lacks stays English. Switching back to English puts every original text back.
// A text the app builds from pieces ("Missing parameter " + name + ".") arrives as several text nodes of one element;
// those are joined and looked up as one text, so the pack's "Missing parameter {x}." matches.
// Code, user-typed text and anything marked translate="no" is left alone.
import { translate, type Compiled } from './translate';

const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
const SKIP = 'script, style, pre, code, textarea, [contenteditable=""], [contenteditable="true"], [translate="no"], .notranslate';

let pack: Compiled | null = null;
/** Text nodes we changed: the English they had and what we put in. */
const texts = new Map<Text, { src: string; out: string }>();
/** Elements whose text nodes were joined: English per node and what each node got. */
const joined = new Map<Element, { nodes: Text[]; src: string[]; out: string[] }>();
const attrs = new Map<Element, Record<string, { src: string; out: string }>>();
let mo: MutationObserver | null = null;

const skipped = (e: Element | null) => !e || !!e.closest(SKIP);
const isText = (n: Node): n is Text => n.nodeType === 3;

function doElementTexts(e: Element) {
  const kids = e.childNodes;
  if (kids.length < 2) { if (kids.length === 1 && isText(kids[0])) doText(kids[0]); return; }
  let allText = true;
  for (let i = 0; i < kids.length; i++) if (!isText(kids[i])) { allText = false; break; }
  if (!allText) { for (let i = 0; i < kids.length; i++) if (isText(kids[i])) doText(kids[i] as Text); return; }
  const nodes = [...kids] as Text[];
  const rec = joined.get(e);
  // English of each node: a node still holding what we put in keeps its recorded English, a changed node is new English
  const src = nodes.map((n, i) => (rec && rec.nodes[i] === n && n.data === rec.out[i] ? rec.src[i] : n.data));
  if (rec && rec.nodes.length === nodes.length && nodes.every((n, i) => rec.nodes[i] === n && n.data === rec.out[i])) return;
  const whole = src.join('');
  const out = pack ? translate(pack, whole) : undefined;
  if (out === undefined) {
    // no whole-text match: restore, then try each node alone
    if (rec) { nodes.forEach((n, i) => { if (n.data !== src[i]) n.data = src[i]; }); joined.delete(e); }
    for (const n of nodes) doText(n);
    return;
  }
  for (const n of nodes) texts.delete(n);
  const outs = nodes.map((_, i) => (i === 0 ? out : ''));
  joined.set(e, { nodes, src, out: outs });
  nodes.forEach((n, i) => { if (n.data !== outs[i]) n.data = outs[i]; });
}

function doText(n: Text) {
  const p = n.parentElement;
  if (skipped(p)) return;
  const rec = texts.get(n);
  if (rec && n.data === rec.out) return;
  const src = n.data;
  const out = pack ? translate(pack, src) : undefined;
  if (out === undefined) { if (rec) texts.delete(n); return; }
  texts.set(n, { src, out });
  n.data = out;
}

function doAttrs(e: Element) {
  if (skipped(e)) return;
  let rec = attrs.get(e);
  for (const a of ATTRS) {
    const v = e.getAttribute(a);
    if (v === null) continue;
    const r = rec?.[a];
    if (r && v === r.out) continue;
    const out = pack ? translate(pack, v) : undefined;
    if (out === undefined) { if (r) delete rec![a]; continue; }
    rec = rec ?? {}; rec[a] = { src: v, out }; attrs.set(e, rec);
    e.setAttribute(a, out);
  }
}

function pass(root: Node) {
  if (root.nodeType === 3) { const p = (root as Text).parentElement; if (p) doElementTexts(p); return; }
  if (root.nodeType !== 1) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let n: Node | null = w.currentNode;
  while (n) {
    const e = n as Element;
    if (e.matches(SKIP)) { n = nextOutside(w, e); continue; }
    doAttrs(e);
    doElementTexts(e);
    n = w.nextNode();
  }
}
function nextOutside(w: TreeWalker, e: Element): Node | null {
  let n: Node | null = w.nextSibling();
  while (!n) { const p = w.parentNode(); if (!p || p === e.ownerDocument?.body) return null; n = w.nextSibling(); }
  return n;
}

function restoreAll() {
  for (const [n, r] of texts) if (n.isConnected && n.data === r.out) n.data = r.src;
  for (const [, r] of joined) r.nodes.forEach((n, i) => { if (n.isConnected && n.data === r.out[i]) n.data = r.src[i]; });
  for (const [e, rec] of attrs) if (e.isConnected) for (const a in rec) if (e.getAttribute(a) === rec[a].out) e.setAttribute(a, rec[a].src);
  texts.clear(); joined.clear(); attrs.clear();
}

/** Forget texts that left the page (a long session replaces many nodes). */
function prune() {
  for (const n of texts.keys()) if (!n.isConnected) texts.delete(n);
  for (const e of joined.keys()) if (!e.isConnected) joined.delete(e);
  for (const e of attrs.keys()) if (!e.isConnected) attrs.delete(e);
}

/** Show the page in this pack (null: English). Applies at once and keeps up with every later change of the page. */
export function applyPack(c: Compiled | null, code = 'en') {
  if (typeof document === 'undefined') return;
  mo?.disconnect();
  restoreAll();
  pack = c;
  document.documentElement.lang = c ? code : 'en';
  if (!c) { mo = null; return; }
  pass(document.body);
  mo = new MutationObserver(ms => {
    mo!.disconnect();
    try {
      for (const m of ms) {
        if (m.type === 'characterData') { const p = (m.target as Text).parentElement; if (p) doElementTexts(p); }
        else if (m.type === 'attributes') doAttrs(m.target as Element);
        else { const t = m.target as Element; if (t.nodeType === 1 && !skipped(t)) doElementTexts(t); m.addedNodes.forEach(a => { if (a.nodeType === 1) pass(a); }); }
      }
      if (texts.size + joined.size + attrs.size > 20000) prune();
    } finally { observe(); }
  });
  observe();
}
function observe() { mo?.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS }); }

/** Texts changed on the page now (for tests). */
export const swappedCount = () => texts.size + joined.size + [...attrs.values()].reduce((n, r) => n + Object.keys(r).length, 0);
