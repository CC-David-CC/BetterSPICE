// Placing the Advanced pad: a source behind Z1 (RS), the pad, a Z2 load (RL), IN and OUT probed, drawn with the
// calculators' ladder placer (lib/ladder.ts). The bridged T adds R4 over the top, from the input node to the output
// node, as drawn wires. The AC check: V(OUT) = −(attenuation + 6.02 dB + 10 log(Z1/Z2)), V(IN) = 20 log |Zin/(Z1 + Zin)|.
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { ladderOps } from '../../lib/ladder';
import type { El } from '../../lib/num';
import { eng } from '../analog-lib';
import { voutGainDb, vinGainDb, type AttenResult } from './model';

type Pt = [number, number];
const R = (at: 'series' | 'shunt', v: number, id: string): El => ({ at, t: 'R', v: +v.toPrecision(6), id });

/** the ladder elements of a Pi, T or L pad (the bridged T without its bridge) */
export function padLadder(r: AttenResult): El[] {
  const v = r.vals;
  if (r.topo === 'pi') return [R('shunt', v[0], 'R1'), R('series', v[1], 'R2'), R('shunt', v[2], 'R3')];
  if (r.topo === 't') return [R('series', v[0], 'R1'), R('shunt', v[1], 'R2'), R('series', v[2], 'R3')];
  if (r.topo === 'bt') return [R('series', v[0], 'R1'), R('shunt', v[2], 'R3'), R('series', v[1], 'R2')];
  return r.z1 >= r.z2 ? [R('series', v[0], 'R1'), R('shunt', v[1], 'R2')] : [R('shunt', v[0], 'R1'), R('series', v[1], 'R2')];
}

export function placeOps(r: AttenResult, o: Pt): Op[] {
  const ops = ladderOps({ source: { id: 'V1', type: 'vsin', p: { amp: 1, freq: 1000 } }, rs: +r.z1.toPrecision(6), els: padLadder(r), rl: +r.z2.toPrecision(6) }, o);
  if (r.topo === 'bt') {
    // the ladder: RS ends at x+6 (the IN node), R1 x+8..x+12, R3 shunt at x+16, R2 x+18..x+22 (the OUT node)
    const [X, Y] = o, yb = Y - 4;
    ops.push({ op: 'add', part: { id: 'R4', type: 'res', at: [X + 14, yb], rot: 0, p: { r: +r.vals[3].toPrecision(6) } } });
    for (const [a, b] of [[[X + 6, Y], [X + 6, yb]], [[X + 6, yb], [X + 12, yb]], [[X + 16, yb], [X + 22, yb]], [[X + 22, yb], [X + 22, Y]]] as [Pt, Pt][]) ops.push({ op: 'wire', a, b });
  }
  return ops;
}

/** the AC check after placing: the gain of V(OUT) and of V(IN) at 1 kHz */
export function placeOpen(r: AttenResult): CalcOpen {
  const g = voutGainDb(r), gi = vinGainDb(r);
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V1', fStart: 10, fStop: 1e6, ppd: 20 } },
    measurements: [
      { name: 'Pad gain at 1 kHz', kind: 'gain', signal: 'V(OUT)', args: { at: 1000 }, min: +(g - 0.02).toFixed(3), max: +(g + 0.02).toFixed(3) },
      { name: 'Pad input match', kind: 'gain', signal: 'V(IN)', args: { at: 1000 }, min: +(gi - 0.05).toFixed(3), max: +(gi + 0.05).toFixed(3) },
    ],
    note: `Placed the pad between a ${eng(r.z1, 'Ω')} source and a ${eng(r.z2, 'Ω')} load. OUT must read ${g.toFixed(3)} dB and IN ${gi.toFixed(3)} dB.`,
  };
}
