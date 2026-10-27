// Part context menu (right-click) and the model dialog hand-off to the shell.
// The model dialog belongs to the shell (AG3): `openModelDialog(partId, tab)` exported from @/shell. Until it exists
// the request is published on `uiRequest` so the shell can still react.
import * as C from '../state/circuit';
import * as S from '../state/sim';
import { uiRequest } from './signals';
import { CATALOG } from './symbols/index';
import { inlineAsk } from './inline';
import { parseEng } from '../engine/format';
import { pkey, type BscProbe } from '../engine/types';
import { showToast } from '../state/ui';

const SHELL = import.meta.glob(['../shell/index.ts', '../shell/index.tsx']);

export type ModelTab = 'library' | 'quick' | 'advanced';

/** Ask the shell to open the model picker for a part. */
export async function openModelDialog(partId: string, tab: ModelTab = 'library'): Promise<void> {
  for (const load of Object.values(SHELL)) {
    try {
      const m: any = await load();
      if (typeof m.openModelDialog === 'function') { m.openModelDialog(partId, tab); return; }
    } catch (e) {
      console.error('Loading @/shell for openModelDialog failed', e);
    }
  }
  uiRequest.value = { kind: 'model', id: partId, tab, t: Date.now() };
}

/** The probe a part gets from "Add probe": current for two-pin parts, else the voltage at its first pin. */
function partProbe(id: string): BscProbe | null {
  const part = C.doc.peek().parts.find(p => p.id === id);
  if (!part || !part.pins.length) return null;
  if (part.pins.length === 2 && part.type !== 'gnd') return { label: `I ${part.id}`, kind: 'i', part: part.id };
  const pn = CATALOG[part.type]?.pinNames(part.variant, part.p)[0] || '1';
  return { label: `V ${part.id}.${pn}`, kind: 'v', at: [part.pins[0][0], part.pins[0][1]] };
}
/** Add a scope probe for a part (see partProbe). */
export function probePart(id: string) { const p = partProbe(id); if (p) probeOnce(p); }

/** The probe already showing what `p` would: the same part's current, or a voltage on the same net. */
export function existingProbe(p: BscProbe): BscProbe | undefined {
  const d = C.doc.peek(), t = C.topology.peek();
  if (p.kind === 'i') return d.probes.find(q => q.kind === 'i' && q.part === p.part);
  if (p.kind !== 'v' || !p.at) return undefined;
  const n = t.netOf.get(pkey(p.at[0], p.at[1]));
  return n === undefined ? undefined : d.probes.find(q => q.kind === 'v' && q.at && t.netOf.get(pkey(q.at[0], q.at[1])) === n);
}
/** Add a scope probe unless one already shows that net or current: then say which, select it and flash its point. */
export function probeOnce(p: BscProbe): boolean {
  const have = existingProbe(p);
  if (!have) { S.addProbe(p); return true; }
  showToast(`${have.label} already shows this ${p.kind === 'i' ? 'current' : 'net'}`, 3000);
  C.select(['p:' + have.label]);
  const at = have.at || C.doc.peek().parts.find(q => q.id === have.part)?.pins[0];
  if (at) { C.highlight([], [at]); const h = C.highlights.peek(); setTimeout(() => { if (C.highlights.peek() === h) C.highlight([]); }, 1600); }
  return false;
}

let open: HTMLDivElement | null = null;
/** Removes the window listeners of the open menu (outside click, Esc). */
let release: (() => void) | null = null;
export function closeMenu() { release?.(); release = null; if (open) { open.remove(); open = null; } }
const escHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Show the part context menu at host-relative CSS px. */
export function showPartMenu(host: HTMLElement, x: number, y: number, partId: string) {
  closeMenu();
  if (!C.selection.peek().includes(partId)) C.select([partId]);
  const items: [string, string, () => void][] = [
    ['Assign model…', 'Dbl-click', () => openModelDialog(partId, 'library')],
    ['Quick model…', '', () => openModelDialog(partId, 'quick')],
    ['Rotate', 'Ctrl R', () => C.rotateSelection()],
    ['Mirror', 'Ctrl E', () => C.mirrorSelection()],
    ['Delete', 'Del', () => C.deleteSelection()],
    ...((): [string, string, () => void][] => {
      // a part already probed offers to remove that probe instead of adding a second one
      const want = partProbe(partId), have = want ? existingProbe(want) : undefined;
      return have ? [[`Remove probe ${have.label}`, '', () => C.applyOps({ op: 'del', ids: ['p:' + have.label] })]] : [['Add probe', '', () => probePart(partId)]];
    })(),
    ...(C.selection.peek().length > 1 || C.selection.peek().length === 1 ? [['Create subcircuit from selection', '', () => { inlineAsk({ label: 'Subcircuit sheet name', value: 'Subcircuit', hint: 'Enter to create · Esc to cancel', onCommit: n => C.createSubcircuitFromSelection(n) }, [x, y]); }] as [string, string, () => void]] : []),
    ['Properties', '', () => { uiRequest.value = { kind: 'edit', id: partId, t: Date.now() }; }],
  ];
  const m = document.createElement('div');
  m.className = 'bs-menu';
  m.setAttribute('role', 'menu');
  m.innerHTML = `<div class="bs-menu-head">${escHtml(partId)}</div>` + items.map(([l, k], i) => `<button role="menuitem" data-i="${i}"><span>${l}</span>${k ? `<kbd>${k}</kbd>` : ''}</button>`).join('');
  host.appendChild(m);
  const r = host.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(4, Math.min(x, r.width - w - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, r.height - h - 4)) + 'px';
  m.addEventListener('mousedown', e => e.stopPropagation());
  m.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const it = items[+b.dataset.i!];
    closeMenu();
    it[2]();
  });
  const off = (e: Event) => { if (!m.contains(e.target as Node)) closeMenu(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); } };
  // armed on the next tick so the click that opened the menu does not close it; closeMenu() (item click, another menu,
  // editor teardown) always removes both listeners, so an Escape later is not swallowed by a menu that is already gone
  let armed = true;
  setTimeout(() => { if (!armed) return; window.addEventListener('mousedown', off, true); window.addEventListener('keydown', esc, true); });
  release = () => { armed = false; window.removeEventListener('mousedown', off, true); window.removeEventListener('keydown', esc, true); };
  (m.querySelector('button') as HTMLButtonElement | null)?.focus();
  open = m;
}

/** Context menu for a net (wire, label, flag): probe it on the scope or add it to the logic analyzer. */
export function showNetMenu(host: HTMLElement, x: number, y: number, at: [number, number], netName: string) {
  showMenu(host, x, y, netName, [
    ['Add probe (scope)', '', () => probeOnce({ label: `V ${netName}`, kind: 'v', at })],
    ['Add to logic analyzer…', '', () => {
      inlineAsk({
        label: `Logic threshold for ${netName} (V)`, value: '1.65', kind: 'value', hint: '5 V CMOS 2.5 · 3.3 V CMOS 1.65 · TTL 1.4',
        validate: t => (isFinite(parseEng(t)) && parseEng(t) > 0 ? null : `"${t}" is not a voltage. Type for example 1.65.`),
        onCommit: t => S.addLogicProbe(at, `D ${netName}`, parseEng(t)),
      }, [x, y]);
    }],
  ]);
}

function showMenu(host: HTMLElement, x: number, y: number, head: string, items: [string, string, () => void][]) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'bs-menu';
  m.setAttribute('role', 'menu');
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  m.innerHTML = `<div class="bs-menu-head">${esc(head)}</div>` + items.map(([l, k], i) => `<button role="menuitem" data-i="${i}"><span>${esc(l)}</span>${k ? `<kbd>${k}</kbd>` : ''}</button>`).join('');
  host.appendChild(m);
  const r = host.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, r.width - m.offsetWidth - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, r.height - m.offsetHeight - 4)) + 'px';
  m.addEventListener('mousedown', e => e.stopPropagation());
  m.addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (!b) return; const it = items[+b.dataset.i!]; closeMenu(); it[2](); });
  const off = (e: Event) => { if (!m.contains(e.target as Node)) closeMenu(); };
  // Escape closes it like the part menu (it used to stay open until the next click)
  const escKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); } };
  let armed = true;
  setTimeout(() => { if (armed) { window.addEventListener('mousedown', off, true); window.addEventListener('keydown', escKey, true); } });
  release = () => { armed = false; window.removeEventListener('mousedown', off, true); window.removeEventListener('keydown', escKey, true); };
  (m.querySelector('button') as HTMLButtonElement | null)?.focus();
  open = m;
}

export const MENU_STYLE = `
.bs-editor .bs-menu { position: absolute; z-index: 8; min-width: 190px; padding: 4px 0; background: var(--surface); border: 1px solid var(--rule);
  border-radius: 2px; font-family: var(--font-sans); color: var(--text); }
.bs-editor .bs-menu-head { padding: 6px 12px 4px; font-size: 11px; font-weight: 600; color: var(--muted); letter-spacing: .06em; }
.bs-editor .bs-menu button { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 16px; padding: 6px 12px;
  background: none; border: 0; color: inherit; font: 500 13px var(--font-sans); text-align: left; cursor: pointer; white-space: nowrap; }
.bs-editor .bs-menu button:hover, .bs-editor .bs-menu button:focus { background: var(--raised); outline: none; }
.bs-editor .bs-menu kbd { font: 500 11px var(--font-sans); color: var(--muted); }
`;
