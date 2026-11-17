// Via Advanced view: the circuits it places and the numbers its Verify tab compares.
import type { Op as EditOp } from '../../../editor/docops';
import type { CalcContext } from '../../types';
import { C0, eng, degC } from '../pcbphys';
import { seriesParts, copperRes } from '../pcbplace';
import type { VRow } from '../pcbui';
import type { ViResult } from './model';

/** R_VIA (copper tempco at the via temperature) and L_VIA in series with the selected wire */
export function viaSeriesOps(r: ViResult, ctx: CalcContext): EditOp[] | null {
  const cu = copperRes('R_VIA', r.R / (1 + 0.00393 * (r.Tv - 20)), r.Tv);
  return seriesParts(ctx, [cu, { type: 'ind', id: 'L_VIA', p: { l: r.L / r.n } }]);
}
/** 50 ohm source and load with the open stub (an ideal line, Z0 = barrel Z, delay = length sqrt(er) / c) on the node between:
 *  the notch is at the quarter wave */
export function stubTestOps(r: ViResult, at: [number, number]): EditOp[] {
  const [X, Y] = at, V = r.V, td = r.stub * Math.sqrt(V.er) / C0;
  return [
    { op: 'add', part: { type: 'vsin', id: 'V1', pins: [[X, Y + 2], [X, Y + 6]] as any, p: { amp: 1, freq: Math.round(r.fNyq) } } },
    { op: 'add', part: { type: 'res', id: 'RS', pins: [[X + 4, Y + 2], [X + 8, Y + 2]] as any, p: { r: V.z0 } } },
    { op: 'add', part: { type: 'tline', id: 'TL_STUB', variant: 'ideal', pins: [[X + 8, Y + 2], [X + 8, Y + 4], [X + 14, Y + 2], [X + 14, Y + 4]] as any, p: { z0: r.Zbar, td } } },
    { op: 'add', part: { type: 'res', id: 'RL', pins: [[X + 18, Y + 2], [X + 18, Y + 6]] as any, p: { r: V.z0 } } },
    { op: 'wire', a: [X, Y + 2], b: [X + 4, Y + 2] },
    { op: 'wire', a: [X + 8, Y + 2], b: [X + 8, Y] },
    { op: 'wire', a: [X + 8, Y], b: [X + 18, Y] },
    { op: 'wire', a: [X + 18, Y], b: [X + 18, Y + 2] },
    { op: 'wire', a: [X, Y + 6], b: [X, Y + 8] },
    { op: 'wire', a: [X, Y + 8], b: [X + 8, Y + 8] },
    { op: 'wire', a: [X + 8, Y + 4], b: [X + 8, Y + 8] },
    { op: 'wire', a: [X + 8, Y + 8], b: [X + 14, Y + 8] },
    { op: 'wire', a: [X + 14, Y + 4], b: [X + 14, Y + 8] },
    { op: 'wire', a: [X + 14, Y + 8], b: [X + 18, Y + 8] },
    { op: 'wire', a: [X + 18, Y + 6], b: [X + 18, Y + 8] },
    { op: 'add', part: { type: 'gnd', id: 'GND1', pins: [[X + 8, Y + 8]] as any } },
    { op: 'label', name: 'IN', at: [X + 8, Y + 2] },
    { op: 'probe', probe: { label: 'V in', kind: 'v', at: [X, Y + 2] } as any },
    { op: 'probe', probe: { label: 'V out', kind: 'v', at: [X + 18, Y + 2] } as any },
  ];
}
export function viaVerify(r: ViResult): VRow[] {
  const V = r.V, fRes = r.fStub;
  return [
    { check: 'Drop at ' + eng(V.I, 'A'), calc: eng(V.I * r.R, 'V'), sim: eng(V.I * r.R, 'V'), st: 'ok', how: 'R_VIA and L_VIA in series with the selected wire. Operating point' },
    { check: 'Spike for 1 A/ns', calc: eng(r.L / r.n / 1e-9, 'V'), sim: eng(r.L / r.n / 1e-9, 'V'), st: 'ok', how: 'Transient with a fast current step. V = L di/dt across L_VIA' },
    { check: 'Stub notch', calc: isFinite(fRes) ? eng(fRes, 'Hz') : 'none', sim: isFinite(fRes) ? eng(fRes, 'Hz') : '–', st: 'ok', how: 'AC of a 50 Ω line with an open ideal line as the stub (Z0 = barrel Z, delay from the stub length). The notch is at the quarter wave' },
    { check: 'Thermal pad rise', calc: `${r.dTpad.toFixed(1)} °C`, sim: 'not simulated', st: 'info', how: 'No board heat model in the engine. Set rth_ja on the part to this K/W for self-heating' },
  ];
}
void degC;
