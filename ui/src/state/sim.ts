// Live engine state: running, speed, time, latest frame, traces, diagnostics. Owned by the editor agent (AG4).
// The engine follows the document through circuit.onChange: params -> setParam (no restart), topology -> edit (state kept).
import { signal, computed, batch } from '@preact/signals';
import type { BscDoc, BscProbe, Diag, Frame, LiveEngine, Pt } from '../engine/types';
import { pkey, sheetPinAt } from '../engine/types';
import { wireCurrents, buildTopology } from '../engine/topology';
import { JsEngine } from '../engine/js/JsEngine';
import { WasmEngine, wasmAvailable, loadWasmModule } from '../engine/wasm';
import { doc, root, sheetPath, docDiags, topology, onChange, applyOps, type Author } from './circuit';
import { flatten, hasSheets, pathPrefix, withAuxLabels, type FlatResult } from '../editor/flatten';
import { digitalReset, digitalRecord, digitalTick } from '../logic/digital';
import { pushConsole, showToast } from './ui';

export interface LiveFrame extends Frame {
  /** wire currents, index = doc.wires index, positive from end a to end b */
  wireI: Float64Array<ArrayBufferLike>;
  /** increments on every new frame */
  seq: number;
}

export interface TraceStore {
  /** capacity */
  H: number;
  t: Float64Array;
  /** per probe (same order as probes) */
  v: Float64Array[];
  head: number;
  count: number;
}
export interface Traces { probes: BscProbe[]; store: TraceStore; window: number; version: number }

/* ------------------------------------------------------------ signals */
export const running = signal(true);
/** simulated seconds per wall second */
export const speed = signal(doc.peek().sim.speed || 0.01);
export const time = signal(0);
export const dt = signal(doc.peek().sim.dt || 20e-6);
/** latest frame, updated every animation frame while running (canvas reads it with .peek()) */
export const frame = signal<LiveFrame | null>(null);
/** same frame, updated at most 10 times per second (for panels and tables) */
export const frameSlow = signal<LiveFrame | null>(null);
export const stepsPerFrame = signal(0);
export const usPerStep = signal(0);
export const fps = signal(0);
export const engineName = signal<'js' | 'wasm'>('js');
/** true when the engine cannot advance (errors in diags) */
export const halted = signal(false);
/** true when the engine cannot keep up with the requested speed */
export const lagging = signal(false);
/** Newton iterations in the last step (JS engine) */
export const iterations = signal(0);

const loadDiags = signal<Diag[]>([]);
const runDiags = signal<Diag[]>([]);
const engineDiags = signal<Diag[]>([]);
/** Every diagnostic: editor (file / op), engine load (pre-solve checks), runtime (E_NEWTON, ...). Exact engine messages. */
export const diags = computed<Diag[]>(() => [...docDiags.value, ...engineDiags.value, ...loadDiags.value, ...runDiags.value]);

const H = 2400;
function newStore(n: number): TraceStore { return { H, t: new Float64Array(H), v: Array.from({ length: n }, () => new Float64Array(H).fill(NaN)), head: 0, count: 0 }; }
export const traces = signal<Traces>({ probes: doc.peek().probes, store: newStore(doc.peek().probes.length), window: (doc.peek().sim.speed || 0.01) * 6, version: 0 });

/* ------------------------------------------------------------ engine */
let engine: LiveEngine = new JsEngine();
let seq = 0;
let wireBuf: Float64Array = new Float64Array(0);
let acc = 0;
let nextSample = 0;
let lastSlow = 0;
let lastTraceSig = 0;

/** The document the engine runs: the root, flattened when it has sheets. */
let engineDoc: BscDoc = root.peek();
let flat: FlatResult | null = null;
let flatIndex = new Map<string, number>();
function engineInput(r: BscDoc): BscDoc {
  if (hasSheets(r)) {
    flat = flatten(r);
    flatIndex = new Map(flat.doc.parts.map((p, i) => [p.id, i]));
    engineDoc = flat.doc;
  } else { flat = null; engineDoc = withAuxLabels(r); }
  return engineDoc;
}

/** Engine frame mapped onto the sheet being viewed (identity for the root). */
function viewFrame(f: Frame): Frame {
  const path = sheetPath.peek();
  if (!flat || !path.length) return f;
  const prefix = pathPrefix(path), off = flat.offsets.get(prefix);
  if (!off) return { ...f, netOfPoint: new Map(), pinI: doc.peek().parts.map(p => p.pins.map(() => NaN)) };
  const net = new Map<string, number>();
  for (const k of topology.peek().netOf.keys()) {
    const [x, y] = k.split(',').map(Number);
    const n = f.netOfPoint.get(pkey(x + off[0], y + off[1]));
    if (n !== undefined) net.set(k, n);
  }
  const pinI = doc.peek().parts.map(p => { const i = flatIndex.get(prefix + p.id); return i !== undefined && f.pinI[i] ? f.pinI[i] : p.pins.map(() => 0); });
  const extra: Record<string, Record<string, number>> = {};
  if (f.extra) for (const p of doc.peek().parts) { const e = f.extra[prefix + p.id]; if (e) extra[p.id] = e; }
  return { ...f, netOfPoint: net, pinI, extra };
}

const topoCache = new WeakMap<BscDoc, ReturnType<typeof buildTopology>>();
/** Current into each sheet pin of the viewed doc (sum of the child's pin currents on the port's net). */
function sheetPinCurrents(raw: Frame): Map<string, number> | undefined {
  const d = doc.peek();
  if (!flat || !d.sheets || !d.sheets.length) return undefined;
  const prefix = pathPrefix(sheetPath.peek());
  const out = new Map<string, number>();
  for (const sh of d.sheets) {
    const child = sh.doc as BscDoc | undefined;
    if (!child) continue;
    let ct = topoCache.get(child);
    if (!ct) { ct = buildTopology(child); topoCache.set(child, ct); }
    const cp = prefix + sh.id + '/';
    const sum = new Map<number, number>();
    child.parts.forEach((p, i) => {
      const fi = flatIndex.get(cp + p.id);
      const pi = fi !== undefined ? raw.pinI[fi] : undefined;
      if (!pi) return;
      ct.pinNets[i].forEach((n, j) => sum.set(n, (sum.get(n) || 0) + (pi[j] || 0)));
    });
    for (const sp of sh.pins || []) {
      const port = (child.ports || []).find(po => po.name === sp.name);
      if (!port) continue;
      const n = ct.netOf.get(pkey(port.at[0], port.at[1]));
      const at = sheetPinAt(sh, sp);
      if (n !== undefined) out.set(pkey(at[0], at[1]), sum.get(n) || 0);
    }
  }
  return out;
}

function publishFrame(force = false) {
  const raw = engine.frame();
  const f = viewFrame(raw);
  const d = doc.peek();
  wireBuf = wireCurrents(d, topology.peek(), f.pinI, wireBuf, sheetPinCurrents(raw));
  const lf: LiveFrame = { ...f, wireI: wireBuf, seq: ++seq };
  const now = performance.now();
  batch(() => {
    frame.value = lf;
    time.value = f.t;
    // Panels (measurements, inspector, sim time) at ~30 Hz: smooth to the eye, still cheap because the
    // measurements table is virtualized and only visible rows re-render.
    if (force || now - lastSlow > 33) { lastSlow = now; frameSlow.value = lf; }
  });
}

/** 'wasm' when the WASM module loaded; each document load tries it first and falls back to JS per document. */
let preferred: 'js' | 'wasm' = 'js';
let wasmMod: any = null;

function loadEngine(r: BscDoc) {
  const d = engineInput(r);
  if (preferred === 'wasm' && wasmMod && engine.name !== 'wasm') { engine.dispose?.(); engine = new WasmEngine(wasmMod); }
  let ld = engine.load(d);
  let ed: Diag[] = [];
  if (engine.name === 'wasm' && ld.some(x => x.severity === 'error')) {
    // the WASM engine cannot run this circuit; if the JS engine can, use it and show why (never silently)
    const js = new JsEngine();
    const jd = js.load(d);
    if (!jd.some(x => x.severity === 'error')) {
      ed = ld.filter(x => x.severity === 'error').map(x => ({ ...x, severity: 'warning' as const, message: `WASM engine: ${x.message} Using the JS live engine for this circuit.` }));
      engine.dispose?.();
      engine = js;
      ld = jd;
    }
  }
  batch(() => {
    engineName.value = engine.name as 'js' | 'wasm';
    engineDiags.value = ed;
    loadDiags.value = ld;
    scriptDiagsToConsole(ld);
    runDiags.value = [];
    halted.value = !engine.runnable();
    dt.value = engine.dt();
  });
  acc = 0;
  resetTraces();
  digitalReset(engine, engineDoc, false);
  digitalRecord(engine, engineDoc, engine.frame());
  publishFrame(true);
}

/** Engine edits slower than this (ms) switch to coalesced edits. */
const SLOW_EDIT_MS = 150;
let lastEditMs = 0;
let pendingEdit: { doc: BscDoc; timer: ReturnType<typeof setTimeout> } | null = null;
/** True while a coalesced engine edit is waiting (the frame is cleared so stale currents are never drawn). */
export const editPending = signal(false);
function runEdit(d: BscDoc) {
  const t0 = performance.now();
  editEngine(d);
  syncProbes(engineDoc);
  lastEditMs = performance.now() - t0;
}
function scheduleEdit(d: BscDoc) {
  if (pendingEdit) clearTimeout(pendingEdit.timer);
  pendingEdit = { doc: d, timer: setTimeout(flushEdit, 250) };
  if (!editPending.peek()) batch(() => { editPending.value = true; frame.value = null; });
}
/** Apply a coalesced engine edit now (also called before anything that needs the engine in step with the document). */
export function flushEdit() {
  if (!pendingEdit) return;
  const { doc: d, timer } = pendingEdit;
  clearTimeout(timer);
  pendingEdit = null;
  runEdit(root.peek() === d ? d : root.peek());
  editPending.value = false;
}

function editEngine(r: BscDoc) {
  lastEditT = engine.frame().t;
  // running on the JS fallback because WASM could not run an earlier version (e.g. no ground yet): try WASM again
  if (preferred === 'wasm' && wasmMod && engine.name !== 'wasm') { loadEngine(r); return; }
  const ld = engine.edit(engineInput(r));
  // the edit made the circuit impossible for WASM: reload, which falls back to JS when JS can run it (and says why)
  if (engine.name === 'wasm' && ld.some(x => x.severity === 'error')) { loadEngine(r); return; }
  // an edit may fix earlier runtime errors: keep only runtime warnings
  runDiags.value = runDiags.peek().filter(x => x.severity === 'warning');
  // while paused, one timestep refreshes pin currents so readouts are not stale
  if (!running.peek() && engine.runnable()) { const rr = engine.advance(engine.dt(), 50); drainConsole(); scriptDiagsToConsole(rr.diags); if (rr.diags.length) runDiags.value = [...runDiags.peek(), ...rr.diags]; }
  batch(() => {
    loadDiags.value = ld;
    scriptDiagsToConsole(ld);
    halted.value = !engine.runnable();
    dt.value = engine.dt();
  });
  digitalReset(engine, engineDoc, true);
  publishFrame(true);
}

/** Switch engines (e.g. 'wasm' when the pkg is present). Reloads the document. */
export async function useEngine(prefer?: 'js' | 'wasm') {
  if (prefer === 'js') { preferred = 'js'; engine.dispose?.(); engine = new JsEngine(); loadEngine(root.peek()); return; }
  try {
    wasmMod = await loadWasmModule();
    preferred = 'wasm';
  } catch (e) {
    preferred = 'js';
    engineDiags.value = [{ severity: 'warning', code: 'E_ENGINE', message: `WASM engine failed to load: ${e instanceof Error ? e.message : e}. Using the JS live engine.`, fix: 'Rebuild ui/src/engine/wasm/pkg with scripts/build-wasm.ps1.', parts: [], at: [], time: null, source: 'editor' }];
    return;
  }
  loadEngine(root.peek());
}

/* ------------------------------------------------------------ traces */
function resetTraces() {
  const d = engineDoc;
  traces.value = { probes: d.probes, store: newStore(d.probes.length), window: traces.peek().window, version: traces.peek().version + 1 };
  nextSample = 0;
}
function syncProbes(d: BscDoc) {
  const t = traces.peek();
  if (t.probes === d.probes) return;
  const old = new Map(t.probes.map((p, i) => [p.label, t.store.v[i]]));
  const v = d.probes.map(p => old.get(p.label) || new Float64Array(H).fill(NaN));
  traces.value = { probes: d.probes, store: { ...t.store, v }, window: t.window, version: t.version + 1 };
}

/** Value of a probe in a frame (NaN when it cannot be resolved). */
export function probeValue(p: BscProbe, f: Frame, d: BscDoc = engineDoc): number {
  const v = (at?: Pt) => { if (!at) return NaN; const n = f.netOfPoint.get(pkey(at[0], at[1])); return n === undefined ? NaN : f.nodeV[n]; };
  if (p.kind === 'v') return v(p.at);
  if (p.kind === 'vd') return v(p.at) - v(p.ref);
  if (p.kind === 'i') { const i = d.parts.findIndex(q => q.id === p.part); const pi = i >= 0 ? f.pinI[i] : undefined; return pi ? pi[0] : NaN; }
  return NaN;
}

function sample(force = false) {
  const tr = traces.peek();
  const f = engine.frame();
  if (!force && f.t < nextSample) return;
  nextSample = f.t + tr.window / H;
  const s = tr.store, h = s.head, d = engineDoc;
  s.t[h] = f.t;
  tr.probes.forEach((p, j) => { s.v[j][h] = probeValue(p, f, d); });
  s.head = (h + 1) % H;
  s.count = Math.min(s.count + 1, H);
}

/* ------------------------------------------------------------ controls */
export function play() { running.value = true; }
export function pause() { running.value = false; }
export function toggle() { running.value = !running.peek(); }
/** Advance n timesteps while paused. */
export function step(n = 50) {
  running.value = false;
  flushEdit();
  if (!engine.runnable()) return;
  const rep = engine.advance(n * engine.dt(), 200);
  handleReport(rep.diags, rep.halted);
  sample(true);
  digitalRecord(engine, engineDoc, engine.frame());
  digitalTick();
  publishFrame(true);
  bumpTraces();
}
/** Restart from t = 0 with the current document. */
export function reset() { loadEngine(root.peek()); }
export function setSpeed(s: number) {
  speed.value = Math.max(1e-7, Math.min(10, s));
  const t = traces.peek();
  traces.value = { ...t, window: speed.peek() * 6, version: t.version + 1 };
  acc = 0;
}
export function setWindow(w: number) { const t = traces.peek(); traces.value = { ...t, window: w, version: t.version + 1 }; }
/** Add a probe to the document (one undo step) and to the scope. */
export function addProbe(p: BscProbe, author: Author = 'user') { applyOps({ op: 'probe', probe: p }, author); }
/** Live parameter edit: goes through applyOps (undo + activity) and reaches the engine via setParam, no restart. */
export function setParam(id: string, key: string, value: unknown, author: Author = 'user') {
  applyOps({ op: 'set', id, key, value }, author, { merge: `${author}|${id}.${key}` });
}
/** Canvas reports its frame rate here. */
export function reportFps(v: number) { fps.value = v; }

/** Sim time of the last live edit; an engine that cannot continue from the edited state restarts once (see below). */
let lastEditT: number | null = null;
function handleReport(nd: Diag[], halt?: boolean) {
  drainConsole();
  scriptDiagsToConsole(nd);
  // The engine sometimes cannot continue from the state carried over by Live::edit (e.g. a ctrl block's outputs
  // restart while a converter is switching) and fails with E_TIMESTEP / E_NEWTON right after the edit. Rather than
  // leaving the user halted, restart once from t = 0 with the edited circuit and say so.
  if (halt && lastEditT !== null && engine.frame().t - lastEditT < 2e-3 && nd.some(d => d.code === 'E_TIMESTEP' || d.code === 'E_NEWTON')) {
    const at = engine.frame().t;
    lastEditT = null;
    loadEngine(root.peek());
    // not a problem with the circuit: say what happened once, plainly, and keep the details in the console
    showToast('Simulation restarted from t = 0 to apply your change.');
    pushConsole('', `Restarted from t = 0 after an edit: the engine could not continue from the previous state (${nd[0].code} at t = ${(at * 1e3).toFixed(3)} ms). ${nd[0].message}`, 'log', at);
    return;
  }
  if (nd.length) runDiags.value = [...runDiags.peek(), ...nd].slice(-50);
  if (halt) halted.value = true;
}
function bumpTraces() {
  const t = traces.peek();
  traces.value = { ...t, version: t.version + 1 };
}

/* ------------------------------------------------------------ console (ctrl print / log, script errors) */
/** Most lines pushed per drain; a chatty controller (log every step) would otherwise flood the Console panel. */
const CONSOLE_MAX_PER_DRAIN = 200;
/** Move the engine's ctrl log() / print lines to the Console panel (AG3, ui.ts pushConsole). */
export function drainConsole() {
  const take = (engine as any).takeLogs as (() => { t: number; part: string; text: string }[]) | undefined;
  if (typeof take !== 'function') return;
  let logs: { t: number; part: string; text: string }[];
  try { logs = take.call(engine) || []; } catch (e) { console.error('takeLogs failed', e); return; }
  if (!logs.length) return;
  if (logs.length > CONSOLE_MAX_PER_DRAIN) {
    const dropped = logs.length - CONSOLE_MAX_PER_DRAIN;
    pushConsole(String(logs[0].part), `… ${dropped} earlier console lines in this frame were dropped (more than ${CONSOLE_MAX_PER_DRAIN} per frame)`, 'log', logs[0].t);
    logs = logs.slice(-CONSOLE_MAX_PER_DRAIN);
  }
  for (const l of logs) pushConsole(String(l.part), String(l.text), 'log', typeof l.t === 'number' ? l.t : undefined);
}
/** Script errors (E_SCRIPT: ctrl compile / runtime errors) also go to the Console panel as errors. */
function scriptDiagsToConsole(ds: Diag[]) {
  for (const d of ds) if (d.code === 'E_SCRIPT') pushConsole(d.parts[0] || 'ctrl', d.message, 'error', d.time ?? undefined);
}

/* ------------------------------------------------------------ document follow */
onChange(e => {
  const d = e.root;
  if (e.kind === 'load') {
    if (pendingEdit) { clearTimeout(pendingEdit.timer); pendingEdit = null; editPending.value = false; }
    lastEditMs = 0;
    batch(() => { if (d.sim.speed) setSpeed(d.sim.speed); });
    loadEngine(d);
    return;
  }
  if (e.kind === 'topology') {
    // big documents: an engine edit can take a second; rapid edits (drags, nudges, AI batches) are coalesced into
    // one edit after a short quiet time instead of freezing the canvas once per edit
    if (lastEditMs > SLOW_EDIT_MS) { scheduleEdit(d); return; }
    runEdit(d);
    return;
  }
  if (e.kind === 'params') {
    let bad: Diag | null = null;
    const prefix = flat ? pathPrefix(e.path) : '';
    if (flat) engineInput(d); // keep the flat copy (ids, probes) in step with the root
    // non-numeric values (ctrl code, model names, kinds, colours) need the engine to rebuild the part: edit with the
    // whole document (state kept where nets and parts survive), so new code runs at once and its E_SCRIPT errors surface
    if (!e.ops.length || e.ops.some(op => op.op === 'set' && typeof op.value !== 'number' && typeof op.value !== 'boolean')) { editEngine(d); return; }
    for (const op of e.ops) {
      if (op.op !== 'set') continue;
      const r = engine.setParam(prefix + op.id, op.key, op.value);
      if (r) bad = r;
    }
    // replace previous E_PARAM diags for these parts
    const ids = new Set(e.ops.map(o => (o.op === 'set' ? o.id : '')));
    loadDiags.value = [...loadDiags.peek().filter(x => !(x.code === 'E_PARAM' && x.parts.some(p => ids.has(p)))), ...(bad ? [bad] : [])];
    halted.value = !engine.runnable() || loadDiags.peek().some(x => x.severity === 'error');
    if (!running.peek()) publishFrame(true);
    return;
  }
  // meta: probes, sim settings, sheet navigation (view changed: remap the frame)
  if (flat || hasSheets(d)) engineInput(d); else engineDoc = d;
  syncProbes(engineDoc);
  if (e.ops.some(o => o.op === 'probe' || o.op === 'del')) digitalReset(engine, engineDoc, true);
  if (!e.ops.length) publishFrame(true);
  if (e.doc.sim !== e.prev.sim && e.doc.sim.speed && e.doc.sim.speed !== e.prev.sim.speed) setSpeed(e.doc.sim.speed);
});

/* ------------------------------------------------------------ loop */
let last = performance.now();
/** Wall time of the last simulation tick in ms (engine + frame publish + traces), smoothed. */
export const tickMs = signal(0);
let tickAvg = 0, tickPub = 0;
function tick(now: number) {
  const tStart = performance.now();
  if (pendingEdit) { last = now; requestAnimationFrame(tick); return; }
  const dtw = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (running.peek() && engine.runnable()) {
    const sp = speed.peek();
    acc += sp * dtw;
    const tr = traces.peek();
    const edt = engine.dt();
    const chunks = Math.max(1, Math.min(24, Math.ceil(acc / (tr.window / H)), Math.floor(acc / edt)));
    const budget = 10;
    const t0 = performance.now();
    let steps = 0, wall = 0, halt = false;
    const newDiags: Diag[] = [];
    for (let c = 0; c < chunks; c++) {
      const left = budget - (performance.now() - t0);
      if (left <= 0.5) break;
      const rep = engine.advance(acc / (chunks - c), left);
      steps += rep.steps; wall += rep.wallMs;
      acc -= rep.simTime;
      if (rep.diags.length) newDiags.push(...rep.diags);
      sample();
      digitalRecord(engine, engineDoc, engine.frame());
      if (rep.halted) { halt = true; break; }
    }
    const lag = acc > sp * 0.1;
    if (lag) acc = 0;
    batch(() => {
      handleReport(newDiags, halt);
      stepsPerFrame.value = steps;
      if (steps) usPerStep.value = usPerStep.peek() * 0.8 + 0.2 * (wall * 1000 / steps);
      if (lagging.peek() !== lag) lagging.value = lag;
      const it = (engine as any).iters;
      if (typeof it === 'number') iterations.value = it;
    });
    publishFrame();
    if (now - lastTraceSig > 33) { lastTraceSig = now; bumpTraces(); digitalTick(); }
  }
  tickAvg = tickAvg * 0.9 + 0.1 * (performance.now() - tStart);
  if (now - tickPub > 500) { tickPub = now; tickMs.value = +tickAvg.toFixed(2); }
  requestAnimationFrame(tick);
}

// start
loadEngine(root.peek());
if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);
if (wasmAvailable() && !(typeof location !== 'undefined' && /[?&]engine=js/.test(location.search))) useEngine('wasm').catch(e => {
  engineDiags.value = [{ severity: 'warning', code: 'E_ENGINE', message: `WASM engine failed: ${e instanceof Error ? e.message : e}`, fix: 'Using the JS live engine.', parts: [], at: [], time: null, source: 'editor' }];
});

/* ------------------------------------------------------------ readouts */
/** Voltage at a grid point (NaN if not on a net). */
export function pointV(at: Pt, f: Frame | null = frame.peek()): number {
  if (!f) return NaN;
  const n = f.netOfPoint.get(pkey(at[0], at[1]));
  return n === undefined ? NaN : f.nodeV[n];
}
/** V, I, P for a part: two-pin = across pins 1-2 and current into pin 1; regulators = output side. */
export function partReading(id: string, f: Frame | null = frame.peek()): { v: number; i: number; p: number; pinV: number[]; pinI: number[] } | null {
  if (!f) return null;
  const d = doc.peek();
  const k = d.parts.findIndex(p => p.id === id);
  if (k < 0) return null;
  const part = d.parts[k];
  const pinV = part.pins.map(q => pointV(q, f));
  const pinI = Array.from(f.pinI[k] || part.pins.map(() => 0));
  let v: number, i: number, p: number;
  if (part.type === 'reg') { v = pinV[1] - pinV[2]; i = -pinI[1]; p = pinI.reduce((s, c, j) => s + c * pinV[j], 0); }
  else if (part.pins.length === 1) { v = pinV[0]; i = pinI[0]; p = 0; }
  else if (part.pins.length === 2) { v = pinV[0] - pinV[1]; i = pinI[0]; p = v * i; }
  else { v = pinV[0] - pinV[pinV.length - 1]; i = pinI[0]; p = pinI.reduce((s, c, j) => s + c * (pinV[j] || 0), 0); }
  return { v, i, p, pinV, pinI };
}

/** V / I / P per part id, refreshed at 10 Hz (measurements table, inspector). */
export const readings = computed<Record<string, { v: number; i: number; p: number }>>(() => {
  const f = frameSlow.value;
  const out: Record<string, { v: number; i: number; p: number }> = {};
  if (!f) return out;
  for (const part of doc.value.parts) {
    if (part.type === 'gnd') continue;
    const r = partReading(part.id, f);
    if (r) out[part.id] = { v: r.v, i: r.i, p: r.p };
  }
  return out;
});
/** Number of nets (nodes) in the circuit. */
export const nodeCount = computed(() => topology.value.nNets);

/** Unit of a probe ('V' for v / vd, 'A' for i). */
export const probeUnit = (p: BscProbe) => (p.kind === 'i' ? 'A' : 'V');

/** Chronological copy of the trace ring buffer: one series per probe (for scope panels). `tr` index = colour --tr(k % 6 + 1). */
export function traceSeries(): { label: string; unit: string; color: string; t: Float64Array; v: Float64Array }[] {
  const tr = traces.peek(), s = tr.store, n = s.count;
  const start = (s.head - n + s.H) % s.H;
  const t = new Float64Array(n);
  for (let k = 0; k < n; k++) t[k] = s.t[(start + k) % s.H];
  return tr.probes.map((p, j) => {
    const v = new Float64Array(n), src = s.v[j];
    for (let k = 0; k < n; k++) v[k] = src ? src[(start + k) % s.H] : NaN;
    return { label: p.label, unit: probeUnit(p), color: `var(--tr${(j % 6) + 1})`, t, v };
  });
}

/** Transient parameter change straight to the engine, not recorded in the document (momentary push buttons). */
export function pressParam(id: string, key: string, value: unknown) {
  const d = engine.setParam(id, key, value);
  if (d) runDiags.value = [...runDiags.peek(), d].slice(-50);
  if (!running.peek()) publishFrame(true);
}

/** Add a net to the logic analyzer (probe with logic: true), thresholded at `thr` volts (family threshold). */
export function addLogicProbe(at: Pt, label: string, thr = 1.65, author: Author = 'user') {
  applyOps({ op: 'probe', probe: { label, kind: 'v', at, logic: true, thr } as any }, author);
}
export { digital } from '../logic/digital';
