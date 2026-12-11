// THD analysis: a transient of the circuit, then the engine's Fourier core (the WASM `fourier` export, the one the
// `thd` / `thdn` measurements and `bspice measure` use) on one probe over the last whole periods: the harmonics, THD and
// THD+N. The spectrum of the same periods (the FFT tab's maths) is kept for the plot.
import type { BscDoc, BscProbe } from '@/engine';
import { loadWasmModule } from '@/engine/wasm';
import { parseEng, eng } from '@/shell/format';
import { fourierDetail, setFourier, type MeasureDef } from '@/panels/measure/measure';
import { engineTran, warningNote, joinNotes } from './engineRun';
import { fftOf, fftUnit } from './synthetic';
import { AnalysisError } from './engineRun';
import type { AnalysisResult, Params } from './types';

const num = (s: string | undefined, def: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : def; };
const opt = (s: string | undefined) => { const v = parseEng(s ?? ''); return (s ?? '').trim() && isFinite(v) ? v : undefined; };

export async function engineThd(src: BscDoc, p: Params, tran: Params, extra: BscProbe[] = []): Promise<AnalysisResult> {
  const t0 = performance.now();
  const m = await loadWasmModule();
  if (typeof m.fourier !== 'function') throw new AnalysisError('This engine has no Fourier core. Update the app.');
  setFourier(m.fourier);
  const r = await engineTran(src, num(tran.stop, 0.2), num(tran.maxStep, 1e-6), 0, extra);
  const want = (p.signal || '').trim().toLowerCase();
  const s = (want && r.series.find(x => x.name.toLowerCase() === want)) || (want ? null : r.series[0]);
  if (!s) throw new AnalysisError(want ? `There is no probe "${p.signal}" in this circuit. Probes: ${r.series.map(x => x.name).join(', ')}.` : 'Add a probe to the output to measure its distortion.');
  const def: MeasureDef = { name: 'THD', kind: 'thdn', signal: s.name, f0: opt(p.f0), harmonics: opt(p.harmonics), periods: opt(p.periods) ?? 5, settle: opt(p.settle), bw: opt(p.bw) };
  let d;
  try { d = fourierDetail(def, r.t, s.values); } catch (e) { throw new AnalysisError(String((e as Error).message ?? e)); }
  // the spectrum of the analysed periods, for the plot
  let i0 = 0; while (i0 < r.t.length && r.t[i0] < d.from) i0++;
  const w = fftOf(r.t.subarray(i0), s.values.subarray(i0), 'blackman', 65536);
  w.series[0].name = `|${s.name}|`; w.series[0].unit = fftUnit(s.unit);
  let step = 0; for (let k = i0 + 1; k < r.t.length; k++) step = Math.max(step, r.t[k] - r.t[k - 1]);
  // what makes the figures unreliable, as the engine grades them: a coarse step, an unsettled window, too few periods
  const problems: { what: string; fix: string; kind: 'tran' | 'thd'; key: string; value: string }[] = [];
  const H = def.harmonics ?? 9, bound = 1 / (20 * H * d.f0);
  if (step > bound * 1.0001) { const v = eng(bound, 's', 2).replace(/[⁠]/g, ''); problems.push({ what: 'Step too coarse', fix: `step ${v}`, kind: 'tran', key: 'maxStep', value: v.replace(/\s/g, '') }); }
  if (def.periods! >= 2) {
    const mid = d.to - (d.to - d.from) / 2;
    let k = 0; while (k < r.t.length && r.t[k] <= mid) k++;
    try {
      const a = fourierDetail({ ...def, kind: 'thd', periods: Math.floor(def.periods! / 2), bw: undefined }, r.t.subarray(0, k), s.values.subarray(0, k)).thd;
      if (Math.abs(a - d.thd) > 0.05 * Math.max(a, d.thd) && Math.max(a, d.thd) > 1e-9) { const v = eng((def.settle ?? 0) + 20 / d.f0, 's', 3).replace(/[⁠]/g, ''); problems.push({ what: 'Not settled', fix: `settle ${v}`, kind: 'thd', key: 'settle', value: v.replace(/\s/g, '') }); }
    } catch { /* too short to split: no verdict */ }
  }
  if (def.periods! < 5) problems.push({ what: 'Too few periods', fix: 'periods 5', kind: 'thd', key: 'periods', value: '5' });
  const note = joinNotes(warningNote(r.diags));
  return {
    kind: 'thd', waves: { t: new Float64Array(0), series: [] }, elapsedMs: performance.now() - t0, ...(note ? { note } : {}),
    thd: { signal: s.name, f0: d.f0, from: d.from, to: d.to, periods: def.periods!, settle: def.settle ?? 0, step, harmonics: d.harmonics, thd: d.thd, thdn: d.thdn, band: d.band, spectrum: w, problems, ...(opt(p.max) !== undefined ? { max: opt(p.max) } : {}) },
  } as AnalysisResult;
}
