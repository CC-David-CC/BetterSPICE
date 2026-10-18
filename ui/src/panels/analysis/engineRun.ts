// Offline analyses on the real live engine (separate JsEngine instances in the analysis worker pool, so the live view
// keeps running and a parameter step uses one core per value).
// Transient, operating point, parameter step and FFT are real; AC and DC sweep use the preview generator until
// the engine exposes small-signal analysis (bs-engine analysis::ac / dc_sweep via WASM or Tauri).
import { signal } from '@preact/signals';
import { JsEngine, type BscDoc, type BscProbe } from '@/engine';
import { probeValue } from '@/engine/probe';
import { probesOf, TranError } from './tranCore';
import { runTrans } from './pool';
import { parseEng } from '@/shell/format';
import type { AnalysisResult, Params, Series } from './types';
import { fftMag } from './synthetic';

export const analysisProgress = signal<number | null>(null);
const num = (s: string | undefined, d: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : d; };

class AnalysisError extends Error {}

/** Runs a transient on a copy of the document (in the analysis worker pool, off the UI thread). */
export async function engineTran(src: BscDoc, stop: number, maxStep: number, start = 0, extra: BscProbe[] = [], only = false): Promise<{ t: Float64Array; series: Series[] }> {
  try {
    const [r] = await runTrans([{ doc: src, stop, maxStep, start, extra, only }], p => { analysisProgress.value = p; });
    return r;
  } catch (e) {
    throw e instanceof TranError ? new AnalysisError(e.message) : e;
  } finally { analysisProgress.value = null; }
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
  const jobs = values.map(v => {
    const d: BscDoc = structuredClone(src);
    const q = d.parts.find(x => x.id === id)!;
    q.p = { ...(q.p || {}), [key]: v };
    return { doc: d, stop, maxStep, start: 0, extra: [] as BscProbe[], only: false };
  });
  let runs: Awaited<ReturnType<typeof runTrans>>;
  try { runs = await runTrans(jobs, p => { analysisProgress.value = p; }); }
  catch (e) { throw e instanceof TranError ? new AnalysisError(e.message) : e; }
  finally { analysisProgress.value = null; }
  let tRef: Float64Array | null = null;
  const series: Series[] = [];
  runs.forEach((r, k) => {
    if (!tRef) tRef = r.t;
    const s0 = r.series[Math.min(1, r.series.length - 1)];
    if (s0) series.push({ name: `${s0.name} · ${p.param} = ${values[k]}`, unit: s0.unit, values: s0.values.length === tRef.length ? s0.values : resample(r.t, s0.values, tRef) });
  });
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
