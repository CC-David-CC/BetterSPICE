// Offline analyses on the Rust engine (bs-engine analysis through the WASM pkg, in the analysis worker pool, so the live
// view keeps running and a parameter step uses one core per value); the JS live engine only when the pkg is missing.
// Transient, operating point, parameter step and FFT are real; AC and DC sweep use the preview generator until
// the engine exposes small-signal analysis (bs-engine analysis::ac / dc_sweep via WASM or Tauri).
import { bypassOf } from '@/editor/bypass';
import { signal } from '@preact/signals';
import type { BscDoc, BscProbe } from '@/engine';
import type { Frame } from '@/engine/types';
import { wasmAvailable, loadWasmModule, toDiags, asDiag } from '@/engine/wasm';
import { leadDiag } from './engineError';
import { diags as liveDiags } from '@/state/sim';
import { probeValue, probeUnit } from '@/engine/probe';
import { plotted, TranError, type TranOut } from './tranCore';
import { runTrans, runCall } from './pool';
import { parseEng, eng } from '@/shell/format';
import { parseValue } from '@/editor/inline';
import type { AnalysisResult, Params, Series } from './types';
import { fftOf, fftUnit } from './synthetic';
import { noteRunFuses } from '@/editor/fuseState';

export const analysisProgress = signal<number | null>(null);
/** The whole units of the run in flight (runs of a tolerance / Monte Carlo analysis, values of a parameter step): `n` done
 *  of `of`, for the progress line beside the bar. Null for a single run. */
export const analysisCount = signal<{ n: number; of: number; what: 'run' | 'value' } | null>(null);
const num = (s: string | undefined, d: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : d; };

export class AnalysisError extends Error {}

/** The warnings an engine run reported (W_DC_CYCLE at sweep points, W_GMIN_SHUNT, a fuse that blew ...) as one note,
 *  leaving out those Diagnostics already lists from the live engine; undefined when there are none. */
export function warningNote(ds: unknown): string | undefined {
  const known = new Set(liveDiags.peek().map(d => d.code + '|' + d.message));
  // the fuses that blew in this run draw blown on the schematic (editor/fuseState.ts)
  noteRunFuses(Array.isArray(ds) ? ds.map(asDiag) : []);
  const list = (Array.isArray(ds) ? ds.map(asDiag) : []).filter(d => d.severity === 'warning' && !known.has(d.code + '|' + d.message));
  const msgs = [...new Set(list.map(d => d.message))];
  return msgs.length ? msgs.slice(0, 3).join(' ') + (msgs.length > 3 ? ` (and ${msgs.length - 3} more warnings)` : '') : undefined;
}
/** Notes joined into one (undefined when there are none). */
export const joinNotes = (...n: (string | undefined)[]) => n.filter(Boolean).join(' ') || undefined;

/** Runs a transient on a copy of the document (in the analysis worker pool, off the UI thread). */
export async function engineTran(src: BscDoc, stop: number, maxStep: number, start = 0, extra: BscProbe[] = [], only = false, all = false): Promise<TranOut> {
  try {
    const [r] = await runTrans([{ doc: src, stop, maxStep, start, extra, only, all }], p => { analysisProgress.value = p; });
    return r;
  } catch (e) {
    throw e instanceof TranError ? new AnalysisError(e.message) : e;
  } finally { analysisProgress.value = null; }
}

/** Operating point on the Rust engine (WASM `op`, as the CLI / desktop app), as a frame the probes can read. Null
 *  when the pkg is missing or has no netMap. */
async function rustOpFrame(src: BscDoc): Promise<(Frame & { netNames?: string[]; diags?: unknown[] }) | null> {
  if (!wasmAvailable()) return null;
  let m: any;
  try { m = await loadWasmModule(); } catch { return null; }
  if (typeof m.op !== 'function' || typeof m.netMap !== 'function') return null;
  const json = JSON.stringify(src);
  let r: any, map: any;
  // in a pool worker: an operating point can take 100k+ Newton iterations and must stay cancellable
  try { [map, r] = await Promise.all([runCall('netMap', [json]), runCall('op', [json])]); }
  catch (e) {
    if (/cancelled/i.test((e as Error)?.message ?? '')) throw e;
    const x = leadDiag(toDiags(e)); throw new AnalysisError(x ? `${x.message}${x.fix ? ' ' + x.fix : ''}` : String(e));
  }
  const at = new Map<string, number>((r.part_ids as string[]).map((id, i) => [id, i]));
  return {
    t: 0, nodeV: r.node_v, netOfPoint: new Map(Object.entries(map.netOfPoint as Record<string, number>)), netNames: map.netNames, diags: r.diags,
    pinI: src.parts.map(p => { const i = at.get(p.id); return i === undefined ? [] : r.pin_i[i]; }),
  };
}

export async function engineOp(src: BscDoc): Promise<AnalysisResult> {
  const t0 = performance.now();
  let f = await rustOpFrame(src);
  if (!f) {
    // the JS engine only when the WASM engine is not there (loaded on demand)
    const { JsEngine } = await import('@/engine/js/JsEngine');
    const eng = new JsEngine();
    const ld = eng.load(structuredClone(src));
    const errs = ld.filter(x => x.severity === 'error');
    if (errs.length) throw new AnalysisError(errs[0].message);
    const open = ld.find(x => x.code === 'E_MODEL' && /has no model/.test(x.message));
    if (open) throw new AnalysisError(`${open.message} The WASM engine is not loaded (ui/src/engine/wasm/pkg missing or out of date), so this operating point would be wrong. Rebuild it with scripts/build-wasm.ps1.`);
    f = eng.frame();
  }
  // the table lists everything (it is not a plot): the probes first, then every net voltage, then part currents
  const rows: { name: string; value: number; unit: string }[] = [];
  for (const p of src.probes ?? []) rows.push({ name: p.label, value: probeValue(p, f, src), unit: probeUnit(p, src) });
  const names = (f as { netNames?: string[] }).netNames;
  if (names) names.forEach((nm, k) => { if (k > 0 && nm && isFinite(f!.nodeV[k])) rows.push({ name: `V(${nm})`, value: f!.nodeV[k], unit: 'V' }); });
  else for (const l of src.labels) { const v = probeValue({ label: l.name, kind: 'v', at: l.at }, f, src); if (!rows.some(x => x.name === `V(${l.name})`)) rows.push({ name: `V(${l.name})`, value: v, unit: 'V' }); }
  src.parts.forEach((p, i) => {
    if (p.type === 'gnd') return;
    const pi = f.pinI[i];
    if (pi && pi.length) rows.push({ name: `I(${p.id})`, value: pi[0], unit: 'A' });
  });
  const note = warningNote((f as { diags?: unknown[] }).diags);
  return { kind: 'op', op: { rows }, elapsedMs: performance.now() - t0, ...(note ? { note } : {}) };
}

/** The parts of a parameter-step setup, checked: part, key, values (at most 12). Throws with what to fix. */
/** A sensible parameter to step in this circuit: the first resistor's r, else a capacitor's c, an inductor's l, a DC
 *  source's v, else the first numeric value of any part; '' when the circuit has none. */
export function defaultStepParam(parts: { id: string; type: string; p?: Record<string, unknown> }[]): string {
  for (const [type, key] of [['res', 'r'], ['cap', 'c'], ['ind', 'l'], ['vdc', 'v'], ['battery', 'v'], ['idc', 'i']] as const) {
    const q = parts.find(x => x.type === type && !bypassOf(x));
    if (q) return `${q.id}.${key}`;
  }
  for (const q of parts) {
    if (q.type === 'gnd' || bypassOf(q)) continue;
    const k = Object.entries(q.p ?? {}).find(([, v]) => typeof v === 'number')?.[0];
    if (k) return `${q.id}.${k}`;
  }
  return '';
}

/** Most values one parameter step runs. */
const STEP_MAX = 12;
/** The values of a parameter step (separated by commas, semicolons or spaces), or why the text cannot be used: a typo
 *  used to be dropped without a word ("1k, abc, 2k" ran two values), and values past the 12th too. */
export function stepValues(text: string): { values: number[]; why: string | null } {
  const toks = text.split(/[,;\s]+/).filter(Boolean);
  const values = toks.map(t => parseValue(t));
  const bad = toks.filter((_, i) => !isFinite(values[i]));
  if (bad.length) return { values, why: `"${bad[0]}" is not a value: use numbers with SI prefixes, such as 100, 4k7, 1u.` };
  if (!toks.length) return { values, why: 'Give at least one value, for example 100, 220, 470.' };
  if (toks.length > STEP_MAX) return { values, why: `At most ${STEP_MAX} values at a time: this list has ${toks.length}.` };
  return { values, why: null };
}

export function stepPlan(src: BscDoc, p: Params): { id: string; key: string; values: number[] } {
  const param = (p.param || '').trim();
  const ex = defaultStepParam(src.parts);
  if (!param) throw new AnalysisError(ex ? `Choose the parameter to step, written as part.key, for example ${ex}.` : 'This circuit has no part value to step.');
  const dot = param.indexOf('.');
  const id = dot > 0 ? param.slice(0, dot) : param, key = dot > 0 ? param.slice(dot + 1) : '';
  const part = src.parts.find(x => x.id === id) ?? src.parts.find(x => x.id.toLowerCase() === id.toLowerCase());
  if (!part) throw new AnalysisError(`There is no part ${id} in this circuit.`);
  // a bypassed part is not simulated: every run would be the same circuit
  const by = bypassOf(part);
  if (by) throw new AnalysisError(`${part.id} is bypassed (${by}), so stepping its values changes nothing. Put it back in the circuit first (Inspector, Simulation: In circuit), or step another part.`);
  const numeric = Object.entries(part.p ?? {}).filter(([, v]) => typeof v === 'number').map(([k]) => k);
  if (!key) throw new AnalysisError(`Add the value to step after the part id, for example ${part.id}.${numeric[0] ?? 'r'} (part.key).`);
  // a key the part does not have would run the same circuit every time: say so instead of plotting identical traces
  if (!(key in (part.p ?? {}))) throw new AnalysisError(`${part.id} has no value "${key}"${numeric.length ? `; its values: ${numeric.join(', ')}` : ''}. Set it in the inspector first, or step one of those.`);
  const { values, why } = stepValues(p.values || '');
  if (why) throw new AnalysisError(why);
  return { id: part.id, key, values };
}

/** Copy of the circuit with one part parameter set. */
export function withParam(src: BscDoc, id: string, key: string, v: number): BscDoc {
  const d: BscDoc = structuredClone(src);
  const q = d.parts.find(x => x.id === id)!;
  q.p = { ...(q.p || {}), [key]: v };
  return d;
}

/** Which probe labels a step / FFT plots: the `signal` field (a probe label, case-insensitive) or every probe. */
export function chosen<T extends { name: string }>(series: T[], signal: string | undefined): T[] {
  const want = (signal || '').trim().toLowerCase();
  if (!want) return series;
  const hit = series.filter(s => s.name.toLowerCase() === want);
  if (!hit.length) throw new AnalysisError(`There is no probe "${signal}" in this circuit. Probes: ${series.map(s => s.name).join(', ') || 'none'}.`);
  return hit;
}

/** A parameter step, temperature step or corners of a transient in the analysis worker pool: `runs` (stepRuns.ts) are
 *  the circuits to run, each with its label. */
export async function engineStep(runs0: { label: string; doc: BscDoc }[], p: Params, tran: Params, extra: BscProbe[] = []): Promise<AnalysisResult> {
  const t0 = performance.now();
  const stop = num(tran.stop, 0.2), maxStep = num(tran.maxStep, 1e-6);
  const jobs = runs0.map(r => ({ doc: r.doc, stop, maxStep, start: 0, extra, only: false }));
  let runs: Awaited<ReturnType<typeof runTrans>>;
  let finished = 0;
  analysisCount.value = { n: 0, of: jobs.length, what: 'value' };
  try { runs = await runTrans(jobs, p => { analysisProgress.value = p; }, { reduce: (o: TranOut) => { analysisCount.value = { n: ++finished, of: jobs.length, what: 'value' }; return o; } }); }
  catch (e) { throw e instanceof TranError ? new AnalysisError(e.message) : e; }
  finally { analysisProgress.value = null; analysisCount.value = null; }
  let tRef: Float64Array | null = null;
  const series: Series[] = [];
  // every probe (or the one named in the setup) once per value
  runs.forEach((r, k) => {
    if (!tRef) tRef = r.t;
    for (const s0 of chosen(r.series, p.signal))
      series.push({ name: `${s0.name} · ${runs0[k].label}`, unit: s0.unit, values: s0.values.length === tRef.length ? s0.values : resample(r.t, s0.values, tRef) });
  });
  const note = warningNote(runs.flatMap(r => r.diags ?? []));
  return { kind: 'step', waves: { t: tRef ?? new Float64Array(0), xUnit: 's', series }, elapsedMs: performance.now() - t0, ...(note ? { note } : {}) };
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

/** "Use data from" past the middle of the run is cut to the middle: said with the result, so the spectrum is not taken for
 *  the one of the data asked for (a 20 ms run with "Use data from" 1 s gave the spectrum of 10 to 20 ms without a word,
 *  HX2-10). Null when nothing was cut. */
export function fromCutNote(asked: number, used: number, stop: number): string | undefined {
  if (!(asked > used * (1 + 1e-9))) return undefined;
  const t = (v: number) => eng(v, 's').replace(/[⁠]/g, '');
  return `"Use data from" ${t(asked)} is past the middle of the ${t(stop)} run: the spectrum is of ${t(used)} to ${t(stop)}.`;
}

export async function engineFft(src: BscDoc, p: Params, tran: Params, extra: BscProbe[] = []): Promise<AnalysisResult> {
  const t0 = performance.now();
  // "Use data from" past the middle of the run would leave too little to transform: at most half the run is skipped
  const stop = num(tran.stop, 0.2), from = Math.min(num(p.from, 0.1), stop * 0.5);
  const cut = fromCutNote(num(p.from, 0.1), from, stop);
  // nothing probed: nothing to transform (the view shows how to add a probe)
  if (!plotted(src, extra).length) return { kind: 'fft', waves: { t: new Float64Array(0), xUnit: 'Hz', xLog: true, series: [] }, elapsedMs: 0 };
  const r = await engineTran(src, stop, num(tran.maxStep, 1e-6), from, extra);
  const want = (p.signal || '').trim().toLowerCase();
  const s = (want && r.series.find(x => x.name.toLowerCase() === want)) || (want ? null : r.series[0]);
  if (!s) throw new AnalysisError(`There is no probe "${p.signal}" in this circuit. Probes: ${r.series.map(x => x.name).join(', ')}.`);
  if (r.t.length < 16) throw new AnalysisError('Not enough data for an FFT: use a longer stop time or an earlier "Use data from".');
  const w = fftOf(r.t, s.values, p.window || 'hann', num(p.points, 65536));
  w.series[0].name = `|${s.name}|`;
  w.series[0].unit = fftUnit(s.unit);
  const note = joinNotes(cut, warningNote(r.diags));
  return { kind: 'fft', waves: w, elapsedMs: performance.now() - t0, ...(note ? { note } : {}) };
}
