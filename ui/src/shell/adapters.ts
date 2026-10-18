// Adapter between the shell and the editor / engine modules (owned by AG4 / AG2).
// Until '@/state/circuit', '@/state/sim' and '@/editor' land on main this file provides local mock
// signals with the same shape. Switching to the real modules is a change to this file only.
import { signal, computed, type Signal } from '@preact/signals';
import { logActivity, docTitle, docSaved, highlight, type Author } from '@/state/ui';
import sampleCircuit from './samples/rectifier_ldo.json';

// ---------- document types (docs/ARCHITECTURE.md) ----------
export interface Part { id: string; type: string; variant?: string; model?: string; pins: [number, number][]; p: Record<string, unknown> }
export interface Doc {
  bsc: 1; name: string; category?: string; description?: string;
  sim?: { dt?: number; speed?: number; vRange?: number; simulate?: { stop?: number; maxStep?: number } };
  parts: Part[]; wires: [number, number, number, number][];
  labels?: { name: string; at: [number, number] }[];
  probes?: { label: string; kind: string; at?: [number, number]; part?: string }[];
}
export type Op =
  | { op: 'add_part'; part: Part }
  | { op: 'delete'; ids: string[] }
  | { op: 'set_param'; id: string; key: string; value: unknown }
  | { op: 'set_model'; id: string; model: string };

export interface Diag { severity: 'Error' | 'Warning'; code: string; message: string; fix: string; parts: string[]; at: [number, number][]; time?: number | null }
export interface Reading { v: number; i: number; p: number }
export interface Trace { name: string; unit: string; color: string; values: Float32Array; dt: number }

// ---------- document (mock of @/state/circuit) ----------
export const doc: Signal<Doc> = signal(structuredClone(sampleCircuit) as unknown as Doc);
export const selection = signal<string[]>([]);
const undoStack: Doc[] = [];
const redoStack: Doc[] = [];
export const canUndo = signal(false);
export const canRedo = signal(false);

function describe(op: Op): { summary: string; ids: string[] } {
  switch (op.op) {
    case 'add_part': return { summary: `Added ${op.part.id} (${op.part.type})`, ids: [op.part.id] };
    case 'delete': return { summary: `Deleted ${op.ids.join(', ')}`, ids: op.ids };
    case 'set_param': return { summary: `Set ${op.id}.${op.key} = ${String(op.value)}`, ids: [op.id] };
    case 'set_model': return { summary: `Set ${op.id} model ${op.model}`, ids: [op.id] };
  }
}

export function applyOps(ops: Op[], author: Author = 'user', summary?: string) {
  if (!ops.length) return;
  undoStack.push(doc.value); redoStack.length = 0;
  const d: Doc = structuredClone(doc.value);
  const ids: string[] = [];
  for (const op of ops) {
    ids.push(...describe(op).ids);
    if (op.op === 'add_part') d.parts.push(op.part);
    else if (op.op === 'delete') d.parts = d.parts.filter(p => !op.ids.includes(p.id));
    else if (op.op === 'set_param') { const p = d.parts.find(x => x.id === op.id); if (p) p.p[op.key] = op.value; }
    else if (op.op === 'set_model') { const p = d.parts.find(x => x.id === op.id); if (p) p.model = op.model; }
  }
  doc.value = d;
  docSaved.value = false;
  canUndo.value = true; canRedo.value = false;
  logActivity(author, summary ?? (ops.length === 1 ? describe(ops[0]).summary : `${ops.length} edits`), [...new Set(ids)]);
}
export function undo() {
  const d = undoStack.pop(); if (!d) return;
  redoStack.push(doc.value); doc.value = d;
  canUndo.value = undoStack.length > 0; canRedo.value = true;
  logActivity('user', 'Undo');
}
export function redo() {
  const d = redoStack.pop(); if (!d) return;
  undoStack.push(doc.value); doc.value = d;
  canRedo.value = redoStack.length > 0; canUndo.value = true;
  logActivity('user', 'Redo');
}
export function newDoc() {
  openDoc({ bsc: 1, name: 'untitled', parts: [], wires: [] }, 'untitled.bsc', { newTab: true });
}

// ---------- document tabs (shell-side; each tab keeps its own document) ----------
export interface DocTab { id: number; title: string; doc: Doc; saved: boolean }
let tabSeq = 1;
export const tabs = signal<DocTab[]>([{ id: 0, title: 'rectifier_ldo.bsc', doc: doc.value, saved: true }]);
export const activeTab = signal(0);

function stashActive() {
  tabs.value = tabs.value.map(t => (t.id === activeTab.value ? { ...t, title: docTitle.value, doc: doc.value, saved: docSaved.value } : t));
}
function loadTab(t: DocTab) {
  undoStack.length = 0; redoStack.length = 0; canUndo.value = false; canRedo.value = false;
  activeTab.value = t.id; doc.value = t.doc; selection.value = []; docTitle.value = t.title; docSaved.value = t.saved;
  sim.reset();
}
export function switchTab(id: number) {
  if (id === activeTab.value) return;
  const t = tabs.value.find(x => x.id === id); if (!t) return;
  stashActive(); loadTab(t);
}
export function closeTab(id: number) {
  const list = tabs.value;
  if (list.length <= 1) return;
  const i = list.findIndex(t => t.id === id);
  tabs.value = list.filter(t => t.id !== id);
  if (id === activeTab.value) loadTab(tabs.value[Math.max(0, i - 1)]);
}

export function openDoc(d: Doc, fileName?: string, opts: { newTab?: boolean } = {}) {
  const title = fileName ?? (d.name ? d.name.replace(/[^\w.-]+/g, '_').toLowerCase() + '.bsc' : 'untitled.bsc');
  if (opts.newTab) {
    stashActive();
    const t: DocTab = { id: tabSeq++, title, doc: d, saved: true };
    tabs.value = [...tabs.value, t];
    loadTab(t);
  } else {
    loadTab({ id: activeTab.value, title, doc: d, saved: true });
    stashActive();
  }
  logActivity('user', `Opened ${title}`);
}
export function saveDocJson(): string { docSaved.value = true; return JSON.stringify(doc.value, null, 2); }

// ---------- simulation (mock of @/state/sim) ----------
export const running = signal(true);
export const speed = signal(0.01);
export const simTime = signal(0);
export const dt = signal(20e-6);
export const diags = signal<Diag[]>([]);
export const stepRate = signal(50e-6);
export const fps = signal(60);
export const nodeCount = computed(() => {
  const pts = new Set<string>();
  for (const w of doc.value.wires) { pts.add(`${w[0]},${w[1]}`); pts.add(`${w[2]},${w[3]}`); }
  return Math.max(0, Math.min(doc.value.parts.length, Math.round(pts.size / 3)));
});

const TRACE_LEN = 1200;
const traceColors = ['var(--tr1)', 'var(--tr2)', 'var(--tr3)', 'var(--tr4)'];
export const traces = signal<Trace[]>([]);
export const readings = signal<Record<string, Reading>>({});

function mockReadings(t: number): Record<string, Reading> {
  const out: Record<string, Reading> = {};
  const w = 2 * Math.PI * 50;
  doc.value.parts.forEach((p, k) => {
    if (p.type === 'gnd') return;
    const ph = k * 0.7;
    const v = p.type === 'reg' ? 5 : p.type === 'vsin' ? 12 * Math.sin(w * t) : 9 + 0.4 * Math.sin(w * 2 * t + ph);
    const i = p.type === 'res' ? v / Number(p.p.r ?? 1000) : 0.0144 * (1 + 0.1 * Math.sin(w * t + ph));
    out[p.id] = { v, i, p: v * i };
  });
  return out;
}

function mockTraces(tEnd: number): Trace[] {
  const tdt = 60e-3 / TRACE_LEN;
  const mk = (f: (t: number) => number) => { const a = new Float32Array(TRACE_LEN); for (let n = 0; n < TRACE_LEN; n++) a[n] = f(tEnd - (TRACE_LEN - 1 - n) * tdt); return a; };
  const w = 2 * Math.PI * 50;
  return [
    { name: 'V in', unit: 'V', color: traceColors[0], dt: tdt, values: mk(t => 12 * Math.sin(w * t)) },
    { name: 'V rect', unit: 'V', color: traceColors[1], dt: tdt, values: mk(t => 9.6 + 0.5 * Math.abs(Math.sin(w * t)) - 0.3 * ((t * 100) % 1)) },
    { name: 'V LDO', unit: 'V', color: traceColors[2], dt: tdt, values: mk(() => 5) },
  ];
}

let raf = 0, last = 0, frames = 0, fpsT = 0;
function tick(now: number) {
  raf = requestAnimationFrame(tick);
  const el = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
  frames++; if (now - fpsT > 1000) { fps.value = frames; frames = 0; fpsT = now; }
  if (!running.value) return;
  simTime.value += el * speed.value;
  readings.value = mockReadings(simTime.value);
  traces.value = mockTraces(simTime.value);
}

export const sim = {
  play() { running.value = true; },
  pause() { running.value = false; },
  toggle() { running.value = !running.value; },
  step() { running.value = false; simTime.value += dt.value; readings.value = mockReadings(simTime.value); traces.value = mockTraces(simTime.value); },
  reset() { simTime.value = 0; readings.value = mockReadings(0); traces.value = mockTraces(0); },
  setSpeed(s: number) { speed.value = s; },
};

export function startMockSim() { if (!raf && typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(tick); }

// ---------- editor API (mock of @/editor) ----------
export const editorReady = false;
export const editor = {
  place(type: string, variant?: string, model?: string): boolean {
    // Real editor: enters placement mode with the part under the cursor.
    const n = doc.value.parts.filter(p => p.type === type).length + 1;
    const prefix: Record<string, string> = { res: 'R', cap: 'C', ind: 'L', diode: 'D', led: 'LED', nmos: 'M', pmos: 'M', npn: 'Q', pnp: 'Q', opamp: 'U', reg: 'U', comparator: 'U', vdc: 'V', vsin: 'V', vpulse: 'V', switch: 'SW' };
    const id = (prefix[type] ?? type.toUpperCase().slice(0, 2)) + n;
    applyOps([{ op: 'add_part', part: { id, type, variant, model, pins: [], p: {} } }], 'user', `Placed ${id}${model ? ' ' + model : ''} (${type}${variant ? ', ' + variant : ''})`);
    selection.value = [id];
    return true;
  },
  highlight(parts: string[], points: [number, number][] = []) { highlight.value = { parts, points }; },
  zoomIn() {}, zoomOut() {}, zoomFit() {},
  rotate() { if (selection.value.length) logActivity('user', `Rotated ${selection.value.join(', ')}`, selection.value); },
  mirror() { if (selection.value.length) logActivity('user', `Mirrored ${selection.value.join(', ')}`, selection.value); },
  deleteSelection() { if (selection.value.length) { applyOps([{ op: 'delete', ids: selection.value }]); selection.value = []; } },
  setTool(_t: string) {},
};

// ---------- analyses (Simulate button; real call goes through Tauri / WASM) ----------
import type { AnalysisKind, AnalysisResult, Params } from '@/panels/analysis/types';
import { synthesize } from '@/panels/analysis/synthetic';

export async function runAnalysis(kind: AnalysisKind, params: Params): Promise<AnalysisResult> {
  await new Promise(r => setTimeout(r, 0));
  return synthesize(kind, params);
}
