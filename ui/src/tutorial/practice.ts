// The practice circuit and everything that keeps the tour away from the user's own work.
// The tour runs in its OWN tab (state/circuit openTab): the user's tab is stashed with its edits, undo history, view and
// selection, and comes back exactly as it was. The practice tab is never saved, autosaved or counted as unsaved, and
// the window state the tour changes (panes, view, dock tab, run state, speed, tool) is put back when the tour ends.
import * as C from '@/state/circuit';
import * as S from '@/state/sim';
import { viewMode, hiddenPanes, togglePane, scopeTab, sidePanel, dialog, openMenu, type Pane, type ViewMode } from '@/state/ui';
import { dockExtra } from '@/panels/dock-state';
import { openCats } from '@/panels/library/Library';
import { analysisKind } from '@/panels/analysis/state';
import { scopeCount, activeScope } from '@/panels/scope/scope-options';
import { currentSpeed } from '@/editor/signals';
import { recentItems } from '@/panels/library/place';
import type { BscDoc, BscPart, Pt } from '@/engine/types';
import type { Ctx } from './types';

/** Ids of the practice tab. State/circuit leaves them out of autosave and unsaved-changes asks. */
export const PRACTICE_NAME = 'Practice circuit';

/** The base circuit: a 1 V, 1 kHz sine source and a 100 nF capacitor, each with its ground. The resistor goes between. */
export function baseDoc(): BscDoc {
  return {
    bsc: 1, name: PRACTICE_NAME, sim: { dt: 1e-6, speed: 1e-3, vRange: 2, start: 'rest', simulate: { stop: 0.005, maxStep: 1e-6 } },
    parts: [
      { id: 'V1', type: 'vsin', pins: [[12, 8], [12, 12]], p: { amp: 1, freq: 1000 } },
      { id: 'C1', type: 'cap', pins: [[34, 8], [34, 12]], p: { c: 1e-7 } },
      { id: 'GND1', type: 'gnd', pins: [[12, 14]] }, { id: 'GND2', type: 'gnd', pins: [[34, 14]] },
    ],
    wires: [[12, 12, 12, 14], [34, 12, 34, 14]], labels: [], probes: [],
  } as unknown as BscDoc;
}
/** Where the resistor goes: its middle, and the grid box the dashed spot covers. */
export const R_AT: Pt = [26, 8];
export const R_BOX: [number, number, number, number] = [23, 6, 6, 4];

/* ------------------------------------------------------------------ circuit helpers */
const doc = () => C.doc.peek();
export const partOf = (type: string) => doc().parts.find(p => p.type === type);
const quiet = { history: false as const };

/** A clean practice circuit with the loop closed (a chapter that needs to start from nothing). */
export function freshLoop() { resetPractice(baseDoc()); ensureLoop(); scopeTab.value = 'scope'; dockExtra.value = 'none'; setSearchText(''); }

/** Idempotent set-ups: each makes sure the practice circuit has what a step needs, without an undo step. */
export function ensureResistor() {
  if (!partOf('res')) C.applyOps({ op: 'add', part: { type: 'res', at: R_AT } }, 'user', quiet);
}
export function ensureWireIn() {
  ensureResistor();
  const r = partOf('res')!;
  if (!joined('V1', 0, r.id, 0)) C.applyOps({ op: 'wire', a: [12, 8], b: r.pins[0], via: 'hv' }, 'user', quiet);
}
export function ensureLoop() {
  ensureWireIn();
  const r = partOf('res')!;
  if (!joined(r.id, 1, 'C1', 0)) C.applyOps({ op: 'wire', a: r.pins[1], b: [34, 8], via: 'hv' }, 'user', quiet);
}
/** Names the two nets IN and OUT (net labels, as in the manual's first tutorial). */
export function ensureLabels() {
  ensureLoop();
  const names = new Set(doc().labels.map(l => l.name));
  const r = partOf('res')!;
  if (!names.has('IN')) C.applyOps({ op: 'label', name: 'IN', at: [(12 + r.pins[0][0]) >> 1, 8] }, 'user', quiet);
  if (!names.has('OUT')) C.applyOps({ op: 'label', name: 'OUT', at: [(r.pins[1][0] + 34) >> 1, 8] }, 'user', quiet);
}
export function ensureProbes() {
  ensureLabels();
  if (doc().probes.length) return;
  const r = partOf('res')!;
  C.applyOps({ op: 'probe', probe: { label: 'V IN', kind: 'v', at: [(12 + r.pins[0][0]) >> 1, 8] } }, 'user', quiet);
  C.applyOps({ op: 'probe', probe: { label: 'V OUT', kind: 'v', at: [(r.pins[1][0] + 34) >> 1, 8] } }, 'user', quiet);
}

/** pin `a` of part `pa` and pin `b` of part `pb` are on one net (a wire, or a chain of wires, joins them) */
export function joined(pa: string, a: number, pb: string, b: number): boolean {
  const d = C.doc.value, t = C.topology.value;
  const i = d.parts.findIndex(p => p.id === pa), j = d.parts.findIndex(p => p.id === pb);
  if (i < 0 || j < 0) return false;
  const x = t.pinNets[i]?.[a], y = t.pinNets[j]?.[b];
  return x !== undefined && x === y;
}

export function makeCtx(): Ctx {
  return {
    part: type => C.doc.value.parts.find(p => p.type === type),
    pins: id => C.doc.value.parts.find(p => p.id === id)?.pins ?? [],
    joined,
    onPractice: () => practiceId !== null && C.activeDoc.value === practiceId,
  };
}

/* ------------------------------------------------------------------ the practice tab and the window state */
interface Snapshot {
  tab: number;
  view: ViewMode; hidden: Pane[]; dock: typeof dockExtra.value; scope: typeof scopeTab.value; side: typeof sidePanel.value;
  running: boolean; speed: number; cats: Set<string>; kind: typeof analysisKind.value; scopes: number; activeScope: number; dots: number; search: string; recent: typeof recentItems.value;
  focus: HTMLElement | null;
}
let practiceId: number | null = null;
let snap: Snapshot | null = null;

/** The library's search box (its text is part of what the user had open) */
const searchBox = () => document.querySelector<HTMLInputElement>('#lib-search');
const searchText = () => searchBox()?.value ?? '';
function setSearchText(t: string) { const i = searchBox(); if (i && i.value !== t) { i.value = t; i.dispatchEvent(new Event('input', { bubbles: true })); } }

/** Empty the library's search box (a step that asks for a search starts from an empty one). */
export const clearSearch = () => setSearchText('');

export const practiceTab = () => practiceId;
export const inPractice = () => practiceId !== null;

/** Open the practice circuit in its own tab (the user's tab is left exactly as it is). */
export function enterPractice(doc: BscDoc = baseDoc()): boolean {
  if (practiceId !== null && C.docs.peek().some(t => t.id === practiceId)) { if (C.activeDoc.peek() !== practiceId) C.switchTab(practiceId); return true; }
  const keep = practiceId !== null ? snap : null; // the practice tab was closed by the user: what the window was before the tour is still known
  snap = keep ?? {
    tab: C.activeDoc.peek(), view: viewMode.peek(), hidden: [...hiddenPanes.peek()], dock: dockExtra.peek(), scope: scopeTab.peek(), side: sidePanel.peek(),
    running: S.running.peek(), speed: S.speed.peek(), cats: new Set(openCats.peek()), kind: analysisKind.peek(), scopes: scopeCount.peek(), activeScope: activeScope.peek(), dots: currentSpeed.peek(), search: searchText(), recent: recentItems.peek(),
    focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
  };
  if (keep) { const cur = C.docs.peek().find(t => t.id === keep.tab); if (!cur) snap = { ...keep, tab: C.activeDoc.peek() }; }
  // a menu or dialog the user had open would sit under the tour: close it first
  if (openMenu.peek()) openMenu.value = null;
  if (dialog.peek()) dialog.value = null;
  const id = C.openTab(doc, null, 'user');
  if (id === null) { snap = null; return false; }
  practiceId = id;
  C.markPractice(id, true);
  viewMode.value = 'schematic';
  C.tool.value = { kind: 'select' };
  return true;
}

/** Load a fresh practice circuit into the practice tab (a chapter that needs a different start). */
export function resetPractice(doc: BscDoc = baseDoc()) {
  if (practiceId === null) { enterPractice(doc); return; }
  if (C.activeDoc.peek() !== practiceId) C.switchTab(practiceId);
  C.openDoc(doc, null, 'user');
  C.markPractice(practiceId, true);
}

/** Close the practice tab and put the window back as the user had it. */
export function leavePractice() {
  const id = practiceId, s = snap;
  practiceId = null; snap = null;
  if (id === null || !s) return;
  C.tool.value = { kind: 'select' };
  if (dialog.peek()) dialog.value = null;
  if (openMenu.peek()) openMenu.value = null;
  // back to the user's tab first, then close the practice one (closing the active tab would pick a neighbour)
  const mine = C.docs.peek().some(t => t.id === s.tab) ? s.tab : C.docs.peek().find(t => t.id !== id)?.id;
  if (mine !== undefined && C.activeDoc.peek() === id) C.switchTab(mine);
  C.markPractice(id, false);
  if (C.docs.peek().some(t => t.id === id)) C.closeTab(id);
  viewMode.value = s.view;
  for (const p of ['lib', 'side', 'dock'] as Pane[]) { const was = s.hidden.includes(p), now = hiddenPanes.peek().includes(p); if (was !== now) togglePane(p); }
  dockExtra.value = s.dock; scopeTab.value = s.scope; sidePanel.value = s.side; analysisKind.value = s.kind;
  openCats.value = new Set(s.cats);
  scopeCount.value = s.scopes; activeScope.value = s.activeScope; currentSpeed.value = s.dots; setSearchText(s.search); recentItems.value = s.recent;
  S.setSpeed(s.speed);
  if (s.running) S.play(); else S.pause();
  requestAnimationFrame(() => { (s.focus && s.focus.isConnected ? s.focus : document.querySelector<HTMLElement>('.bs-editor canvas[tabindex]'))?.focus({ preventScroll: true }); });
}

/** A pane that is hidden gets opened for the step that points at it (put back by leavePractice). */
export function openPane(p: Pane) { if (hiddenPanes.peek().includes(p)) togglePane(p); }
export type { BscPart };
