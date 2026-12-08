// The interface size of the web app (and of the desktop app in a browser tab): CSS `zoom` on <html>. The desktop window
// zooms its webview instead (interfaceSize.ts), where every px is already a CSS px and uiZoom() is 1.
//
// Under CSS zoom Z, the browser keeps reporting the window in screen px: getBoundingClientRect(), MouseEvent.clientX,
// innerWidth / innerHeight, media queries and vw / vh. Styles are CSS px, Z times larger on screen. So:
//   - a position or size read from the screen (clientX, a rect, innerWidth) and written into a style goes through toCss();
//   - canvases fill their box with CSS (100 %) and keep their backing store at screen px * devicePixelRatio (sharp);
//   - the page's own CSS that measures the window (media queries, vw / vh) is rewritten here to mean what it means at 100 %.
// No imports beyond signals and the pure rules, so the editor and panels can use it without pulling in the shell.
import { signal } from '@preact/signals';
import { scaleMediaText, scaleViewportUnits, hasViewportUnit } from './interfaceSizeRules';

/** The CSS zoom on <html> now (1 = none). */
export const cssZoom = signal(1);
/** Screen px per CSS px of the page's CSS zoom: 1 on the desktop app, at 100 % and in a scope pop-out window (`doc`, the
 *  document the element lives in; pop-outs are drawn at 100 %). */
export const uiZoom = (doc?: Document | null) => (!doc || doc === document ? cssZoom.peek() : 1);
/** A length read from the screen (clientX, getBoundingClientRect, innerWidth) as CSS px for a style. */
export const toCss = (px: number, doc?: Document | null) => px / uiZoom(doc);
/** The window's width and height in CSS px (innerWidth / innerHeight are screen px under CSS zoom). */
export const viewCss = (doc?: Document | null) => {
  const w = doc?.defaultView ?? window, z = uiZoom(doc);
  return { w: w.innerWidth / z, h: w.innerHeight / z };
};

const STYLE_ID = 'bs-ui-zoom';
/** Per style sheet: the rules that measure the window, with their text as written, and the zoom applied to them. */
interface SheetFix { z: number; media: { rule: CSSMediaRule; text: string }[]; decl: { style: CSSStyleDeclaration; prop: string; value: string; prio: string }[] }
const fixes = new WeakMap<CSSStyleSheet, SheetFix>();

function scan(rules: CSSRuleList, f: SheetFix) {
  for (const r of Array.from(rules)) {
    if (r instanceof CSSMediaRule) f.media.push({ rule: r, text: r.media.mediaText });
    // style rules, nested declarations, keyframes: anything with declarations
    const s = (r as { style?: CSSStyleDeclaration }).style;
    if (s && hasViewportUnit(s.cssText)) {
      for (let i = 0; i < s.length; i++) {
        const prop = s[i], value = s.getPropertyValue(prop);
        if (hasViewportUnit(value)) f.decl.push({ style: s, prop, value, prio: s.getPropertyPriority(prop) });
      }
    }
    const kids = (r as CSSGroupingRule).cssRules;
    if (kids && kids.length) scan(kids, f);
  }
}

function fixSheet(sheet: CSSStyleSheet, z: number) {
  if ((sheet.ownerNode as Element | null)?.id === STYLE_ID) return;
  let f = fixes.get(sheet);
  if (!f) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { return; } // another origin's sheet (none in the app): left alone
    f = { z: 1, media: [], decl: [] };
    scan(rules, f);
    fixes.set(sheet, f);
  }
  if (f.z === z) return;
  for (const m of f.media) m.rule.media.mediaText = scaleMediaText(m.text, z);
  for (const d of f.decl) d.style.setProperty(d.prop, scaleViewportUnits(d.value, z), d.prio);
  f.z = z;
}

let watching = false;
function fixAll() {
  const z = cssZoom.peek();
  for (const s of Array.from(document.styleSheets)) fixSheet(s, z);
}
/** Style sheets that arrive later (lazy panels load their CSS on first use) are rewritten as they load. */
function watch() {
  if (watching) return;
  watching = true;
  const later = (n: Node) => {
    if (n instanceof HTMLLinkElement && n.rel === 'stylesheet') n.addEventListener('load', fixAll, { once: true });
  };
  new MutationObserver(list => {
    for (const m of list) m.addedNodes.forEach(later);
    fixAll();
  }).observe(document.head, { childList: true, subtree: true, characterData: true });
}

/** Draws the whole page at `z` (1 = as designed): the zoom on <html>, the page sized to the window in CSS px (else it
 *  lays out at the screen width and runs off the right and bottom), the window-measuring CSS rewritten. */
export function setCssZoom(z: number) {
  if (!(z > 0) || typeof document === 'undefined') return;
  if (z === cssZoom.peek() && (z === 1 || document.getElementById(STYLE_ID))) return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (z === 1) el?.remove();
  else {
    if (!el) { el = document.createElement('style'); el.id = STYLE_ID; el.textContent = 'html {}'; document.head.appendChild(el); }
    const p = Math.round(1e4 * 100 / z) / 1e4, s = (el.sheet!.cssRules[0] as CSSStyleRule).style;
    s.setProperty('zoom', String(z));
    s.setProperty('width', p + 'vw');
    s.setProperty('height', p + 'vh');
    s.setProperty('overflow', 'hidden');
    watch();
  }
  cssZoom.value = z;
  fixAll();
  // canvases and other code that measured the window: a zoom change is not always a resize of their box
  window.dispatchEvent(new Event('resize'));
}
