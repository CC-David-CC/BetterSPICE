// Logic analyzer data: digital edge recordings from two sources, shown as two groups.
//  1. Device channels: the engine's digital outputs (`digitalChannels()` / `takeDigital()`, e.g. "U3.q0", bus "U2.d").
//     When the engine does not export them (JS fallback, older WASM), the same channels are derived by thresholding
//     the device output pins at their logic threshold, with the same names.
//  2. Probed nets: probes with `logic: true` (user-chosen nets) thresholded at `thr` (family threshold).
// Owned by the editor agent (ui/src/logic). sim.ts calls `digitalReset` on load/edit, then `digitalRow` for every sample
// row and `digitalEdges` for the engine edges the live engine (worker) sends with each frame.
import { signal } from '@preact/signals';
import type { BscDoc, BscProbe, Pt } from '../engine/types';
import { CATALOG } from '../editor/symbols/catalog';

export interface DigitalTrace {
  name: string;
  /** 1 = bit, else bus width */
  width: number;
  group: 'device' | 'net' | 'bus';
  /** part id (device channels) */
  part?: string;
  /** edge ring buffer: time and new value (NaN = X/Z) */
  t: Float64Array;
  v: Float64Array;
  head: number;
  count: number;
  /** value before the oldest stored edge (for drawing the start of the window) */
  base: number;
  last: number;
  /** time of the first recorded value (nothing is drawn before it) */
  first: number;
}
export interface DigitalState { traces: DigitalTrace[]; source: 'engine' | 'threshold' | 'none'; version: number }

const CAP = 8192;
export const digital = signal<DigitalState>({ traces: [], source: 'none', version: 0 });

function mk(name: string, width: number, group: 'device' | 'net', part?: string): DigitalTrace {
  return { name, width, group, part, t: new Float64Array(CAP), v: new Float64Array(CAP), head: 0, count: 0, base: NaN, last: NaN, first: Infinity };
}
function push(tr: DigitalTrace, t: number, v: number) {
  if (t < tr.first) tr.first = t;
  if (Object.is(v, tr.last) || (Number.isNaN(v) && Number.isNaN(tr.last) && tr.count)) return;
  if (tr.count === CAP) tr.base = tr.v[tr.head]; // the oldest edge falls out: its value becomes the base
  tr.t[tr.head] = t; tr.v[tr.head] = v;
  tr.head = (tr.head + 1) % CAP;
  tr.count = Math.min(tr.count + 1, CAP);
  tr.last = v;
}
/** A trace made from edges (a bus grouped by the user): the last CAP edges are kept. */
export function traceFromEdges(name: string, width: number, e: { t: ArrayLike<number>; v: ArrayLike<number>; base: number }, first: number): DigitalTrace {
  const tr = mk(name, width, 'device');
  tr.group = 'bus';
  const n = e.t.length, skip = Math.max(0, n - CAP);
  tr.base = skip ? Number(e.v[skip - 1]) : e.base;
  for (let i = skip; i < n; i++) { tr.t[i - skip] = Number(e.t[i]); tr.v[i - skip] = Number(e.v[i]); }
  tr.count = n - skip; tr.head = tr.count % CAP;
  tr.last = n ? Number(e.v[n - 1]) : e.base;
  tr.first = first;
  return tr;
}
/** The edges of a trace as arrays in time order (for the decoders and measurements). */
export function edgesOf(tr: DigitalTrace): { t: Float64Array; v: Float64Array; base: number } {
  const t = new Float64Array(tr.count), v = new Float64Array(tr.count);
  const start = (tr.head - tr.count + CAP) % CAP;
  for (let k = 0; k < tr.count; k++) { const i = (start + k) % CAP; t[k] = tr.t[i]; v[k] = tr.v[i]; }
  return { t, v, base: tr.base };
}
/** Value of a trace at time t (NaN when unknown). */
export function valueAt(tr: DigitalTrace, t: number): number {
  let v = tr.base;
  const start = (tr.head - tr.count + CAP) % CAP;
  for (let k = 0; k < tr.count; k++) {
    const i = (start + k) % CAP;
    if (tr.t[i] > t) break;
    v = tr.v[i];
  }
  return v;
}
/** Iterate edges in time order: cb(time, value). */
export function forEachEdge(tr: DigitalTrace, cb: (t: number, v: number) => void) {
  const start = (tr.head - tr.count + CAP) % CAP;
  for (let k = 0; k < tr.count; k++) { const i = (start + k) % CAP; cb(tr.t[i], tr.v[i]); }
}

/* ------------------------------------------------------------ threshold fallback for device channels */
interface ThrChannel { trace: DigitalTrace; partIdx: number; pins: number[]; thr: (pinV: (k: number) => number) => number; cols: number[] }
const GATES = new Set(['not', 'and', 'or', 'nand', 'nor', 'xor']);
function deviceSpecs(doc: BscDoc): { name: string; width: number; part: string; partIdx: number; pins: number[]; thr: ThrChannel['thr'] }[] {
  const out: ReturnType<typeof deviceSpecs> = [];
  doc.parts.forEach((p, i) => {
    const P = { ...(CATALOG[p.type]?.params || {}), ...(p.p || {}) };
    const half = (v: any, d: number) => () => (typeof v === 'number' ? v : d) / 2;
    const add = (sig: string, pins: number[], thr: ThrChannel['thr']) => out.push({ name: `${p.id}.${sig}`, width: pins.length, part: p.id, partIdx: i, pins, thr });
    if (GATES.has(p.type)) add('out', [p.pins.length - 1], half(P.vdd, 5));
    else if (p.type === 'dff' || p.type === 'dlatch' || p.type === 'srlatch') { add('q', [2], half(P.vdd, 5)); add('qn', [3], half(P.vdd, 5)); }
    else if (p.type === 'jkff') { add('q', [5], half(P.vdd, 5)); add('qn', [6], half(P.vdd, 5)); }
    else if (p.type === 'tff') { add('q', [4], half(P.vdd, 5)); add('qn', [5], half(P.vdd, 5)); }
    else if (p.type === 'counter4') add('q', [1, 2, 3, 4], half(P.vdd, 5));
    else if (p.type === 'pwmgen') add('out', [1], half(P.vhi, 5));
    else if (p.type === 'timer555') add('out', [2], pv => (pv(7) - pv(0)) / 2 + pv(0));
    else if (p.type === 'comparator') add('out', [2], pv => (pv(3) + pv(4)) / 2);
    else if (p.type === 'ctrl') { const n = Math.round(Number(P.inputs ?? 2)), m = Math.round(Number(P.outputs ?? 2)); for (let k = 0; k < m; k++) add('out' + k, [n + k], half(P.vhi, 3.3)); }
    else if (p.type === 'adc') { const bits = Math.round(Number(P.bits ?? 8)); add('d', Array.from({ length: bits }, (_, k) => 2 + k), half(P.vhi ?? P.vref, 3.3)); }
  });
  return out;
}

let thrDevices: ThrChannel[] = [];
let netTraces: { trace: DigitalTrace; probe: BscProbe; col: number }[] = [];
/** the engine thresholds the probed nets on every step and sends their edges (digitalNetEdges): rows are not used */
let netsFromEngine = false;
const isLogicProbe = (p: BscProbe) => !!(p as any).logic && p.kind === 'v' && !!p.at;
const thrOf = (p: BscProbe) => (typeof (p as any).thr === 'number' ? (p as any).thr as number : 1.65);

/** The probed nets of the logic analyzer, in the order of their channels: grid point and threshold (volts). */
export function logicNetSpecs(doc: BscDoc): { at: Pt; thr: number }[] {
  return doc.probes.filter(isLogicProbe).map(p => ({ at: p.at!, thr: thrOf(p) }));
}
let useEngine = false;
let channelTraces: DigitalTrace[] = [];

/** Grid points whose voltage the live engine must sample for the threshold channels and the probed nets. */
export function digitalPoints(doc: BscDoc): Pt[] {
  const out: Pt[] = [];
  for (const s of deviceSpecs(doc)) for (const pin of doc.parts[s.partIdx].pins) out.push(pin);
  for (const p of doc.probes) if ((p as any).logic && p.kind === 'v' && p.at) out.push(p.at);
  return out;
}

/** Rebuild the channel list after load / edit (keeps recordings of channels that survive).
 *  chans: the engine's digital channels (null: the engine has none, threshold the device pins instead);
 *  col: row column of a grid point's voltage in the live engine's samples (-1 when not sampled). */
export function digitalReset(chans: { name: string; width: number; part: string }[] | null, doc: BscDoc, keepHistory: boolean, col: (at: Pt) => number) {
  const old = new Map(digital.peek().traces.map(t => [t.group + '|' + t.name, t]));
  const reuse = (name: string, width: number, group: 'device' | 'net', part?: string) => {
    const o = keepHistory ? old.get(group + '|' + name) : undefined;
    return o && o.width === width ? o : mk(name, width, group, part);
  };
  useEngine = !!chans && chans.length > 0;
  if (useEngine) {
    channelTraces = chans!.map(c => reuse(c.name, c.width, 'device', c.part));
    thrDevices = [];
  } else {
    channelTraces = [];
    thrDevices = deviceSpecs(doc).map(s => ({ trace: reuse(s.name, s.width, 'device', s.part), partIdx: s.partIdx, pins: s.pins, thr: s.thr, cols: doc.parts[s.partIdx].pins.map(col) }));
  }
  netTraces = doc.probes.filter(isLogicProbe).map(p => ({ trace: reuse(p.label, 1, 'net'), probe: p, col: col(p.at!) }));
  const traces = [...(useEngine ? channelTraces : thrDevices.map(d => d.trace)), ...netTraces.map(n => n.trace)];
  digital.value = { traces, source: traces.length ? (useEngine ? 'engine' : 'threshold') : 'none', version: digital.peek().version + 1 };
}

/** Engine digital edges (device channels) since the last frame. */
export function digitalEdges(r: { t: ArrayLike<number>; ch: ArrayLike<number>; value: ArrayLike<number> }) {
  if (!useEngine) return;
  for (let k = 0; k < r.t.length; k++) { const tr = channelTraces[r.ch[k]]; if (tr) push(tr, r.t[k], r.value[k]); }
}

/** Edges of the probed nets the engine found on its own steps ([t, channel, level] triples), or null when the engine
 *  does not watch them (the sample rows are thresholded instead). `current`: the triples belong to the channel list as
 *  it is now (an older sampler layout's are dropped). */
export function digitalNetEdges(flat: ArrayLike<number> | null, current: boolean) {
  netsFromEngine = !!flat;
  if (!flat || !current) return;
  for (let k = 0; k + 2 < flat.length; k += 3) { const n = netTraces[flat[k + 1]]; if (n) push(n.trace, flat[k], flat[k + 2]); }
}

/** Record edges from one sample row of the live engine (rows[off] = t, voltages at the columns given to digitalReset). */
export function digitalRow(rows: ArrayLike<number>, off: number) {
  if (!thrDevices.length && (!netTraces.length || netsFromEngine)) return;
  const t = rows[off];
  for (const d of thrDevices) {
    const pv = (k: number) => { const c = d.cols[k]; return c !== undefined && c >= 0 ? rows[off + c] : NaN; };
    const thr = d.thr(pv);
    let v = 0, unknown = false;
    d.pins.forEach((pi, bit) => { const x = pv(pi); if (!isFinite(x)) unknown = true; else if (x > thr) v += 2 ** bit; });
    push(d.trace, t, unknown ? NaN : v);
  }
  if (netsFromEngine) return;
  for (const n of netTraces) {
    const x = n.col >= 0 ? rows[off + n.col] : NaN, thr = thrOf(n.probe);
    push(n.trace, t, isFinite(x) ? (x > thr ? 1 : 0) : NaN);
  }
}

/** Bump the signal so panels redraw (called at ~30 Hz). */
export function digitalTick() { const d = digital.peek(); if (d.traces.length) digital.value = { ...d, version: d.version + 1 }; }
