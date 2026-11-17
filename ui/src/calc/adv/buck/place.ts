// The circuit the buck / boost Verify tab places (pure, tested with bspice in ui/tests/calc-adv-power.test.mjs): the
// stage at one input corner with the design's parts, the transient that settles it and the measurements whose limits
// are the calculator's prediction for that circuit.
import type { CalcOpen } from '../../types';
import * as M from './model';
import type { Design, Result } from './model';

const { eng } = M;
/** the design the model works on, from the Advanced state */
export function designOf(a: any): Design {
  return { stage: a.stage === 'boost' ? 'boost' : 'buck', rect: a.rect === 'diode' ? 'diode' : 'sync', ctl: a.ctl === 'vm' || a.ctl === 'cot' ? a.ctl : 'pcm', p: a.p, ind: a.ind, cout: a.cout, cin: a.cin, sw: a.sw };
}
/** the Verify tab's circuit: the stage at a corner, with the design's parts */
export function placeSpec(d: Design, r: Result, corner: 0 | 1 | 2) {
  const pl = M.placed(d, r, corner);
  const ind: Record<string, any> = { l: pl.ind.l, dcr: pl.ind.dcr, ic: pl.ind.ic };
  if (pl.ind.lisat) ind.lisat = pl.ind.lisat; else if (pl.ind.isat) ind.isat = pl.ind.isat;
  const cap: Record<string, any> = { c: pl.cap.c, esr: pl.cap.esr, cbias: pl.cap.cbias, ic: pl.cap.ic };
  if (pl.cap.esl) cap.esl = pl.cap.esl;
  const spec = { boost: pl.boost, sync: pl.sync, vin: pl.vin, d: pl.d, fs: pl.fs, rload: pl.rload, ind, cap, rhs: pl.sync ? pl.rhs : undefined, rls: pl.rls };
  const T = 1 / pl.fs, stop = Math.min(Math.max(12 * pl.rload * pl.cap.c, 100 * T), 3000 * T), from = stop - 20 * T;
  const tol = pl.sync ? 0.03 : 0.06;
  const open: CalcOpen = {
    view: 'split', analysis: { kind: 'tran', args: { stop, maxStep: T / 200 } },
    measurements: [
      { name: 'Output mean', kind: 'mean', signal: 'V(OUT)', min: pl.vout * (1 - tol), max: pl.vout * (1 + tol), args: { from } },
      { name: 'Inductor ripple current', kind: 'ripple', signal: 'I(L_PS)', min: pl.pred.dil * 0.9, max: pl.pred.dil * 1.1, args: { from } },
      { name: 'Inductor peak', kind: 'max', signal: 'I(L_PS)', min: pl.pred.ipk * 0.95, max: pl.pred.ipk * 1.05, args: { from } },
      { name: 'Output ripple', kind: 'ripple', signal: 'V(OUT)', min: pl.pred.dv * 0.85, max: pl.pred.dv * 1.15, args: { from } },
    ],
    note: `Placed the ${pl.boost ? 'boost' : 'buck'} stage at Vin ${eng(pl.vin, 'V')} and ran a transient. Inductor ripple should read about ${eng(pl.pred.dil, 'A')}, peak ${eng(pl.pred.ipk, 'A')}, output ripple ${eng(pl.pred.dv, 'V')}.`,
  };
  return { pl, spec, open, stop, from, tol };
}

