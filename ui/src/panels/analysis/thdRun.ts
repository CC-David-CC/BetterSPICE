// THD analysis: a transient of the circuit, then the engine's Fourier core (the WASM `fourier` export, the one the
// `thd` / `thdn` measurements and `bspice measure` use) on one probe over the last whole periods: the harmonics, THD and
// THD+N. The spectrum of the same periods (the FFT tab's maths) is kept for the plot.
import type { BscDoc, BscProbe } from '@/engine';
import { loadWasmModule } from '@/engine/wasm';
import { parseEng } from '@/shell/format';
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
  const note = joinNotes(warningNote(r.diags));
  return {
    kind: 'thd', waves: { t: new Float64Array(0), series: [] }, elapsedMs: performance.now() - t0, ...(note ? { note } : {}),
    thd: { signal: s.name, f0: d.f0, from: d.from, to: d.to, periods: def.periods!, settle: def.settle ?? 0, step, harmonics: d.harmonics, thd: d.thd, thdn: d.thdn, band: d.band, spectrum: w, ...(opt(p.max) !== undefined ? { max: opt(p.max) } : {}) },
  } as AnalysisResult;
}
