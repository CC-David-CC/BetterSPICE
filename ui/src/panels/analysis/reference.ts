// Keep as reference: the result on screen is kept, and later runs of the same kind draw it dashed behind their own
// traces, with the difference to it in the hover readout. Up to MAX_REFS are kept at once, each with its own name and
// colour, shown or hidden one by one. Pure helpers here, the signal in state.ts.
import type { AnalysisResult, BodeSeries, Series } from './types';
import { resampleF32 } from './tolerance';

export const REF_PREFIX = 'ref · ';
/** How many reference runs are kept at once: keeping one more drops the oldest. */
export const MAX_REFS = 5;
/** One colour per reference slot (Ref 1 ... Ref 5): mid tones that read on the dark and the light ground. */
export const REF_COLOURS = ['#9CA3AF', '#06B6D4', '#D946EF', '#84CC16', '#F59E0B'];

export interface Reference {
  kind: 'tran' | 'dc' | 'ac';
  x: ArrayLike<number>;
  series: Series[];
  bode: BodeSeries[];
  /** a short description for the button ("Transient 20 ms, 14:02") */
  label: string;
  at: number;
  /** its short name on the plot and its button ("Ref 1"), its colour, and whether its traces are drawn */
  name: string;
  color: string;
  on: boolean;
}

/** What a result offers as a reference: tran, dc and ac runs with at least one trace. */
export function referenceOf(r: AnalysisResult | null, label: string, name = 'Ref 1', color = REF_COLOURS[0]): Reference | null {
  if (!r) return null;
  const base = { label, at: Date.now(), name, color, on: true };
  // (a kept reference's own traces are never references again)
  if (r.kind === 'ac') { const b = r.bode.series.filter(s => !s.ref); return b.length ? { kind: 'ac', x: r.bode.f, series: [], bode: b, ...base } : null; }
  if (r.kind === 'tran' || r.kind === 'dc') { const w = r.waves.series.filter(s => !s.ref); return w.length ? { kind: r.kind, x: r.waves.t, series: w, bode: [], ...base } : null; }
  return null;
}

/** The list after keeping `make(name, colour)`: it takes the lowest free slot (Ref 1 ... Ref 5, each slot its colour);
 *  with all slots taken the oldest is dropped first. `dropped` is the reference that made room. */
export function addReference(refs: Reference[], make: (name: string, color: string) => Reference | null): { refs: Reference[]; added: Reference | null; dropped: Reference | null } {
  let list = refs, dropped: Reference | null = null;
  if (list.length >= MAX_REFS) { dropped = list.reduce((a, b) => (b.at < a.at ? b : a)); list = list.filter(x => x !== dropped); }
  const used = new Set(list.map(x => x.name));
  let slot = 0;
  while (used.has(`Ref ${slot + 1}`)) slot++;
  const added = make(`Ref ${slot + 1}`, REF_COLOURS[slot % REF_COLOURS.length]);
  if (!added) return { refs, added: null, dropped: null };
  return { refs: [...list, added], added, dropped };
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

/** The shown references' traces on the x grid of a run, named "<Ref n> · <name>", in the reference's colour, marked as a
 *  reference of the live trace they compare with (`refOf`), for the traces the run has (a signal the new run lacks has
 *  nothing to compare). Empty when the kinds differ. */
const listOf = (refs: Reference[] | Reference | null): Reference[] => (Array.isArray(refs) ? refs : refs ? [refs] : []).filter(x => x.on !== false);
export function refTraces(refs: Reference[] | Reference | null, r: AnalysisResult | null): Series[] {
  if (!r || (r.kind !== 'tran' && r.kind !== 'dc')) return [];
  const kind = r.kind, w = r.waves, have = new Map<string, Series>(w.series.filter(s => !s.ref).map(s => [s.name, s]));
  return listOf(refs).filter(ref => ref.kind === kind).flatMap(ref => ref.series.filter(s => have.has(s.name))
    .map(s => ({ name: `${ref.name ?? 'ref'} · ${s.name}`, unit: s.unit, values: onGrid(ref.x, s.values, w.t), color: ref.color ?? have.get(s.name)!.color ?? 'var(--muted)', ref: true, refOf: s.name })));
}
export function refBode(refs: Reference[] | Reference | null, r: AnalysisResult | null): BodeSeries[] {
  if (!r || r.kind !== 'ac') return [];
  const b = r.bode, have = new Set(b.series.filter(s => !s.ref).map(s => s.name));
  return listOf(refs).filter(ref => ref.kind === 'ac').flatMap(ref => ref.bode.filter(s => have.has(s.name))
    .map(s => ({ name: `${ref.name ?? 'ref'} · ${s.name}`, magDb: onGrid(ref.x, s.magDb, b.f) as Float64Array, phaseDeg: onGrid(ref.x, s.phaseDeg, b.f) as Float64Array, ref: true, refOf: s.name, color: ref.color })));
}
