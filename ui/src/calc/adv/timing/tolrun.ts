// Placed tolerance runs (0.8.1): the circuit with `tol` on its parts, the base analysis' setup saved with it (the Analysis
// view repeats the base analysis from its own saved setup) and the Tolerance analysis opened with the measurements whose
// limits are the calculator's numbers, so the view shows the yield. Monte Carlo, seeded: the same runs in the app and in
// `bspice mcp` (tool `tolerance`).
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';

/** the base analysis' setup as the Analysis view keeps it: simulate {stop, maxStep} or ac {source, fStart, fStop, ppd} */
export const baseSetup = (base: 'tran' | 'ac', args: Record<string, any>): Op =>
  ({ op: 'set', id: '$doc', key: base === 'tran' ? 'sim.simulate' : 'sim.ac', value: args } as Op);

export function tolOpen(base: 'tran' | 'ac', runs: number, measurements: NonNullable<CalcOpen['measurements']>, note?: string): CalcOpen {
  return { view: 'split', analysis: { kind: 'tol', args: { mode: 'mc', runs, seed: 1, base } }, measurements, note };
}
