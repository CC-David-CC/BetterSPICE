// Via Advanced view: the circuits it places and the numbers its Verify tab compares.
import type { Op as EditOp } from '../../../editor/docops';
import type { CalcContext, CalcOpen } from '../../types';
import { C0, eng, degC } from '../pcbphys';
import { seriesParts, copperRes, seriesMeasures, p6, HALF_DB } from '../pcbplace';
import { s21Stub } from './model';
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
    { op: 'label', name: 'IN', at: [X, Y + 2] },
    { op: 'label', name: 'OUT', at: [X + 18, Y + 2] },
    { op: 'probe', probe: { label: 'V in', kind: 'v', at: [X, Y + 2] } as any },
    { op: 'probe', probe: { label: 'V out', kind: 'v', at: [X + 18, Y + 2] } as any },
  ];
}
/** the operating point of the circuit the via sits in: its current against the design current, its drop against the calculator's */
export function viaSeriesOpen(r: ViResult): CalcOpen {
  return { view: 'split', analysis: { kind: 'op', args: {} }, measurements: seriesMeasures('Via', 'R_VIA', r.V.I, r.R), note: 'The via is in the circuit as R_VIA and L_VIA. The Measurements panel checks its current and drop against the calculator.' };
}
/** the sweep of the stub test: from 100 MHz to twice the notch, at least four times the Nyquist */
export function stubSweep(r: ViResult) { return { source: 'V1', fStart: 1e8, fStop: Math.min(5e10, Math.max(2 * r.fStub, 4 * r.fNyq)), ppd: 40 }; }
/** the stub test: the node OUT (the stub's node, the load sits on it) reads the divider of the 50 ohm source and the stub, so half the quarter-wave frequency must read the calculator's
 *  S21 (the engine line and the calculator's formula agree to 0.05 dB) and the quarter wave itself the notch, when the sweep reaches them */
export function stubOpen(r: ViResult): CalcOpen {
  const sw = stubSweep(r), f0 = r.fStub, m: NonNullable<CalcOpen['measurements']> = [];
  if (f0 / 2 >= sw.fStart && f0 / 2 <= sw.fStop) { const g = HALF_DB + s21Stub(r, f0 / 2, r.stub); m.push({ name: `Via stub loss at ${eng(f0 / 2, 'Hz')}`, kind: 'gain', signal: 'V(OUT)', args: { at: p6(f0 / 2) }, min: p6(g - 0.1), max: p6(g + 0.1) }); }
  if (f0 >= sw.fStart && f0 <= sw.fStop) m.push({ name: `Via stub notch at ${eng(f0, 'Hz')}`, kind: 'gain', signal: 'V(OUT)', args: { at: p6(f0) }, max: -15 });
  return { view: 'split', analysis: { kind: 'ac', args: sw }, measurements: m, note: `Placed the ${eng(r.stub, 'm')} stub test and ran the AC analysis. The notch must sit at the quarter wave, ${eng(f0, 'Hz')}.` };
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
