// Placing a calculator's circuit: a source, an optional source resistance, the ladder of series and shunt elements, an
// optional load, one ground, and the IN / OUT net labels with probes. Drawn the way the drawing rules ask (library
// symbols placed with at / rot, wires that end on pins or on wire ends, signal left to right, ground at the bottom).
import type { Op } from '../../editor/docops';
import type { El } from './num';

type Pt = [number, number];
const TYPE = { R: 'res', L: 'ind', C: 'cap' } as const;
const KEY = { R: 'r', L: 'l', C: 'c' } as const;

export interface PlaceSpec {
  source: { id: string; type: 'vsin' | 'vdc' | 'vpulse'; p: Record<string, number> };
  /** source resistance placed as RS in series (the line impedance of a doubly terminated filter or pad) */
  rs?: number;
  els: El[];
  /** load resistance placed as RL across the output */
  rl?: number;
  inLabel?: string;
  outLabel?: string;
  /** no IN label and probe (a divider, where IN is the supply) */
  noIn?: boolean;
}

/** The ops for the circuit with its top left at `o`: the top rail on y = o[1], the ground rail 8 below. */
export function ladderOps(spec: PlaceSpec, o: Pt): Op[] {
  const [X, Y] = o, YB = Y + 8, ops: Op[] = [];
  const wire = (a: Pt, b: Pt) => { if (a[0] !== b[0] || a[1] !== b[1]) ops.push({ op: 'wire', a, b }); };
  const bottom: number[] = [X];
  ops.push({ op: 'add', part: { id: spec.source.id, type: spec.source.type, at: [X, Y + 4], rot: 0, p: spec.source.p } });
  wire([X, Y], [X, Y + 2]);
  wire([X, Y + 6], [X, YB]);
  let cx = X, inAt: Pt = [X, Y], prevShunt = false;
  const series = (id: string, type: string, p: Record<string, number>) => {
    ops.push({ op: 'add', part: { id, type, at: [cx + 4, Y], rot: 0, p } });
    wire([cx, Y], [cx + 2, Y]);
    cx += 6; prevShunt = false;
  };
  const shunt = (id: string, type: string, p: Record<string, number>) => {
    const xn = cx + (prevShunt ? 6 : 4);
    wire([cx, Y], [xn, Y]);
    ops.push({ op: 'add', part: { id, type, at: [xn, Y + 4], rot: 1, p } });
    wire([xn, Y], [xn, Y + 2]);
    wire([xn, Y + 6], [xn, YB]);
    bottom.push(xn);
    cx = xn; prevShunt = true;
  };
  if (spec.rs) { series('RS', 'res', { r: spec.rs }); inAt = [cx, Y]; }
  for (const e of spec.els) (e.at === 'series' ? series : shunt)(e.id!, TYPE[e.t], { [KEY[e.t]]: e.v });
  if (spec.rl) shunt('RL', 'res', { r: spec.rl });
  const outAt: Pt = [cx, Y];
  for (let i = 0; i + 1 < bottom.length; i++) wire([bottom[i], YB], [bottom[i + 1], YB]);
  ops.push({ op: 'add', part: { id: 'GND1', type: 'gnd', at: [X, YB] } });
  const inName = spec.inLabel ?? 'IN', outName = spec.outLabel ?? 'OUT';
  if (!spec.noIn) {
    ops.push({ op: 'label', name: inName, at: inAt });
    ops.push({ op: 'probe', probe: { label: `V ${inName}`, kind: 'v', at: inAt } });
  }
  ops.push({ op: 'label', name: outName, at: outAt });
  ops.push({ op: 'probe', probe: { label: `V ${outName}`, kind: 'v', at: outAt } });
  return ops;
}
