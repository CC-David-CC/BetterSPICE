// THD analysis: a transient of the circuit, then the engine's Fourier core (the WASM `fourier` export, the one the
// `thd` / `thdn` measurements and `bspice measure` use) on one probe over the last whole periods: the harmonics, THD and
// THD+N. The spectrum of the same periods (the FFT tab's maths) is kept for the plot. The run time is not set by hand:
// each run lasts the settle periods plus the analysed periods of its fundamental, with the THD+N step bound, T/800 (finer when
// many harmonics are asked). Sweeps repeat that run over the source's amplitude and over its frequency.
import { signal } from '@preact/signals';
import type { BscDoc, BscProbe } from '@/engine';
import { loadWasmModule } from '@/engine/wasm';
import { parseEng, eng } from '@/shell/format';
import { fourierDetail, setFourier, type MeasureDef } from '@/panels/measure/measure';
import { engineTran, warningNote, joinNotes, analysisCount, analysisProgress } from './engineRun';
import { runTrans } from './pool';
import { spectrumOf, uniformGrid, displayLevels, distortion, windowInfo } from '@/panels/scope/spectrum';
import { AnalysisError } from './engineRun';
import type { AnalysisResult, Params, ThdSweepPoint } from './types';
import { thdPlan as plan0, thdProblems, sineSource, sweepAmps, SWEEP_FREQS, type ThdPlan } from './thdSweep';

/** The THD view shown. Sweeps: Run THD runs the sweeps. */
export const thdSub = signal<'Spectrum' | 'Harmonics' | 'Sweeps'>('Spectrum');

const opt = (s: string | undefined) => { const v = parseEng(s ?? ''); return (s ?? '').trim() && isFinite(v) ? v : undefined; };
type Part = { id: string; type: string; p?: Record<string, unknown> };
const pnum = (x: Part, k: string, def: number) => { const v = x.p?.[k]; const n = typeof v === 'number' ? v : parseEng(String(v ?? '')); return isFinite(n) ? n : def; };
/** thdSweep's plan, its refusal as an analysis error (shown as the run's message). */
function thdPlan(d: { parts: Part[] }, p: Params, f0?: number): ThdPlan {
  try { return plan0(d, p, f0); } catch (e) { throw new AnalysisError(String((e as Error).message ?? e)); }
}

async function fourierCore() {
  const m = await loadWasmModule();
  if (typeof m.fourier !== 'function') throw new AnalysisError('This engine has no Fourier core. Update the app.');
  setFourier(m.fourier);
}

/** The probe the setup names, or the first one. */
function pick(series: { name: string; values: Float64Array; unit: string }[], signal: string | undefined) {
  const want = (signal || '').trim().toLowerCase().replace(/^v\((.*)\)$/, '$1');
  const s = (want && series.find(x => x.name.toLowerCase().replace(/^v\((.*)\)$/, '$1') === want)) || (want ? null : series[0]);
  if (!s) throw new AnalysisError(want ? `There is no probe "${signal}" in this circuit. Probes: ${series.map(x => x.name).join(', ')}.` : 'Add a probe to the output to measure its distortion.');
  return s;
}

export async function engineThd(src: BscDoc, p: Params, _tran: Params, extra: BscProbe[] = []): Promise<AnalysisResult> {
  const t0 = performance.now();
  await fourierCore();
  const plan = thdPlan(src as unknown as { parts: Part[] }, p);
  const r = await engineTran(src, plan.stop, plan.maxStep, 0, extra);
  const s = pick(r.series, p.signal);
  const settle = plan.settle / plan.f0;
  const def: MeasureDef = { name: 'THD', kind: 'thdn', signal: s.name, f0: plan.f0, harmonics: plan.harmonics, periods: plan.periods, settle, ...(opt(p.bw) !== undefined ? { bw: opt(p.bw), high_pass: 22 } : {}) };
  let d;
  try { d = fourierDetail(def, r.t, s.values); } catch (e) { throw new AnalysisError(String((e as Error).message ?? e)); }
  // the spectrum of the analysed periods, for the plot (the live FFT's maths: Blackman-Harris, dBV), with its SNR and SFDR
  let i0 = 0; while (i0 < r.t.length && r.t[i0] < d.from) i0++;
  const g = uniformGrid(r.t.subarray(i0), s.values.subarray(i0), 16384, 1 << 16);
  const sp = spectrumOf(g.u, g.dt, 'blackmanharris');
  const q = s.unit === 'A' ? 'A' : 'V';
  const lv = displayLevels({ amp: sp.amp, df: sp.df }, 'dBV', 50, q);
  const dist = distortion(sp.amp, sp.df, sp.enbw, windowInfo('blackmanharris').lobe, plan.harmonics);
  const w = { t: lv.f, series: [{ name: `${s.name} spectrum`, unit: q === 'A' ? 'dBA' : 'dBV', values: lv.y }] };
  let step = 0; for (let k = i0 + 1; k < r.t.length; k++) step = Math.max(step, r.t[k] - r.t[k - 1]);
  // what makes the figures unreliable, graded as the engine grades the same definition
  const problems = thdProblems({ ...def, f0: d.f0, harmonics: plan.harmonics, periods: plan.periods }, plan.settle, r.t, s.values);
  const note = joinNotes(warningNote(r.diags));
  return {
    kind: 'thd', waves: { t: new Float64Array(0), series: [] }, elapsedMs: performance.now() - t0, ...(note ? { note } : {}),
    thd: { signal: s.name, unit: s.unit, f0: d.f0, from: d.from, to: d.to, periods: plan.periods, settle: plan.settle, step, harmonics: d.harmonics, thd: d.thd, thdn: d.thdn, band: d.band, spectrum: w, ...(dist ? { snr: dist.snr, sfdr: dist.sfdr } : {}), problems, show: p.show || 'both', ...(opt(p.max) !== undefined ? { max: opt(p.max) } : {}) },
  } as AnalysisResult;
}

/** Sweeps: the THD of the probe with the sine source at each amplitude (at its own frequency) and at each frequency (at
 *  its own amplitude). Each run sets its own stop time and step (thdPlan). The nominal run gives the other views. */
export async function engineThdSweeps(src: BscDoc, p: Params, tran: Params, extra: BscProbe[] = []): Promise<AnalysisResult> {
  const t0 = performance.now();
  const nominal = await engineThd(src, p, tran, extra);
  if (nominal.kind !== 'thd') return nominal;
  const doc = src as unknown as { parts: Part[] };
  const sine = sineSource(doc);
  if (!sine) throw new AnalysisError('Sweeps need a sine source.');
  const a0 = pnum(sine, 'amp', 1), f0 = pnum(sine, 'freq', nominal.thd.f0);
  const amps = sweepAmps(a0), freqs = SWEEP_FREQS;
  const withSrc = (key: 'amp' | 'freq', v: number): BscDoc => ({ ...src, parts: src.parts.map(x => (x.id === sine.id ? { ...x, p: { ...x.p, [key]: v } } : x)) } as BscDoc);
  const plans = [...amps.map(() => thdPlan(doc, p, f0)), ...freqs.map(f => thdPlan(doc, p, f))];
  const jobs = [...amps.map((a, k) => ({ doc: withSrc('amp', a), plan: plans[k] })), ...freqs.map((f, k) => ({ doc: withSrc('freq', f), plan: plans[amps.length + k] }))];
  let finished = 0;
  analysisCount.value = { n: 0, of: jobs.length, what: 'run' };
  let runs;
  try {
    runs = await runTrans(jobs.map(j => ({ doc: j.doc, stop: j.plan.stop, maxStep: j.plan.maxStep, start: 0, extra, only: false })), q => { analysisProgress.value = q; },
      { reduce: (o: any) => { analysisCount.value = { n: ++finished, of: jobs.length, what: 'run' }; return o; } });
  } finally { analysisProgress.value = null; analysisCount.value = null; }
  const point = (k: number, x: number): ThdSweepPoint => {
    const r = runs[k], plan = jobs[k].plan;
    try {
      const s = pick(r.series, p.signal);
      const d = fourierDetail({ name: 'THD', kind: 'thd', signal: s.name, f0: plan.f0, harmonics: plan.harmonics, periods: plan.periods, settle: plan.settle / plan.f0 }, r.t, s.values);
      return { x, thd: d.thd, stop: plan.stop };
    } catch (e) { return { x, thd: NaN, stop: plan.stop, error: String((e as Error).message ?? e) }; }
  };
  const sweeps = { source: sine.id, amp: amps.map((a, k) => point(k, a)), freq: freqs.map((f, k) => point(amps.length + k, f)) };
  return { ...nominal, elapsedMs: performance.now() - t0, thd: { ...nominal.thd, sweeps } };
}
