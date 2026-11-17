// F1: work out what the pointer (or the keyboard focus) is on, and open the guide at the section that explains it.
// The data is guide/helpMap.ts; this file turns an element, or a point on the schematic, into a section id.
import * as C from '@/state/circuit';
import * as S from '@/state/sim';
import { allCommands, register, getCommand } from '@/shell/commands';
import { typeInfo, CATALOG } from '@/editor/symbols/catalog';
import { mountedEditor } from '@/editor/export';
import { popouts, popoutHooks } from '@/panels/scope/popout';
import { openGuide, guideNav, closeGuide, guideShown, guideBack, guideForward, guideHistory } from './state';

export interface Help { id: string; what: string }

// The map (helpMap.ts, about 30 kB of section names) is a chunk of its own: nothing but the pointer tracking and the
// F1 command is in the start-up bundle, and the first F1 loads the rest.
let M: typeof import('./helpMap');
export const loadMap = async () => (M ??= await import('./helpMap'));

// ---- where the pointer and the focus are, in the main window and in every pop-out
interface Ptr { doc: Document; x: number; y: number; t: number }
let ptr: Ptr | null = null;
let focused: { el: Element; t: number } | null = null;
/** what the reader last did: moved the pointer, or pressed a key (F1 follows the keyboard focus after a key) */
let lastInput: 'mouse' | 'key' = 'mouse';
const tracked = new WeakSet<Document>();
export function trackDoc(doc: Document) {
  if (tracked.has(doc)) return;
  tracked.add(doc);
  doc.addEventListener('mousemove', e => { ptr = { doc, x: e.clientX, y: e.clientY, t: performance.now() }; lastInput = 'mouse'; }, { capture: true, passive: true });
  doc.addEventListener('mousedown', () => { lastInput = 'mouse'; }, true);
  doc.addEventListener('keydown', e => { if (e.key !== 'F1') lastInput = 'key'; }, true);
  doc.addEventListener('focusin', e => { if (e.target instanceof Element) focused = { el: e.target, t: performance.now() }; }, true);
  doc.documentElement.addEventListener('mouseleave', () => { if (ptr?.doc === doc) ptr = null; });
}

// ---- elements
const cmdByLabel = (label: string) => allCommands().find(c => c.label === label);
export function cmdHelp(id: string): string | null {
  if (M.CMD_EXACT[id]) return M.CMD_EXACT[id];
  if (id.startsWith('place.')) { const t = id.slice(6); if (M.TYPE_HELP[t]) return M.TYPE_HELP[t]; }
  for (const [p, to] of M.CMD_PREFIX) if (id.startsWith(p)) return to;
  return null;
}
/** the part type behind a library button: the library names each placement "Place Resistor (res)" or "(rnet, iso4)" */
function libraryType(n: Element): string | null {
  const m = /\(([a-z0-9_]+)(?:,[^)]*)?\)\s*$/.exec(n.getAttribute('aria-label') ?? n.getAttribute('title') ?? '');
  return m ? m[1] : null;
}
export function typeHelp(type: string): string | null {
  if (M.TYPE_HELP[type]) return M.TYPE_HELP[type];
  const fam = typeInfo(type)?.family;
  return fam && M.FAMILY_HELP[fam] ? M.FAMILY_HELP[fam] : null;
}
function selectedType(): string | null {
  const id = C.selection.peek()[0];
  return id ? C.doc.peek().parts.find(p => p.id === id)?.type ?? null : null;
}
const text = (n: Element) => (n.textContent ?? '').replace(/\s+/g, ' ').trim();
const activeText = (root: Element | null, sel: string) => { const b = root?.querySelector(sel); return b ? text(b) : ''; };
const byPrefix = (t: string, table: Record<string, string>) => { for (const k of Object.keys(table).sort((a, b) => b.length - a.length)) if (t.startsWith(k)) return table[k]; return null; };


function dynamic(token: string, n: Element): string | null {
  switch (token) {
    case '@calc': { const h = n.closest('.calc-main')?.querySelector('.calc-head h2'); return M.CALC_CHAPTER[h ? text(h) : ''] ?? 'calculators'; }
    case '@command': { const id = n.getAttribute('data-cmd'); return id ? cmdHelp(id) : null; }
    case '@toolbutton': { const c = cmdByLabel(n.getAttribute('aria-label') ?? ''); return c ? cmdHelp(c.id) : null; }
    case '@libpart': { const t = libraryType(n); return t ? typeHelp(t) : null; }
    case '@param': case '@selected': { const t = selectedType(); return t ? typeHelp(t) : null; }
    case '@docktab': return byPrefix(text(n), M.DOCKTAB);
    case '@docktabplot': { const t = activeText(n.closest('.scope'), '.stabs button.on'); return byPrefix(t, M.DOCKTAB) ?? 'scope#The scope'; }
    case '@diagrow': { const c = n.querySelector('.dcode')?.textContent?.trim(); return c ? M.codeId(c) : 'diagnostics#Where diagnostics appear'; }
    case '@modtab': return text(n).startsWith('Monitor') ? 'sheets#Watching inputs against outputs' : 'sheets#The module pin window';
    case '@setuptab': return byPrefix(text(n), M.SETUPTAB);
    case '@wizstep': {
      const items = [...(n.closest('.steps')?.children ?? [])];
      const i = items.findIndex(c => c === n || c.contains(n));
      return i >= 0 ? M.WIZSTEP[Math.min(i, M.WIZSTEP.length - 1)] : null;
    }
    case '@wizcurrent': {
      const items = [...(n.closest('.dlg')?.querySelector('.steps')?.children ?? [])];
      const i = items.findIndex(c => c.classList.contains('on'));
      return M.WIZSTEP[Math.max(0, Math.min(i, M.WIZSTEP.length - 1))];
    }
    case '@inspbtn': { const t = text(n); return t.startsWith('Assign model') ? 'models#Library tab' : t.startsWith('Add to scope') ? 'scope#Adding probes' : t.startsWith('Delete') ? 'drawing#Editing' : null; }
    case '@codetab': return selectedType() === 'mcu' ? 'mcu#What the MCU part is' : 'ctrl#The Code tab';
    case '@codequick': return selectedType() === 'mcu' ? 'mcu#Parameters' : 'ctrl#Pins and parameters';
    case '@anbtn': { const t = text(n); return t.startsWith('Setup') ? 'analyses#The setup dialog' : t.startsWith('Run') ? 'accurate#Running Simulate' : t.startsWith('Cancel') ? 'accurate#Progress, cancel and errors' : null; }
    case '@modeltab': return byPrefix(text(n), M.MODELTAB);
    case '@modelcurrent': return byPrefix(activeText(n.closest('.dlg'), '.tabs button.on'), M.MODELTAB) ?? 'models#Library tab';
  }
  return null;
}

/** The help for an element: the closest ancestor with an explicit data-help, or a rule in helpMap.ts. */
export function helpForElement(el: Element): Help | null {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const dh = n.getAttribute('data-help');
    if (dh) return { id: dh, what: 'data-help' };
    for (const r of M.RULES) {
      let hit = false;
      try { hit = n.matches(r.sel); } catch { /* a selector this engine does not know */ }
      if (!hit) continue;
      const to = r.to[0] === '@' ? dynamic(r.to, n) : r.to;
      if (to) return { id: to, what: r.what };
    }
  }
  return null;
}

// ---- the schematic canvas
export function canvasHelpAt(clientX: number, clientY: number): Help {
  const ed = mountedEditor();
  if (!ed) return { id: M.CANVAS_HELP.empty, what: 'canvas' };
  const r = ed.canvas.getBoundingClientRect();
  const sx = clientX - r.left, sy = clientY - r.top;
  const [wx, wy] = ed.toWorld(sx, sy);
  // a diagnostic marker: its code's row in the fix section
  const dg = ed.diagHits.find(h => wx >= h.r[0] && wx <= h.r[2] && wy >= h.r[1] && wy <= h.r[3]);
  if (dg) return { id: M.codeId(dg.d.code), what: `diagnostic ${dg.d.code}` };
  const hit = ed.hitTest(sx, sy);
  if (!hit) return { id: M.CANVAS_HELP.empty, what: 'empty canvas' };
  const pre = hit.slice(0, hit.indexOf(':') + 1);
  switch (pre) {
    case 'w:': return { id: M.CANVAS_HELP.wire, what: 'wire' };
    case 'l:': return { id: M.CANVAS_HELP.label, what: 'net label' };
    case 'pw:': return { id: M.CANVAS_HELP.power, what: 'power flag' };
    case 'g:': return { id: M.CANVAS_HELP.global, what: 'global label' };
    case 'po:': return { id: M.CANVAS_HELP.port, what: 'port' };
    case 'p:': return { id: M.CANVAS_HELP.probe, what: 'probe' };
    case 'sh:': return { id: M.CANVAS_HELP.sheet, what: 'module box' };
    case 'bu:': return { id: M.CANVAS_HELP.bus, what: 'bus' };
    case 'be:': return { id: M.CANVAS_HELP.busEntry, what: 'bus entry' };
    case 'gr:': return { id: M.CANVAS_HELP.graphic, what: 'graphic' };
  }
  const part = C.doc.peek().parts.find(p => p.id === hit);
  const id = part ? typeHelp(part.type) : null;
  return { id: id ?? 'drawing', what: part ? `part ${part.type}` : 'part' };
}

const isCanvas = (el: Element) => (el.tagName === 'CANVAS' && !!el.closest('.bs-editor') && !el.closest('.bs-minimap')) || el.classList.contains('bs-editor') || el.classList.contains('bs-tip');

interface Target { el: Element | null; x: number; y: number; doc: Document }
/** What the pointer, or the keyboard focus after a key, is on. Cheap and needs no tables: F1 reads it before anything loads. */
export function pickTarget(): Target {
  let el: Element | null = null, x = 0, y = 0, doc: Document = document;
  const ad = (ptr?.doc ?? document).activeElement;
  const active = ad && ad.tagName !== 'BODY' ? ad : document.activeElement;
  // the keyboard focus counts when the reader last used the keyboard (or moved the focus after the pointer) and the
  // focus is on a control; the canvas and the page itself keep the pointer's answer
  const control = !!active && active.tagName !== 'BODY' && !(active.tagName === 'CANVAS');
  let viaFocus = control && (lastInput === 'key' || (!!focused && !!ptr && focused.t > ptr.t));
  if (!viaFocus && ptr) { doc = ptr.doc; x = ptr.x; y = ptr.y; el = doc.elementFromPoint(x, y); }
  if (!el && control) { el = active; viaFocus = true; }
  if (el && viaFocus) {
    doc = el.ownerDocument;
    const r = el.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2;
  }
  return { el, x, y, doc };
}

/** What F1 means for a target (the map must be loaded), or null for nothing in particular. `self` = the pointer is on the guide itself. */
export function resolveTarget(t: Target): { help: Help | null; self: boolean; popout: number } {
  const popout = popouts.peek().find(p => p.win.document === t.doc)?.id ?? 0;
  if (!t.el) return { help: null, self: false, popout };
  if (t.el.closest('.guide-root')) return { help: null, self: true, popout };
  if (isCanvas(t.el)) return { help: canvasHelpAt(t.x, t.y), self: false, popout };
  return { help: helpForElement(t.el), self: false, popout };
}
export const currentHelp = () => resolveTarget(pickTarget());

/** F1. With the pointer over something, the guide opens at its section; over nothing, at the contents (or stays). */
export async function helpKey() {
  const t = pickTarget();
  await loadMap();
  const { help, self, popout } = resolveTarget(t);
  if (self) { const w = document.querySelector<HTMLInputElement>('.guide-root input[type=search]') ?? popouts.peek().find(p => p.kind === 'guide')?.win.document.querySelector<HTMLInputElement>('.guide-root input[type=search]'); w?.focus(); w?.select(); return; }
  if (help) { openGuide(help.id, popout); return; }
  openGuide(undefined, popout);
}

let installed = false;
export function installGuideKeys() {
  if (installed) return;
  installed = true;
  trackDoc(document);
  // for the QA scripts (tools/qa/gb-help.mjs), like window.__bs: resolve an element, and find a grid point on screen
  (window as any).__bsHelp = {
    load: loadMap, forElement: helpForElement, current: currentHelp, canvasAt: canvasHelpAt, key: helpKey,
    screenOf(gx: number, gy: number): [number, number] | null {
      const ed = mountedEditor();
      if (!ed) return null;
      const r = ed.canvas.getBoundingClientRect();
      return [r.left + ed.ox + gx * 20 * ed.scale, r.top + ed.oy + gy * 20 * ed.scale];
    },
    nav: () => guideNav.peek().id,
    history: guideHistory,
    state: () => ({ time: S.time.peek(), running: S.running.peek(), tool: C.tool.peek().kind }),
    param: (id: string, key: string) => C.doc.peek().parts.find(p => p.id === id)?.p?.[key] ?? null,
    close: closeGuide,
    /** every hit-testable thing of the open sheet, as a point on screen (the QA run hovers each) */
    points() {
      const ed = mountedEditor(), d = C.doc.peek();
      if (!ed) return null;
      const r = ed.canvas.getBoundingClientRect();
      const px = (gx: number, gy: number): [number, number] => [r.left + ed.ox + gx * 20 * ed.scale, r.top + ed.oy + gy * 20 * ed.scale];
      const mean = (ps: number[][]): [number, number] => px(ps.reduce((a, q) => a + q[0], 0) / ps.length, ps.reduce((a, q) => a + q[1], 0) / ps.length);
      return {
        parts: d.parts.map(p => { const c = mean(p.pins), n = p.pins.map(q => px(q[0], q[1])).sort((a, b) => Math.hypot(a[0] - c[0], a[1] - c[1]) - Math.hypot(b[0] - c[0], b[1] - c[1]))[0]; return { id: p.id, type: p.type, at: c, pin: n }; }),
        wires: d.wires.map(w => ({ at: px((w[0] + w[2]) / 2, (w[1] + w[3]) / 2) })),
        labels: d.labels.map(l => ({ name: l.name, at: px(l.at[0], l.at[1]) })),
        power: (d.power ?? []).map(q => ({ net: q.net, at: px(q.at[0], q.at[1]) })),
        globals: (d.globals ?? []).map(q => ({ name: q.name, at: px(q.at[0], q.at[1]) })),
        ports: (d.ports ?? []).map(q => ({ name: q.name, at: px(q.at[0], q.at[1]) })),
        sheets: (d.sheets ?? []).map(q => ({ id: q.id, at: px(q.at[0] + q.size[0] / 2, q.at[1] + q.size[1] / 2) })),
        diags: ed.diagHits.map(h => ({ code: h.d.code, at: [r.left + ed.ox + ((h.r[0] + h.r[2]) / 2) * ed.scale, r.top + ed.oy + ((h.r[1] + h.r[3]) / 2) * ed.scale] as [number, number] })),
      };
    },
    /** a document with one part of each type, laid out on a grid (the QA run places every type on a real sheet) */
    types: () => Object.values(CATALOG).map(t => ({ type: t.type, name: t.name, family: t.family })),
    sheetOf(types: string[], cols = 3, name = 'F1 help: part types') {
      const parts = types.map((type, i) => {
        const info = CATALOG[type], offs = info.pins(undefined, info.params);
        const x0 = (i % cols) * 44 + 6, y0 = Math.floor(i / cols) * 36 + 6;
        const my = Math.max(...offs.map(o => o[1]), 0) / 2;
        return { id: `${info.prefix}${i + 1}`, type, at: [x0, y0], pins: offs.map(o => [x0 + o[0], y0 + o[1] - Math.round(my)]), p: { ...info.params } };
      });
      return { bsc: 1, name, sim: {}, parts, wires: [], labels: [], probes: [] };
    },
  };
  popoutHooks.push(w => trackDoc(w.document));
  // Alt+Left / Alt+Right walk the guide's history while it is on screen, wherever the focus is (a disabled Back or Forward
  // button gives its focus up)
  window.addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (!guideShown.peek() || (e.target as Element | null)?.closest?.('input, textarea, select')) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft') guideBack(); else guideForward();
  }, true);
  // F1 is registered once, here: Help > User guide, the command palette and the key all run this
  register('help.guide', 'User guide', 'F1', helpKey, 'Help/User guide', { group: 0, priority: true, keepFocus: true });
  void getCommand;
}
