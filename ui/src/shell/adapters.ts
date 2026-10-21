// Adapter between the shell and the editor / engine modules (AG4: '@/state/circuit', '@/state/sim', '@/editor').
// Panels import from here only, so engine or API changes stay a one-file change.
import { signal, computed, effect, type Signal } from '@preact/signals';
import * as C from '@/state/circuit';
import * as S from '@/state/sim';
import type { BscDoc, BscPart, Diag as EDiag } from '@/engine/types';
import { logActivity, docTitle, docSaved, highlight as uiHighlight, activeTool, agentPresence, followAI, lastAuthor as uiLastAuthor, type Author } from '@/state/ui';
import type { AnalysisKind, AnalysisResult, Params, Series } from '@/panels/analysis/types';
import { synthesize } from '@/panels/analysis/synthetic';
import { engineTran, engineOp, engineStep, engineFft } from '@/panels/analysis/engineRun';
import { probeFromSeries, type NetMap } from '@/panels/analysis/tranCore';
import { parseEng } from './format';
import * as D from '@/agent/desktop';
import { wasmAvailable, loadWasmModule, toDiags } from '@/engine/wasm';
import { flatten, hasSheets, pathPrefix } from '@/editor/flatten';
import type { BscProbe } from '@/engine/types';

function resampleTo(t: ArrayLike<number>, v: ArrayLike<number>, to: ArrayLike<number>): Float64Array {
  const out = new Float64Array(to.length);
  let j = 0;
  for (let i = 0; i < to.length; i++) {
    while (j < t.length - 2 && t[j + 1] < to[i]) j++;
    const f = (to[i] - t[j]) / ((t[j + 1] - t[j]) || 1);
    out[i] = v[j] + (v[j + 1] - v[j]) * Math.max(0, Math.min(1, f));
  }
  return out;
}

// ---------- document ----------
export type Part = BscPart;
export type Doc = BscDoc;
export type Op = C.Op;
export type Diag = EDiag;
export interface Reading { v: number; i: number; p: number }
export interface Trace { name: string; unit: string; color: string; values: Float64Array; dt: number; /** which scope pane shows it (probe.scope, 0 = first) */ scope: number }

export const doc: Signal<Doc> = C.doc;
export const selection: Signal<string[]> = C.selection;
export const canUndo = C.canUndo;
export const canRedo = C.canRedo;
export const lastAuthor = C.lastAuthor;

export function applyOps(ops: Op[] | Op, author: Author = 'user', summary?: string) {
  return C.applyOps(ops, author, summary ? { summary } : {});
}
/** Parameter edit from a field or slider: consecutive edits of one key merge into one undo step. */
export function setParam(id: string, key: string, value: unknown, author: Author = 'user') { S.setParam(id, key, value, author); }
export function undo() { C.undo(); }
export function redo() { C.redo(); }
export function saveDocJson(): string { const s = C.serialize(); C.markSaved(docTitle.value); return s; }

// Mirror the editor's activity log into the shell's (which also holds runs, take-overs and AI presence events).
// AI-authored edits also drive the presence bar ("Following AI: <name> · <action>") until the agent goes quiet.
let presenceTimer: ReturnType<typeof setTimeout> | undefined;
function aiActive(name: string, action: string) {
  agentPresence.value = { name, action };
  clearTimeout(presenceTimer);
  presenceTimer = setTimeout(() => { if (agentPresence.peek()?.name === name) agentPresence.value = null; }, 4000);
}
C.onActivity(a => {
  logActivity(a.author as Author, a.summary, a.partIds);
  if (a.author.startsWith('ai:')) {
    aiActive(a.author.slice(3), a.summary);
    if (followAI.peek() && a.partIds.length) C.viewFocus(a.partIds);
  }
});
effect(() => { const c = C.aiCursor.value; if (c?.action) aiActive(c.name, c.action); });
// "last edited by AI" badges belong to the document that was open
C.onChange(e => { if (e.kind === 'load') uiLastAuthor.value = {}; });

effect(() => {
  const p = C.filePath.value;
  docTitle.value = p ? p.split(/[\\/]/).pop()! : (C.doc.value.name || 'untitled').replace(/[^\w.-]+/g, '_').toLowerCase() + '.bsc';
  docSaved.value = !C.dirty.value;
});

// ---------- document tabs (owned by the editor: circuit.docs / activeDoc / openTab / switchTab / closeTab) ----------
export const tabs = C.docs;
export const activeTab = C.activeDoc;
export function switchTab(id: number) { C.switchTab(id); }
/** Close a tab. A tab with unsaved changes closes only with force (the tab bar asks first); returns whether it closed. */
export function closeTab(id: number, force = false): boolean {
  const t = C.docs.peek().find(x => x.id === id);
  if (t?.dirty && !force) return false;
  C.closeTab(id);
  return true;
}
export function openDoc(d: Doc | object, fileName?: string, opts: { newTab?: boolean } = {}): boolean {
  if (opts.newTab) return C.openTab(d, fileName ?? null) !== null;
  return C.openDoc(d, fileName ?? null);
}
export function newDoc() {
  openDoc({ bsc: 1, name: 'untitled', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [], wires: [], labels: [], probes: [] }, undefined, { newTab: true });
}
/** Prefix for part ids inside an open child sheet ("S1/"), empty at the root. */
export const sheetPrefix = computed(() => C.sheetPath.value.map(s => s.id).join('/') + (C.sheetPath.value.length ? '/' : ''));

// ---------- simulation ----------
export const running = S.running;
export const speed = S.speed;
/** Sim time for display: follows the 10 Hz frame, never the per-frame signal. */
export const simTime = computed(() => S.frameSlow.value?.t ?? 0);
export const dt = S.dt;
export const diags = S.diags;
/** Status-bar figures sampled twice a second (the engine updates them every frame). */
export const fps = signal(0);
export const usPerStep = signal(0);
if (typeof window !== 'undefined') setInterval(() => {
  const f = S.fps.peek(), u = Math.round(S.usPerStep.peek() * 10) / 10;
  if (f !== fps.peek()) fps.value = f;
  if (u !== usPerStep.peek()) usPerStep.value = u;
}, 500);
export const engineName = S.engineName;
export const halted = S.halted;
export const nodeCount = computed(() => C.topology.value.nNets);
export const sim = {
  play: S.play, pause: S.pause, toggle: S.toggle,
  step: () => S.step(1), reset: S.reset, setSpeed: S.setSpeed,
};
export const isError = (d: Diag) => d.severity === 'error';

/** Live V / I / P of one part from the 10 Hz frame (read inside a component to subscribe at 10 Hz). */
export function readingOf(id: string): Reading | null {
  const f = S.frameSlow.value;
  if (!f) return null;
  const r = S.partReading(id, f);
  return r && isFinite(r.v) ? { v: r.v, i: r.i, p: r.p } : null;
}
export const frameSlow = S.frameSlow;

const TRV = ['var(--tr1)', 'var(--tr2)', 'var(--tr3)', 'var(--tr4)', 'var(--tr5)', 'var(--tr6)'];
/** Scope traces in time order, x relative to the newest sample (0 = now). */
// The scope follows the display: at most one update per animation frame (coalesced), so the trace
// scrolls smoothly instead of jumping at ~12 Hz.
const tracesSlow = signal(S.traces.peek());
let traceRaf = 0;
S.traces.subscribe(() => {
  if (traceRaf) return;
  const flush = () => { traceRaf = 0; tracesSlow.value = S.traces.peek(); };
  traceRaf = typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(flush) : (setTimeout(flush, 16) as unknown as number);
});
// Reused buffers: unrolling the ring buffer allocates nothing per frame unless the sample or probe count changes.
// A fresh wrapper object is still returned each time so the view redraws.
let xBuf = new Float64Array(0);
let vBufs: Float64Array[] = [];
export const scope = computed(() => {
  const tr = tracesSlow.value;
  const st = tr.store, n = st.count, H = st.H;
  if (xBuf.length !== n) xBuf = new Float64Array(n);
  if (vBufs.length !== tr.probes.length || (vBufs[0] && vBufs[0].length !== n)) vBufs = tr.probes.map(() => new Float64Array(n));
  const x = xBuf;
  const start = (st.head - n + H) % H;
  const tEnd = n ? st.t[(st.head - 1 + H) % H] : 0;
  for (let k = 0; k < n; k++) x[k] = st.t[(start + k) % H] - tEnd;
  const series: Trace[] = tr.probes.map((p, j) => {
    const v = vBufs[j], src = st.v[j];
    for (let k = 0; k < n; k++) v[k] = src ? src[(start + k) % H] : NaN;
    return { name: p.label, unit: p.kind === 'i' ? 'A' : 'V', color: TRV[j % TRV.length], values: v, dt: tr.window / H, scope: Math.max(0, Math.floor(Number(p.scope) || 0)) };
  });
  return { x, series, window: tr.window };
});

// ---------- editor ----------
export const editorReady = true;
export const editor = {
  place(type: string, variant?: string, model?: string, params?: Record<string, unknown>): boolean {
    activeTool.value = 'place';
    C.startPlacing(type, variant, model || params ? { ...(model ? { model } : {}), ...(params || {}) } : undefined);
    return true;
  },
  highlight(parts: string[], points: [number, number][] = []) { C.highlight(parts, points); uiHighlight.value = { parts, points }; },
  focus(parts: string[]) { if (parts.length) C.viewFocus(parts); },
  zoomIn() { C.zoomIn(); },
  zoomOut() { C.zoomOut(); },
  zoomFit() { C.viewFit(); },
  rotate() { C.rotateSelection(); },
  mirror() { C.mirrorSelection(); },
  deleteSelection() { C.deleteSelection(); },
  cut() { C.cutSelection(); },
  copy() { return C.copySelection(); },
  paste() { C.paste(); },
  hasClipboard() { return C.hasClipboard(); },
  setTool(t: string) { if (t === 'select' || t === 'wire' || t === 'probe' || t === 'label') C.setTool(t); },
  addProbe(partId: string) {
    const p = C.partById(partId);
    if (!p || !p.pins.length) return;
    if (C.doc.peek().probes.some(q => q.label === `V ${partId}`)) return;
    S.addProbe(p.pins.length >= 2 ? { label: `V ${partId}`, kind: 'vd', at: p.pins[0], ref: p.pins[1] } : { label: `V ${partId}`, kind: 'v', at: p.pins[0] });
  },
};
// keep the toolbar's active tool in sync with the editor's
effect(() => { activeTool.value = C.tool.value.kind; });

// ---------- analyses (Simulate button; real call goes through Tauri / WASM, AG2) ----------
/** The document analyses run on: the root, flattened when it has sheets (same as the live engine). */
export function analysisDoc(): { doc: Doc; offset: (at: [number, number]) => [number, number] } {
  const r = C.root.peek();
  if (!hasSheets(r)) return { doc: r, offset: at => at };
  const f = flatten(r);
  const o = f.offsets.get(pathPrefix(C.sheetPath.peek())) ?? [0, 0];
  return { doc: f.doc, offset: at => [at[0] + o[0], at[1] + o[1]] };
}

export async function runAnalysis(kind: AnalysisKind, params: Params, tran: Params = params, extra: BscProbe[] = []): Promise<AnalysisResult> {
  await new Promise(r => setTimeout(r, 0));
  const d = analysisDoc().doc;
  const n = (s: string | undefined, def: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : def; };
  if (D.isDesktop() && (kind === 'tran' || kind === 'op' || kind === 'ac' || kind === 'dc')) {
    const r = await nativeAnalysis(kind, params, d);
    // an accurate-mode (ngspice) transient: show the circuit's probes, named as in the schematic, instead of every
    // net at once (supplies and signals on one axis); clicking a net still adds its trace (cross-probe below)
    if (r.kind === 'tran' && (r as any).ngspice && Array.isArray((d as any).probes) && (d as any).probes.length) {
      const all = [...r.waves.series];
      const n0 = all.length;
      await probedFromSeries(all, r.waves.t.length, (d as any).probes as BscProbe[], d);
      if (all.length > n0) r.waves.series = all.slice(n0);
    }
    // cross-probe requests read the native run's own series; only a probe that resolves to none is run again
    // in the analysis pool on the same circuit
    if (r.kind === 'tran' && extra.length) {
      const missing = await probedFromSeries(r.waves.series, r.waves.t.length, extra, d);
      if (missing.length) {
        const j = await engineTran(d, n(params.stop, 0.2), n(params.maxStep, 1e-6), n(params.start, 0), missing, true);
        for (const s of j.series) r.waves.series.push({ ...s, values: resampleTo(j.t, s.values, r.waves.t) });
      }
    }
    return r;
  }
  switch (kind) {
    case 'tran': {
      const t0 = performance.now();
      const r = await engineTran(d, n(params.stop, 0.2), n(params.maxStep, 1e-6), n(params.start, 0), extra);
      return { kind, waves: { t: r.t, xUnit: 's', series: r.series }, elapsedMs: performance.now() - t0 };
    }
    case 'op': return engineOp(d);
    case 'step': return engineStep(d, params, tran);
    case 'fft': return engineFft(d, params, tran);
    case 'ac': case 'dc': {
      const r = await wasmSweep(kind, params, d);
      return r ?? ({ ...synthesize(kind, params), synthetic: true } as AnalysisResult);
    }
    default: return { ...synthesize(kind, params), synthetic: true } as AnalysisResult;
  }
}

/** Cross-probe traces ("I D_B1", "V N@…") from a full engine run (native / WASM tran: every net and part current),
 *  pushed onto `series` under the probe's label with the engine's own values; returns the probes no series resolves. */
export async function probedFromSeries(series: Series[], len: number, extra: BscProbe[], d: Doc): Promise<BscProbe[]> {
  // ngspice upper-cases node names (INA_REF_1k -> V(INA_REF_1K)): exact match first, then case-insensitive
  const up = (s: string) => s.toUpperCase();
  const find = (name: string) => (name.endsWith('.')
    ? series.find(s => s.name.startsWith(name)) ?? series.find(s => up(s.name).startsWith(up(name)))
    : series.find(s => s.name === name) ?? series.find(s => up(s.name) === up(name)))?.values as Float64Array | undefined;
  const map = extra.some(x => x.kind !== 'i') ? await netMapOf(d) : null;
  const missing: BscProbe[] = [];
  for (const x of extra) {
    if (series.some(s => s.name === x.label)) continue;
    const values = probeFromSeries(x, d, map, find, len);
    if (values) series.push({ name: x.label, unit: x.kind === 'i' ? 'A' : 'V', values }); else missing.push(x);
  }
  return missing;
}

/** bs-engine's net map of the circuit (WASM netMap), null when the pkg is missing or fails. */
async function netMapOf(d: Doc): Promise<NetMap | null> {
  if (!wasmAvailable()) return null;
  try { const m = await loadWasmModule(); return typeof m.netMap === 'function' ? m.netMap(JSON.stringify(d)) : null; }
  catch { return null; }
}

/** AC / DC sweep on the Rust engine compiled to WASM (bs-wasm `ac`, `dcSweep`). Null when the package is absent. */
async function wasmSweep(kind: 'ac' | 'dc', p: Params, d: Doc): Promise<AnalysisResult | null> {
  if (!wasmAvailable()) return null;
  const m = await loadWasmModule();
  const t0 = performance.now();
  const n = (s: string | undefined, def: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : def; };
  const sources = d.parts.filter(x => /^(vdc|vsin|vpulse|vpwl|idc|isin|battery)$/.test(x.type));
  const src = d.parts.some(x => x.id === p.source) ? p.source : (kind === 'dc' ? sources.find(x => x.type === 'vdc' || x.type === 'idc') ?? sources[0] : sources[0])?.id;
  if (!src) throw new Error(`The circuit has no source to ${kind === 'ac' ? 'drive the AC sweep' : 'sweep'}; add one or name it in the setup.`);
  const json = JSON.stringify(d);
  let r: any;
  try {
    r = kind === 'ac' ? m.ac(json, src, n(p.fStart, 1), n(p.fStop, 1e6), Math.max(1, Math.round(n(p.ppd, 50))))
      : m.dcSweep(json, src, n(p.start, 0), n(p.stop, 12), n(p.step, 0.01));
  } catch (e) {
    const ds = toDiags(e);
    C.docDiags.value = [...C.docDiags.peek().filter(x => x.source !== 'wasm-analysis'), ...ds.map(x => ({ ...x, source: 'wasm-analysis' }))];
    throw new Error(ds[0]?.message ?? 'The engine could not run the sweep.');
  }
  if (typeof r === 'string') r = JSON.parse(r);
  const ms = performance.now() - t0;
  const pick = <T extends { name: string }>(all: T[]): T[] => {
    // the requested output, else named nets (labels / probes), else the first few nodes
    const want = (p.out || '').trim();
    const byOut = all.filter(x => want && (x.name === want || x.name === `V(${want})` || x.name.toLowerCase() === want.toLowerCase()));
    if (byOut.length) return byOut;
    const named = all.filter(x => !/^V\(N@/.test(x.name) && !/^I\(/.test(x.name));
    return (named.length ? named : all).slice(0, 6);
  };
  // nodes with no small-signal response (supply rails, ground-tied nets) sit at the engine floor (about -6000 dB): leave them out
  const live = (x: { magDb: Float64Array }) => { let mx = -Infinity; for (const v of x.magDb) if (v > mx) mx = v; return mx > -200; };
  if (kind === 'ac') return { kind, elapsedMs: ms, bode: { f: Float64Array.from(r.f ?? []), series: pick((r.series ?? []).map((s: any) => ({ name: s.name, magDb: Float64Array.from(s.mag_db ?? s.magDb ?? []), phaseDeg: Float64Array.from(s.phase_deg ?? s.phaseDeg ?? []) })).filter(live)) } };
  const unit = d.parts.find(x => x.id === src)?.type.startsWith('i') ? 'A' : 'V';
  return { kind, elapsedMs: ms, waves: { t: Float64Array.from(r.t ?? []), xUnit: unit, series: pick((r.series ?? []).map((s: any) => ({ name: s.name, unit: s.unit, values: Float64Array.from(s.values ?? []) }))) } };
}

/** Native engine (bs-engine on a worker thread in the desktop app, AG2's `simulate` command). */
async function nativeAnalysis(kind: 'tran' | 'op' | 'ac' | 'dc', p: Params, d: Doc): Promise<AnalysisResult> {
  const t0 = performance.now();
  const args: Record<string, unknown> =
    kind === 'tran' ? { stop: p.stop, maxStep: p.maxStep } :
    kind === 'ac' ? { source: p.source, fStart: p.fStart, fStop: p.fStop, ptsPerDec: Number(p.ppd) || 20 } :
    kind === 'dc' ? { source: p.source, start: p.start, stop: p.stop, step: p.step } : {};
  let r: any;
  try { r = await D.simulate(JSON.stringify(d), kind, args); }
  catch (e) {
    const ds = Array.isArray(e) ? (e as Diag[]) : D.normalizeDiags(e);
    C.docDiags.value = [...C.docDiags.peek().filter(x => x.source !== 'native'), ...ds.map(x => ({ ...x, source: 'native' as const }))];
    throw new Error(ds[0]?.message ?? 'The native engine failed.');
  }
  // a successful run clears the previous run's errors
  if (C.docDiags.peek().some(x => x.source === 'native')) C.docDiags.value = C.docDiags.peek().filter(x => x.source !== 'native');
  const ms = performance.now() - t0;
  if (kind === 'ac') {
    return { kind, elapsedMs: ms, bode: { f: Float64Array.from(r.f ?? []), series: (r.series ?? []).map((s: any) => ({ name: s.name, magDb: Float64Array.from(s.mag_db ?? []), phaseDeg: Float64Array.from(s.phase_deg ?? []) })) } };
  }
  if (kind === 'op') {
    const rows: { name: string; value: number; unit: string }[] = [];
    (r.net_names ?? []).forEach((nm: string, i: number) => { if (nm && i > 0) rows.push({ name: `V(${nm})`, value: r.node_v[i], unit: 'V' }); });
    (r.part_ids ?? []).forEach((id: string, i: number) => {
      const pi = r.pin_i?.[i]; if (pi?.length) rows.push({ name: `I(${id})`, value: pi[0], unit: 'A' });
      if (typeof r.power?.[i] === 'number') rows.push({ name: `P(${id})`, value: r.power[i], unit: 'W' });
    });
    return { kind, elapsedMs: ms, op: { rows } };
  }
  // accurate-mode (ngspice) runs return every node and source inside the vendor subcircuits too
  // (V(XU9_A.21), V(A.XU9_A.XCLAWN.AG1#BRANCH_1_0), I(B.XU9_A.XCL_AMP.BGVO+), hundreds per op-amp): keep the
  // circuit's own nets and parts, so the plot shows the probes instead of a wall of model internals
  const internal = (name: string) => /^[VI]\((?:[AB]\.)?X[^.()]*\./i.test(name);
  return { kind, elapsedMs: ms, ngspice: r.engine === 'ngspice', waves: { t: Float64Array.from(r.t ?? []), xUnit: kind === 'tran' ? 's' : (C.doc.peek().parts.find(q => q.id === p.source)?.type?.startsWith('i') ? 'A' : 'V'),
    series: (r.series ?? []).filter((s: any) => !internal(String(s.name))).map((s: any) => ({ name: s.name, unit: s.unit, values: Float64Array.from(s.values ?? []) })) } } as AnalysisResult;
}

// Another circuit (open, example, tab switch): results and errors of analyses on the previous one no longer apply.
let lastRoot: unknown = null;
C.onChange(e => {
  if (e.kind !== 'load' || e.root === lastRoot) return;
  lastRoot = e.root;
  const stale = (x: Diag) => x.source === 'native' || x.source === 'wasm-analysis' || x.code === 'E_EXPORT' || x.code === 'E_MODEL';
  if (C.docDiags.peek().some(stale)) C.docDiags.value = C.docDiags.peek().filter(x => !stale(x));
});
