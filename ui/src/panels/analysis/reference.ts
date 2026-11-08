// Keep as reference: the result on screen is kept, and later runs of the same kind draw it dashed behind their own
// traces, with the difference to it in the hover readout. Pure helpers here, the signal in state.ts.
import type { AnalysisResult, BodeSeries, Series } from './types';
import { resampleF32 } from './tolerance';

export const REF_PREFIX = 'ref · ';

export interface Reference {
  kind: 'tran' | 'dc' | 'ac';
  x: ArrayLike<number>;
  series: Series[];
  bode: BodeSeries[];
  /** a short description for the button ("Transient 20 ms, 14:02") */
  label: string;
  at: number;
}

/** What a result offers as a reference: tran, dc and ac runs with at least one trace. */
export function referenceOf(r: AnalysisResult | null, label: string): Reference | null {
  if (!r) return null;
  if (r.kind === 'ac') return r.bode.series.length ? { kind: 'ac', x: r.bode.f, series: [], bode: r.bode.series, label, at: Date.now() } : null;
  if (r.kind === 'tran' || r.kind === 'dc') return r.waves.series.length ? { kind: r.kind, x: r.waves.t, series: r.waves.series, bode: [], label, at: Date.now() } : null;
  return null;
}

/** The same x grid, sample for sample (two runs of equal length that start and end together can still step differently). */
const sameGrid = (x: ArrayLike<number>, to: ArrayLike<number>): boolean => {
  if (x === to) return true;
  if (x.length !== to.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== to[i]) return false;
  return true;
};

const onGrid = (x: ArrayLike<number>, v: ArrayLike<number>, to: ArrayLike<number>): Float64Array | number[] => {
  if (sameGrid(x, to)) return v as Float64Array;
  return Float64Array.from(resampleF32(x, v, to));
};

/** The reference's traces on the x grid of a run, named "ref · <name>" and marked, for the traces the run has (a signal the
 *  new run lacks has nothing to compare). Empty when the kinds differ. */
export function refTraces(ref: Reference | null, r: AnalysisResult | null): Series[] {
  if (!ref || !r || r.kind !== ref.kind || r.kind === 'ac') return [];
  const have = new Map(r.waves.series.map(s => [s.name, s]));
  return ref.series.filter(s => have.has(s.name)).map(s => ({ name: REF_PREFIX + s.name, unit: s.unit, values: onGrid(ref.x, s.values, r.waves.t), color: have.get(s.name)!.color ?? 'var(--muted)', ref: true }));
}
export function refBode(ref: Reference | null, r: AnalysisResult | null): BodeSeries[] {
  if (!ref || !r || r.kind !== 'ac' || ref.kind !== 'ac') return [];
  const have = new Set(r.bode.series.map(s => s.name));
  return ref.bode.filter(s => have.has(s.name)).map(s => ({ name: REF_PREFIX + s.name, magDb: onGrid(ref.x, s.magDb, r.bode.f) as Float64Array, phaseDeg: onGrid(ref.x, s.phaseDeg, r.bode.f) as Float64Array, ref: true }));
}
