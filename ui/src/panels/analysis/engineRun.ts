// Offline analyses on the real live engine (a separate JsEngine instance, so the live view keeps running).
// Transient, operating point, parameter step and FFT are real; AC and DC sweep use the preview generator until
// the engine exposes small-signal analysis (bs-engine analysis::ac / dc_sweep via WASM or Tauri).
import { signal } from '@preact/signals';
import { JsEngine, type BscDoc, type BscProbe } from '@/engine';
import { probeValue } from '@/state/sim';
import { parseEng } from '@/shell/format';
import type { AnalysisResult, Params, Series } from './types';
import { fftMag } from './synthetic';

export const analysisProgress = signal<number | null>(null);
const num = (s: string | undefined, d: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : d; };
const yieldUi = () => new Promise(r => setTimeout(r, 0));

class AnalysisError extends Error {}

function probesOf(d: BscDoc): BscProbe[] {
  if (d.probes.length) return d.probes;
  // no probes: every labelled net, else the first pins of up to six parts
  const out: BscProbe[] = d.labels.map(l => ({ label: `V(${l.name})`, kind: 'v' as const, at: l.at }));
  if (!out.length) for (const p of d.parts.slice(0, 6)) if (p.type !== 'gnd' && p.pins[0]) out.push({ label: `V ${p.id}`, kind: 'v', at: p.pins[0] });
  return out;
}

/** Runs a transient on a copy of the document. */
export async function engineTran(src: BscDoc, stop: number, maxStep: number, start = 0, extra: BscProbe[] = [], only = false): Promise<{ t: Float64Array; series: Series[] }> {
  if (!(maxStep > 0)) throw new AnalysisError('The maximum step must be greater than zero (for example 1u).');
  if (!(stop > 0)) throw new AnalysisError('"Simulate for" must be greater than zero (for example 200m).');
  const d: BscDoc = structuredClone(src);
  d.sim = { ...d.sim, dt: Math.min(d.sim.dt && d.sim.dt > 0 ? d.sim.dt : 20e-6, maxStep) };
  const eng = new JsEngine();
  const ld = eng.load(d);
  const errs = ld.filter(x => x.severity === 'error');
  if (errs.length || !eng.runnable()) throw new AnalysisError(errs[0]?.message ?? 'The circuit cannot be simulated; see Diagnostics.');
  const probes = only ? extra : [...probesOf(d), ...extra.filter(x => !d.probes.some(p => p.label === x.label))];
  const steps = Math.ceil((stop - start) / eng.dt()) + 2;
  // the sample buffers hold at most 4 M points; running on past that would only burn time with nothing recorded
  if (steps > 4_000_000) throw new AnalysisError(`This run needs ${steps.toLocaleString('en-US')} steps of ${eng.dt().toPrecision(3)} s (the limit is 4,000,000). Shorten "Simulate for" or raise the maximum step.`);
  const n = Math.min(4_000_000, steps);
  const t = new Float64Array(n);
  const vals = probes.map(() => new Float64Array(n));
  let k = 0;
  const rec = () => { const f = eng.frame(); if (f.t + 1e-15 < start || k >= n) return; t[k] = f.t; probes.forEach((p, j) => { vals[j][k] = probeValue(p, f, d); }); k++; };
  rec();
  let last = performance.now();
  while (eng.frame().t < stop - eng.dt() * 0.5) {
    const rep = eng.advance(eng.dt(), 50);
    const bad = rep.diags.find(x => x.severity === 'error');
    if (bad) throw new AnalysisError(bad.message);
    if (rep.halted) throw new AnalysisError('The engine halted; see Diagnostics.');
    rec();
    if (performance.now() - last > 30) { analysisProgress.value = eng.frame().t / stop; await yieldUi(); last = performance.now(); }
  }
  analysisProgress.value = null;
  return { t: t.subarray(0, k), series: probes.map((p, j) => ({ name: p.label, unit: p.kind === 'i' ? 'A' : 'V', values: vals[j].subarray(0, k) })) };
}

export async function engineOp(src: BscDoc): Promise<AnalysisResult> {
  const t0 = performance.now();
  const eng = new JsEngine();
  const ld = eng.load(structuredClone(src));
  const errs = ld.filter(x => x.severity === 'error');
  if (errs.length) throw new AnalysisError(errs[0].message);
  const f = eng.frame();
  const rows: { name: string; value: number; unit: string }[] = [];
  for (const p of probesOf(src)) rows.push({ name: p.label, value: probeValue(p, f, src), unit: p.kind === 'i' ? 'A' : 'V' });
  src.parts.forEach((p, i) => {
    if (p.type === 'gnd') return;
    const pi = f.pinI[i];
    if (pi && pi.length) rows.push({ name: `I(${p.id})`, value: pi[0], unit: 'A' });
  });
  return { kind: 'op', op: { rows }, elapsedMs: performance.now() - t0 };
}

export async function engineStep(src: BscDoc, p: Params, tran: Params): Promise<AnalysisResult> {
  const t0 = performance.now();
  const param = (p.param || '').trim();
  const ex = src.parts.find(x => x.type === 'res')?.id ?? src.parts.find(x => x.type !== 'gnd')?.id ?? 'R1';
  if (!param) throw new AnalysisError(`Choose the parameter to step, written as part.key, for example ${ex}.r.`);
  const dot = param.indexOf('.');
  const id = dot > 0 ? param.slice(0, dot) : param, key = dot > 0 ? param.slice(dot + 1) : '';
  const part = src.parts.find(x => x.id === id);
  if (!part) throw new AnalysisError(`There is no part ${id} in this circuit.`);
  if (!key) throw new AnalysisError(`Add the value to step after the part id, for example ${id}.r (part.key).`);
  const values = (p.values || '').split(',').map(s => parseEng(s)).filter(v => isFinite(v)).slice(0, 12);
  if (!values.length) throw new AnalysisError('Give at least one value, for example 100, 220, 470.');
  const stop = num(tran.stop, 0.2), maxStep = num(tran.maxStep, 1e-6);
  let tRef: Float64Array | null = null;
  const series: Series[] = [];
  for (const v of values) {
    const d: BscDoc = structuredClone(src);
    const q = d.parts.find(x => x.id === id)!;
    q.p = { ...(q.p || {}), [key]: v };
    const r = await engineTran(d, stop, maxStep);
    if (!tRef) tRef = r.t;
    const s0 = r.series[Math.min(1, r.series.length - 1)];
    if (s0) series.push({ name: `${s0.name} · ${p.param} = ${v}`, unit: s0.unit, values: s0.values.length === tRef.length ? s0.values : resample(r.t, s0.values, tRef) });
  }
  return { kind: 'step', waves: { t: tRef ?? new Float64Array(0), xUnit: 's', series }, elapsedMs: performance.now() - t0 };
}

function resample(t: ArrayLike<number>, v: ArrayLike<number>, to: ArrayLike<number>): Float64Array {
  const out = new Float64Array(to.length);
  let j = 0;
  for (let i = 0; i < to.length; i++) {
    while (j < t.length - 2 && t[j + 1] < to[i]) j++;
    const f = (to[i] - t[j]) / ((t[j + 1] - t[j]) || 1);
    out[i] = v[j] + (v[j + 1] - v[j]) * Math.max(0, Math.min(1, f));
  }
  return out;
}

export async function engineFft(src: BscDoc, p: Params, tran: Params): Promise<AnalysisResult> {
  const t0 = performance.now();
  const stop = num(tran.stop, 0.2), from = Math.min(num(p.from, 0.1), stop * 0.9);
  const r = await engineTran(src, stop, num(tran.maxStep, 1e-6), from);
  const s = r.series.find(x => x.name === p.signal) ?? r.series[0];
  if (!s || r.t.length < 16) throw new AnalysisError('Not enough data for an FFT: add a probe and use a longer stop time.');
  const dt = (r.t[r.t.length - 1] - r.t[0]) / (r.t.length - 1);
  const w = fftMag(Array.from(s.values), dt, p.window || 'hann', num(p.points, 65536));
  w.series[0].name = `|${s.name}|`;
  return { kind: 'fft', waves: w, elapsedMs: performance.now() - t0 };
}
