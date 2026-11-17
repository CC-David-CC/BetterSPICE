// Circuits the PCB Advanced views place (drawing rules: library symbols, drawn wires, no label ties, a source and probes).
import type { Op as EditOp } from '../../editor/docops';
import type { CalcContext } from '../types';
import { pickWire, seriesOps } from '../defs/trace';

export { pickWire, seriesOps };

/** a source (Rs), one line part, a load (Rl): V in and V out probed. Same layout as the Simple line test. */
export function lineTestOps(at: [number, number], o: { src: { type: string; p: Record<string, any> }; rs: number; rl: number; tl: { variant: string; p: Record<string, any> } }): EditOp[] {
  const [X, Y] = at;
  const R = (id: string, a: [number, number], b: [number, number], p: any): EditOp => ({ op: 'add', part: { type: 'res', id, pins: [a, b] as any, p } });
  return [
    { op: 'add', part: { type: o.src.type, id: 'V1', pins: [[X, Y + 2], [X, Y + 6]] as any, p: o.src.p } },
    R('RS', [X + 4, Y + 2], [X + 8, Y + 2], { r: o.rs }),
    { op: 'add', part: { type: 'tline', id: 'TL1', variant: o.tl.variant, pins: [[X + 8, Y + 2], [X + 8, Y + 4], [X + 14, Y + 2], [X + 14, Y + 4]] as any, p: o.tl.p } },
    R('RL', [X + 18, Y + 2], [X + 18, Y + 6], { r: o.rl }),
    { op: 'wire', a: [X, Y + 2], b: [X + 4, Y + 2] },
    { op: 'wire', a: [X + 14, Y + 2], b: [X + 18, Y + 2] },
    { op: 'wire', a: [X, Y + 6], b: [X, Y + 8] },
    { op: 'wire', a: [X, Y + 8], b: [X + 8, Y + 8] },
    { op: 'wire', a: [X + 8, Y + 4], b: [X + 8, Y + 8] },
    { op: 'wire', a: [X + 8, Y + 8], b: [X + 14, Y + 8] },
    { op: 'wire', a: [X + 14, Y + 4], b: [X + 14, Y + 8] },
    { op: 'wire', a: [X + 14, Y + 8], b: [X + 18, Y + 8] },
    { op: 'wire', a: [X + 18, Y + 6], b: [X + 18, Y + 8] },
    { op: 'add', part: { type: 'gnd', id: 'GND1', pins: [[X + 8, Y + 8]] as any } },
    { op: 'label', name: 'IN', at: [X + 8, Y + 2] },
    { op: 'label', name: 'OUT', at: [X + 14, Y + 2] },
    { op: 'probe', probe: { label: 'V in', kind: 'v', at: [X + 8, Y + 2] } as any },
    { op: 'probe', probe: { label: 'V out', kind: 'v', at: [X + 14, Y + 2] } as any },
  ];
}
/** a resistor with the copper tempco at a temperature, and optionally an inductor, in series with the selected wire */
export function seriesParts(ctx: CalcContext, parts: { type: string; id: string; p: Record<string, any> }[]): EditOp[] | null {
  const w = pickWire(ctx);
  return w ? seriesOps(w, parts) : null;
}
/** the copper resistor: r at 20 °C with the tempco, running at `temp` */
export const copperRes = (id: string, r20: number, temp: number) => ({ type: 'res', id, p: { r: r20, tc1: 0.00393, tnom: 20, temp: Math.round(temp * 100) / 100 } });
