// F1: work out what the pointer (or the keyboard focus) is on, and open the guide at the section that explains it.
// The data is guide/helpMap.ts; this file turns an element, or a point on the schematic, into a section id.
import * as C from '@/state/circuit';
import { allCommands, register, getCommand } from '@/shell/commands';
import { typeInfo } from '@/editor/symbols/catalog';
import { mountedEditor } from '@/editor/export';
import { popouts, popoutHooks } from '@/panels/scope/popout';
import { RULES, CMD_EXACT, CMD_PREFIX, TYPE_HELP, FAMILY_HELP, CANVAS_HELP, DOCKTAB, SETUPTAB, WIZSTEP, MODELTAB, codeId } from './helpMap';
import { openGuide, guideHost } from './state';

export interface Help { id: string; what: string }

// ---- where the pointer and the focus are, in the main window and in every pop-out
interface Ptr { doc: Document; x: number; y: number; t: number }
let ptr: Ptr | null = null;
let focused: { el: Element; t: number } | null = null;
const tracked = new WeakSet<Document>();
export function trackDoc(doc: Document) {
  if (tracked.has(doc)) return;
  tracked.add(doc);
  doc.addEventListener('mousemove', e => { ptr = { doc, x: e.clientX, y: e.clientY, t: performance.now() }; }, { capture: true, passive: true });
  doc.addEventListener('focusin', e => { if (e.target instanceof Element) focused = { el: e.target, t: performance.now() }; }, true);
  doc.documentElement.addEventListener('mouseleave', () => { if (ptr?.doc === doc) ptr = null; });
}

// ---- elements
const cmdByLabel = (label: string) => allCommands().find(c => c.label === label);
export function cmdHelp(id: string): string | null {
  if (CMD_EXACT[id]) return CMD_EXACT[id];
  if (id.startsWith('place.')) { const t = id.slice(6); if (TYPE_HELP[t]) return TYPE_HELP[t]; }
  for (const [p, to] of CMD_PREFIX) if (id.startsWith(p)) return to;
  return null;
}
/** the part type behind a library button: the library names each placement "Place Resistor (res)" or "(rnet, iso4)" */
function libraryType(n: Element): string | null {
  const m = /\(([a-z0-9_]+)(?:,[^)]*)?\)\s*$/.exec(n.getAttribute('aria-label') ?? n.getAttribute('title') ?? '');
  return m ? m[1] : null;
}
export function typeHelp(type: string): string | null {
  if (TYPE_HELP[type]) return TYPE_HELP[type];
  const fam = typeInfo(type)?.family;
  return fam && FAMILY_HELP[fam] ? FAMILY_HELP[fam] : null;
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
    case '@command': { const id = n.getAttribute('data-cmd'); return id ? cmdHelp(id) : null; }
    case '@toolbutton': { const c = cmdByLabel(n.getAttribute('aria-label') ?? ''); return c ? cmdHelp(c.id) : null; }
    case '@libpart': { const t = libraryType(n); return t ? typeHelp(t) : null; }
    case '@param': case '@selected': { const t = selectedType(); return t ? typeHelp(t) : null; }
    case '@docktab': return byPrefix(text(n), DOCKTAB);
    case '@docktabplot': { const t = activeText(n.closest('.scope'), '.stabs button.on'); return byPrefix(t, DOCKTAB) ?? 's25-3'; }
    case '@diagrow': { const c = n.querySelector('.dcode')?.textContent?.trim(); return c ? codeId(c) : 's14-1'; }
    case '@modtab': return text(n).startsWith('Monitor') ? 's21-6' : 's21-5';
    case '@setuptab': return byPrefix(text(n), SETUPTAB);
    case '@wizstep': {
      const items = [...(n.closest('.steps')?.children ?? [])];
      const i = items.findIndex(c => c === n || c.contains(n));
      return i >= 0 ? WIZSTEP[Math.min(i, WIZSTEP.length - 1)] : null;
    }
    case '@wizcurrent': {
      const items = [...(n.closest('.dlg')?.querySelector('.steps')?.children ?? [])];
      const i = items.findIndex(c => c.classList.contains('on'));
      return WIZSTEP[Math.max(0, Math.min(i, WIZSTEP.length - 1))];
    }
    case '@anbtn': { const t = text(n); return t.startsWith('Setup') ? 's27-1' : t.startsWith('Run') ? 's26-1' : t.startsWith('Cancel') ? 's26-4' : null; }
    case '@modeltab': return byPrefix(text(n), MODELTAB);
    case '@modelcurrent': return byPrefix(activeText(n.closest('.dlg'), '.tabs button.on'), MODELTAB) ?? 's43-1';
  }
  return null;
}

/** The help for an element: the closest ancestor with an explicit data-help, or a rule in helpMap.ts. */
export function helpForElement(el: Element): Help | null {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const dh = n.getAttribute('data-help');
    if (dh) return { id: dh, what: 'data-help' };
    for (const r of RULES) {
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
  if (!ed) return { id: CANVAS_HELP.empty, what: 'canvas' };
  const r = ed.canvas.getBoundingClientRect();
  const sx = clientX - r.left, sy = clientY - r.top;
  const [wx, wy] = ed.toWorld(sx, sy);
  // a diagnostic marker: its code's row in the fix section
  const dg = ed.diagHits.find(h => wx >= h.r[0] && wx <= h.r[2] && wy >= h.r[1] && wy <= h.r[3]);
  if (dg) return { id: codeId(dg.d.code), what: `diagnostic ${dg.d.code}` };
  const hit = ed.hitTest(sx, sy);
  if (!hit) return { id: CANVAS_HELP.empty, what: 'empty canvas' };
  const pre = hit.slice(0, hit.indexOf(':') + 1);
  switch (pre) {
    case 'w:': return { id: CANVAS_HELP.wire, what: 'wire' };
    case 'l:': return { id: CANVAS_HELP.label, what: 'net label' };
    case 'pw:': return { id: CANVAS_HELP.power, what: 'power flag' };
    case 'g:': return { id: CANVAS_HELP.global, what: 'global label' };
    case 'po:': return { id: CANVAS_HELP.port, what: 'port' };
    case 'p:': return { id: CANVAS_HELP.probe, what: 'probe' };
    case 'sh:': return { id: CANVAS_HELP.sheet, what: 'module box' };
    case 'bu:': return { id: CANVAS_HELP.bus, what: 'bus' };
    case 'be:': return { id: CANVAS_HELP.busEntry, what: 'bus entry' };
    case 'gr:': return { id: CANVAS_HELP.graphic, what: 'graphic' };
  }
  const part = C.doc.peek().parts.find(p => p.id === hit);
  const id = part ? typeHelp(part.type) : null;
  return { id: id ?? 'drawing', what: part ? `part ${part.type}` : 'part' };
}

const isCanvas = (el: Element) => (el.tagName === 'CANVAS' && !!el.closest('.bs-editor') && !el.closest('.bs-minimap')) || el.classList.contains('bs-editor') || el.classList.contains('bs-tip');

/** What F1 means right now, or null for nothing in particular. `self` = the pointer is on the guide itself. */
export function currentHelp(): { help: Help | null; self: boolean; popout: number } {
  const now = performance.now();
  let el: Element | null = null, x = 0, y = 0, doc: Document = document;
  const fresh = ptr && (!focused || ptr.t >= focused.t);
  if (ptr && fresh) { doc = ptr.doc; x = ptr.x; y = ptr.y; el = doc.elementFromPoint(x, y); }
  if (!el && focused && focused.el.isConnected && focused.el.tagName !== 'BODY' && (!ptr || focused.t > ptr.t)) {
    el = focused.el; doc = el.ownerDocument;
    const b = el.getBoundingClientRect(); x = b.left + b.width / 2; y = b.top + b.height / 2;
  }
  void now;
  const popout = popouts.peek().find(p => p.win.document === doc)?.id ?? 0;
  if (!el) return { help: null, self: false, popout };
  if (el.closest('.guide-root')) return { help: null, self: true, popout };
  if (isCanvas(el)) return { help: canvasHelpAt(x, y), self: false, popout };
  return { help: helpForElement(el), self: false, popout };
}

/** F1. With the pointer over something, the guide opens at its section; over nothing, at the contents (or stays). */
export function helpKey() {
  const { help, self, popout } = currentHelp();
  if (self) { const w = document.querySelector<HTMLInputElement>('.guide-root input[type=search]') ?? popouts.peek().find(p => p.kind === 'guide')?.win.document.querySelector<HTMLInputElement>('.guide-root input[type=search]'); w?.focus(); w?.select(); return; }
  if (help) { openGuide(help.id, popout); return; }
  openGuide(undefined, popout);
  void guideHost;
}

let installed = false;
export function installGuideKeys() {
  if (installed) return;
  installed = true;
  trackDoc(document);
  // for the QA scripts (tools/qa/gb-help.mjs), like window.__bs: resolve an element, and find a grid point on screen
  (window as any).__bsHelp = {
    forElement: helpForElement, current: currentHelp, canvasAt: canvasHelpAt, key: helpKey,
    screenOf(gx: number, gy: number): [number, number] | null {
      const ed = mountedEditor();
      if (!ed) return null;
      const r = ed.canvas.getBoundingClientRect();
      return [r.left + ed.ox + gx * 20 * ed.scale, r.top + ed.oy + gy * 20 * ed.scale];
    },
  };
  popoutHooks.push(w => trackDoc(w.document));
  // F1 is registered once, here: Help > User guide, the command palette and the key all run this
  register('help.guide', 'User guide', 'F1', helpKey, 'Help/User guide', { group: 0, priority: true, keepFocus: true });
  void getCommand;
}
