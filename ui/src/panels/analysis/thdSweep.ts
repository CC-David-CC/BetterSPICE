// THD run plan and sweeps, without the engine: the stop time and step each run makes (settle plus analysed periods of
// the fundamental, a step of T/800 or finer), the swept amplitudes and frequencies, and the sweeps' verdict and CSV.
import { parseEng, eng } from '@/shell/format';
import { fourierDetail, type MeasureDef } from '@/panels/measure/measure';
import type { Params, ThdData, ThdSweepPoint } from './types';

const num = (s: string | undefined, def: number) => { const v = parseEng(s ?? ''); return isFinite(v) ? v : def; };
const opt = (s: string | undefined) => { const v = parseEng(s ?? ''); return (s ?? '').trim() && isFinite(v) ? v : undefined; };
const db = (r: number) => Math.max(20 * Math.log10(r), -200);

const SINE = ['vsin', 'isin'];

type Part = { id: string; type: string; p?: Record<string, unknown> };
/** The sine source of the circuit: the first vsin or isin part. */
export function sineSource(d: { parts: Part[] }): Part | null {
  return d.parts.find(x => SINE.includes(x.type)) ?? null;
}
const pnum = (x: Part, k: string, def: number) => { const v = x.p?.[k]; const n = typeof v === 'number' ? v : parseEng(String(v ?? '')); return isFinite(n) ? n : def; };

/** The largest step a THD figure tolerates, as the engine's guard: 20 samples per period of the highest harmonic for
 *  THD, and for THD+N the same or four points per Fourier grid interval (4·grid per period), whichever is finer. */
export function stepBound(kind: 'thd' | 'thdn', harmonics: number, f0: number, grid = 200): number {
  const perPeriod = kind === 'thdn' ? Math.max(20 * harmonics, 4 * grid) : 20 * harmonics;
  return 1 / (perPeriod * f0);
}

export interface ThdPlan { f0: number; source: string | null; settle: number; periods: number; harmonics: number; stop: number; maxStep: number; steps: number }

/** The run a THD setup makes: the fundamental (given, or the sine source's frequency), the stop time of settle plus
 *  analysed periods and the THD+N step bound (T/800, or T/(20 H) when that is finer). Throws with the fix when there is no frequency. */
export function thdPlan(d: { parts: Part[] }, p: Params, f0Override?: number): ThdPlan {
  const src = sineSource(d);
  const f0 = f0Override ?? (p.f0mode === 'given' ? opt(p.f0) : src ? pnum(src, 'freq', NaN) : undefined);
  if (!(f0 !== undefined && f0 > 0 && isFinite(f0))) throw new Error(p.f0mode === 'given' ? 'Give the fundamental frequency.' : 'No sine source. Set Fundamental to Given.');
  const settle = Math.max(0, Math.round(num(p.settleP, 5))), periods = Math.max(1, Math.round(num(p.periods, 20))), harmonics = Math.round(num(p.harmonics, 9));
  const T = 1 / f0, stop = (settle + periods) * T, maxStep = stepBound('thdn', Math.max(1, harmonics), f0);
  return { f0, source: src?.id ?? null, settle, periods, harmonics, stop, maxStep, steps: Math.ceil(stop / maxStep) };
}

/** What makes a THD figure unreliable, graded as the engine grades a `thdn` measurement (the plan's step is the
 *  engine's bound, so the step is never too coarse): first and last half of the window more than 5 % apart, or fewer
 *  than five analysed or five settled periods. `def` is the definition the figure was taken with. */
export function thdProblems(def: MeasureDef & { f0: number; harmonics: number; periods: number }, settleP: number, t: ArrayLike<number>, y: ArrayLike<number>): ThdData['problems'] {
  const out: ThdData['problems'] = [];
  if (def.periods >= 2 && t.length >= 4) {
    const half = Math.floor(def.periods / 2), end = t[t.length - 1], mid = end - def.periods / def.f0 / 2;
    let k = 0; while (k < t.length && t[k] <= mid) k++;
    if (k >= 2) {
      try {
        const o = { ...def, kind: 'thd', periods: half, settle: undefined, bw: undefined } as MeasureDef;
        const a = fourierDetail(o, Array.prototype.slice.call(t, 0, k), Array.prototype.slice.call(y, 0, k)).thd;
        const b = fourierDetail(o, t, y).thd;
        if (isFinite(a) && isFinite(b) && Math.max(a, b) > 1e-9 && Math.abs(a - b) > 0.05 * Math.max(a, b)) out.push({ what: 'Not settled', fix: `settle ${settleP + 15} periods`, kind: 'thd', key: 'settleP', value: String(settleP + 15) });
      } catch { /* too short to split: no verdict */ }
    }
  }
  if (def.periods < 5) out.push({ what: 'Too few periods', fix: 'periods 5', kind: 'thd', key: 'periods', value: '5' });
  else if (settleP < 5) out.push({ what: 'Too few periods', fix: 'settle 5 periods', kind: 'thd', key: 'settleP', value: '5' });
  return out;
}

/** The THD table as CSV: one line per harmonic, peak amplitude in the probe's unit, then THD and THD+N. */
export function thdTableCsv(d: Pick<ThdData, 'harmonics' | 'thd' | 'thdn' | 'unit'>): string {
  return [`Harmonic,Frequency (Hz),Peak amplitude (${d.unit ?? 'V'}),dBc`, ...d.harmonics.map(h => `H${h.n},${h.freq},${h.mag},${h.n === 1 ? 0 : db(h.normMag)}`),
    `THD (%),${100 * d.thd}`, `THD+N (%),${100 * d.thdn}`].join('\n') + '\n';
}

/** The Run time row of the setup: "Stop 25 ms, 25 periods. Max step 1.3 µs, T/800. 20 000 steps." */
export function planText(x: ThdPlan): string {
  const div = Math.round(1 / (x.maxStep * x.f0));
  return `Stop ${eng(x.stop, 's', 3)}, ${x.settle + x.periods} periods. Max step ${eng(x.maxStep, 's', 2)}, T/${div}. ${x.steps.toLocaleString('en-US').replace(/,/g, ' ')} steps.`;
}

/** 1-2-5 values from `lo` to `hi`. */
export function steps125(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)) + 1; e++) for (const m of [1, 2, 5]) { const v = Number((m * 10 ** e).toPrecision(3)); if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v); }
  return out;
}
/** The amplitudes swept: 1-2-5 values from a quarter of the source's amplitude to 50 times it. The frequencies: 20 Hz to 20 kHz. */
export const sweepAmps = (a: number) => steps125(a / 4, a * 50);
export const SWEEP_FREQS = [20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 10e3, 20e3];


/** The first swept value whose THD is above the limit (dB), or null. */
export function firstFail(pts: ThdSweepPoint[], max: number): number | null {
  const p = pts.find(q => Number.isFinite(q.thd) && db(q.thd) > max);
  return p ? p.x : null;
}

/** The sweeps' verdict: "Fails from 50 mV and from 2 kHz", or "Passes every run". Null with no sweeps or no limit. */
export function sweepVerdict(w: { amp: ThdSweepPoint[]; freq: ThdSweepPoint[] } | undefined, max: number | undefined): { text: string; fail: boolean } | null {
  if (!w || max === undefined) return null;
  const a = firstFail(w.amp, max), f = firstFail(w.freq, max);
  if (a === null && f === null) return { text: 'Passes every run', fail: false };
  const parts = [a !== null ? eng(a, 'V', 3) : null, f !== null ? eng(f, 'Hz', 3) : null].filter(Boolean);
  return { text: `Fails from ${parts.join(' and from ')}`, fail: true };
}

/** The sweeps as CSV: one line per run. */
export function thdSweepCsv(w: { amp: ThdSweepPoint[]; freq: ThdSweepPoint[] } | undefined): string {
  if (!w) return '';
  const line = (k: string, u: string) => (p: ThdSweepPoint) => `${k},${p.x},${u},${Number.isFinite(p.thd) ? 100 * p.thd : ''},${Number.isFinite(p.thd) ? db(p.thd) : ''},${p.stop}`;
  return ['Sweep,Value,Unit,THD (%),THD (dB),Stop time (s)', ...w.amp.map(line('amplitude', 'V')), ...w.freq.map(line('frequency', 'Hz'))].join('\n') + '\n';
}
