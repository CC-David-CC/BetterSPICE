// Logic analyzer data: digital edge recordings from two sources, shown as two groups.
//  1. Device channels: the engine's digital outputs (`digitalChannels()` / `takeDigital()`, e.g. "U3.q0", bus "U2.d").
//     When the engine does not export them (JS fallback, older WASM), the same channels are derived by thresholding
//     the device output pins at their logic threshold, with the same names.
//  2. Probed nets: probes with `logic: true` (user-chosen nets) thresholded at `thr` (family threshold).
// Owned by the editor agent (ui/src/logic). sim.ts calls `digitalReset` on load/edit and `digitalRecord` after every advance chunk.
import { signal } from '@preact/signals';
import type { BscDoc, BscProbe, Frame, LiveEngine, Pt } from '../engine/types';
import { pkey } from '../engine/types';
import { CATALOG } from '../editor/symbols/catalog';

export interface DigitalTrace {
  name: string;
  /** 1 = bit, else bus width */
  width: number;
  group: 'device' | 'net';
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
interface ThrChannel { trace: DigitalTrace; partIdx: number; pins: number[]; thr: (pinV: (k: number) => number) => number }
const GATES = new Set(['not', 'and', 'or', 'nand', 'nor', 'xor']);
function deviceSpecs(doc: BscDoc): { name: string; width: number; part: string; partIdx: number; pins: number[]; thr: ThrChannel['thr'] }[] {
  const out: ReturnType<typeof deviceSpecs> = [];
  doc.parts.forEach((p, i) => {
    const P = { ...(CATALOG[p.type]?.params || {}), ...(p.p || {}) };
    const half = (v: any, d: number) => () => (typeof v === 'number' ? v : d) / 2;
    const add = (sig: string, pins: number[], thr: ThrChannel['thr']) => out.push({ name: `${p.id}.${sig}`, width: pins.length, part: p.id, partIdx: i, pins, thr });
    if (GATES.has(p.type)) add('out', [p.pins.length - 1], half(P.vdd, 5));
    else if (p.type === 'dff') { add('q', [2], half(P.vdd, 5)); add('qn', [3], half(P.vdd, 5)); }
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
let netTraces: { trace: DigitalTrace; probe: BscProbe }[] = [];
let useEngine = false;
let channelTraces: DigitalTrace[] = [];

/** Rebuild the channel list after load / edit (keeps recordings of channels that survive). */
export function digitalReset(engine: LiveEngine, doc: BscDoc, keepHistory: boolean) {
  const old = new Map(digital.peek().traces.map(t => [t.group + '|' + t.name, t]));
  const reuse = (name: string, width: number, group: 'device' | 'net', part?: string) => {
    const o = keepHistory ? old.get(group + '|' + name) : undefined;
    return o && o.width === width ? o : mk(name, width, group, part);
  };
  const chans = typeof engine.digitalChannels === 'function' ? engine.digitalChannels() : [];
  const hasApi = typeof engine.takeDigital === 'function' && (engine as any).hasDigital?.() !== false && chans.length > 0;
  useEngine = hasApi;
  if (hasApi) {
    channelTraces = chans.map(c => reuse(c.name, c.width, 'device', c.part));
    thrDevices = [];
  } else {
    channelTraces = [];
    thrDevices = deviceSpecs(doc).map(s => ({ trace: reuse(s.name, s.width, 'device', s.part), partIdx: s.partIdx, pins: s.pins, thr: s.thr }));
  }
  netTraces = doc.probes.filter(p => (p as any).logic && p.kind === 'v' && p.at).map(p => ({ trace: reuse(p.label, 1, 'net'), probe: p }));
  const traces = [...(useEngine ? channelTraces : thrDevices.map(d => d.trace)), ...netTraces.map(n => n.trace)];
  digital.value = { traces, source: traces.length ? (useEngine ? 'engine' : 'threshold') : 'none', version: digital.peek().version + 1 };
}

/** Record edges after an advance (raw engine frame of the flat document). */
export function digitalRecord(engine: LiveEngine, doc: BscDoc, f: Frame) {
  if (!digital.peek().traces.length) return;
  const vAt = (at: Pt) => { const n = f.netOfPoint.get(pkey(at[0], at[1])); return n === undefined ? NaN : f.nodeV[n]; };
  if (useEngine && engine.takeDigital) {
    const r = engine.takeDigital();
    for (let k = 0; k < r.t.length; k++) { const tr = channelTraces[r.ch[k]]; if (tr) push(tr, r.t[k], r.value[k]); }
  } else {
    for (const d of thrDevices) {
      const part = doc.parts[d.partIdx];
      if (!part) continue;
      const pv = (k: number) => (part.pins[k] ? vAt(part.pins[k]) : NaN);
      const thr = d.thr(pv);
      let v = 0, unknown = false;
      d.pins.forEach((pi, bit) => { const x = pv(pi); if (!isFinite(x)) unknown = true; else if (x > thr) v += 2 ** bit; });
      push(d.trace, f.t, unknown ? NaN : v);
    }
  }
  for (const n of netTraces) {
    const x = vAt(n.probe.at!), thr = typeof (n.probe as any).thr === 'number' ? (n.probe as any).thr : 1.65;
    push(n.trace, f.t, isFinite(x) ? (x > thr ? 1 : 0) : NaN);
  }
}

/** Bump the signal so panels redraw (called at ~30 Hz). */
export function digitalTick() { const d = digital.peek(); if (d.traces.length) digital.value = { ...d, version: d.version + 1 }; }
