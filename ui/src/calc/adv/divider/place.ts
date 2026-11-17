// Placing the Advanced divider: V1 at Vin nominal, R1 over R2, and the load: a resistor, or the ADC pin as Cf with the
// pin leakage as a current source drawn out of OUT (− pin on OUT, + pin on ground: the source pushes its current out of
// + into the circuit, so it takes it from OUT). Drawn with the ladder placer; the operating point checks V(OUT).
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { ladderOps } from '../../lib/ladder';
import type { El } from '../../lib/num';
import { eng } from '../analog-lib';
import { vOutPlaced, type DividerResult } from './model';

type Pt = [number, number];
export function placeOps(r: DividerResult, o: Pt): Op[] {
  const p = (x: number) => +x.toPrecision(6), ld = r.o.load;
  const els: El[] = [{ at: 'series', t: 'R', v: p(r.r1), id: 'R1' }, { at: 'shunt', t: 'R', v: p(r.r2), id: 'R2' }];
  if (ld === 'res') els.push({ at: 'shunt', t: 'R', v: p(r.o.rl), id: 'RLOAD' });
  if (ld === 'adc' && r.o.cf > 0) els.push({ at: 'shunt', t: 'C', v: p(r.o.cf), id: 'CF' });
  const ops = ladderOps({ source: { id: 'V1', type: 'vdc', p: { v: p(r.o.vinNom) } }, els, noIn: true }, o);
  if (ld === 'adc' && r.o.ileak > 0) {
    const out = (ops.find(x => x.op === 'label' && (x as any).name === 'OUT') as any).at as Pt, x = out[0] + 6, yb = o[1] + 8;
    ops.push({ op: 'add', part: { id: 'ILEAK', type: 'idc', at: [x, out[1] + 4], rot: 2, p: { i: p(r.o.ileak) } } });
    for (const [a, b] of [[out, [x, out[1]]], [[x, out[1]], [x, out[1] + 2]], [[x, out[1] + 6], [x, yb]], [[out[0], yb], [x, yb]]] as [Pt, Pt][]) ops.push({ op: 'wire', a, b });
  }
  return ops;
}
export function placeOpen(r: DividerResult): CalcOpen {
  const v = vOutPlaced(r);
  return {
    view: 'split', analysis: { kind: 'op', args: {} },
    measurements: [{ name: 'Divider output', kind: 'value', signal: 'V(OUT)', min: +(v * 0.999).toPrecision(6), max: +(v * 1.001).toPrecision(6) }],
    note: `Placed the divider (${eng(r.r1, 'Ω')} over ${eng(r.r2, 'Ω')}${r.o.load === 'adc' ? ', Cf and the pin leakage' : r.o.load === 'res' ? ' and the load' : ''}) and ran the operating point. OUT must read ${eng(v, 'V', 5)}.`,
  };
}
