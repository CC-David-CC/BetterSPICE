// Placing the active filter: V_FL (a 1 V sine, the AC source; a unit step for the step run) and the sections left to right, each an op-amp (3-pin, the
// calculator's GBW, A0 and Ro) with its resistors and capacitors drawn with library symbols and wires. Signal row on y,
// feedback parts above it, shunt parts below to their own ground symbol. Every wire ends on a pin or on another wire's
// end (T junctions are split), so the drawing check finds no dangling or crossing wire. IN and OUT are labelled and
// probed. The AC check: the gain at the passband point, the −3 dB point (bw3db for a low pass, the gain at f3 for a high
// pass) and the stopband, against the calculator's real-op-amp response.
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { eng } from '../analog-lib';
import { flVerifyPoints, type FilterResult, type Stage } from './model';
import { Draw } from '../analog-draw';

type Pt = [number, number];
/** one section with its input at (x0, y) on the signal row; returns the x of its output on the same row */
function section(d: Draw, s: Stage, n: number, x0: number, y: number, amp: Record<string, number>): number {
  const c = s.comps, u = (dx: number, dy: number): Pt => [x0 + dx, y + dy], t = s.type, lp = t.includes('lp');
  const id = (k: string) => `${k}_${n}`, oa = id('U');
  // op-amp, 3 pin: in+ (-3, +1), in- (-3, -1), out (+3, 0) from its centre
  const opamp = (cxy: Pt) => d.part(oa, 'opamp', cxy, 0, { ...amp }, [[cxy[0] - 3, cxy[1] + 1], [cxy[0] - 3, cxy[1] - 1], [cxy[0] + 3, cxy[1]]], '3pin');
  const A = lp ? 'R' : 'C', B = lp ? 'C' : 'R';
  if (t === 'sk-lp2' || t === 'sk-hp2') {
    // series 1, series 2, shunt to ground at the + input, feedback from the middle node to the output; buffer feedback
    d.rc(A, id(lp ? 'R1' : 'C1'), u(2, 0), false, lp ? c.R1! : c.C1!); d.rc(A, id(lp ? 'R2' : 'C2'), u(8, 0), false, lp ? c.R2! : c.C2!);
    d.w(u(4, 0), u(6, 0)); opamp(u(15, -1)); d.w(u(10, 0), u(12, 0));
    d.rc(B, id(lp ? 'C2' : 'R2'), u(11, 3), true, lp ? c.C2! : c.R2!); d.w(u(11, 0), u(11, 1)); d.gnd(u(11, 5));
    d.w(u(12, -2), u(12, -4), u(20, -4));
    d.rc(B, id(lp ? 'C1' : 'R1'), u(8, -6), false, lp ? c.C1! : c.R1!); d.w(u(5, 0), u(5, -6), u(6, -6)); d.w(u(10, -6), u(20, -6), u(20, -4), u(20, -1), u(20, 0));
    d.w(u(18, -1), u(20, -1));
    return x0 + 20;
  }
  if (t === 'sk-lp1' || t === 'sk-hp1') {
    d.rc(A, id(lp ? 'R1' : 'C1'), u(2, 0), false, lp ? c.R1! : c.C1!); opamp(u(9, -1)); d.w(u(4, 0), u(6, 0));
    d.rc(B, id(lp ? 'C1' : 'R1'), u(5, 3), true, lp ? c.C1! : c.R1!); d.w(u(5, 0), u(5, 1)); d.gnd(u(5, 5));
    d.w(u(6, -2), u(6, -4), u(14, -4), u(14, -1), u(14, 0)); d.w(u(12, -1), u(14, -1));
    return x0 + 14;
  }
  if (t === 'mfb-lp2' || t === 'mfb-hp2') {
    // series 1 into node 2, shunt node 2 to ground, series 2 into the - input; node 2 to the output (outer row) and the
    // - input to the output (inner row); + input to ground
    d.rc(A, id(lp ? 'R1' : 'C1'), u(2, 0), false, lp ? c.R1! : c.C1!); d.rc(A, id(lp ? 'R3' : 'C2'), u(8, 0), false, lp ? c.R3! : c.C2!);
    d.w(u(4, 0), u(6, 0)); opamp(u(15, 1)); d.w(u(10, 0), u(12, 0)); d.w(u(12, 2), u(12, 3)); d.gnd(u(12, 3));
    d.rc(B, id(lp ? 'C1' : 'R1'), u(5, 3), true, lp ? c.C1! : c.R1!); d.w(u(5, 0), u(5, 1)); d.gnd(u(5, 5));
    d.rc(B, id(lp ? 'C2' : 'R2'), u(15, -4), false, lp ? c.C2! : c.R2!); d.w(u(11, 0), u(11, -4), u(13, -4)); d.w(u(17, -4), u(20, -4));
    d.rc(A, id(lp ? 'R2' : 'C3'), u(8, -7), false, lp ? c.R2! : c.C3!); d.w(u(5, 0), u(5, -7), u(6, -7)); d.w(u(10, -7), u(20, -7), u(20, -4), u(20, 0), u(20, 1)); d.w(u(18, 1), u(20, 1));
    return x0 + 20;
  }
  if (t === 'mfb-lp1') {
    d.rc('R', id('R1'), u(2, 0), false, c.R1!); opamp(u(9, 1)); d.w(u(4, 0), u(6, 0)); d.w(u(6, 2), u(6, 3)); d.gnd(u(6, 3));
    d.rc('R', id('R2'), u(8, -4), false, c.R2!); d.w(u(5, 0), u(5, -4), u(6, -4)); d.w(u(10, -4), u(14, -4));
    d.rc('C', id('C1'), u(8, -7), false, c.C1!); d.w(u(5, -4), u(5, -7), u(6, -7)); d.w(u(10, -7), u(14, -7), u(14, -4), u(14, 0), u(14, 1)); d.w(u(12, 1), u(14, 1));
    return x0 + 14;
  }
  // mfb-hp1: C1 then R1 into the - input, R2 from the - input to the output
  d.rc('C', id('C1'), u(2, 0), false, c.C1!); d.rc('R', id('R1'), u(8, 0), false, c.R1!); d.w(u(4, 0), u(6, 0));
  opamp(u(15, 1)); d.w(u(10, 0), u(12, 0)); d.w(u(12, 2), u(12, 3)); d.gnd(u(12, 3));
  d.rc('R', id('R2'), u(15, -4), false, c.R2!); d.w(u(11, 0), u(11, -4), u(13, -4)); d.w(u(17, -4), u(20, -4), u(20, 0), u(20, 1)); d.w(u(18, 1), u(20, 1));
  return x0 + 20;
}

/** 'sin' the AC source, 'step' a 0 to 1 V step (the transient run), 'tol' the AC source with every R and C at its
 *  tolerance and the AC setup the Monte Carlo repeats */
export type Src = 'sin' | 'step' | 'tol';
const p6 = (x: number) => +x.toPrecision(6);
/** the step run's timing: the edge at t0, the run Tend after it (the calculator's step span) */
export function stepTiming(r: FilterResult) { const T = r.step[r.step.length - 1][0], t0 = p6(T * 0.05); return { t0, stop: p6(t0 + T), maxStep: p6(T / 2000), T }; }
/** the AC sweep of the checks (also what the Monte Carlo repeats) */
export function acArgs(r: FilterResult) { const v = flVerifyPoints(r); return { source: 'V_FL', fStart: +(r.low ? v.fRef / 1.01 : Math.min(r.o.fstop, r.o.fc) / 20).toPrecision(4), fStop: +(r.low ? Math.max(r.o.fstop, r.o.fc) * 20 : v.fRef * 1.01).toPrecision(4), ppd: 100 }; }

export function placeOps(r: FilterResult, o: Pt, src: Src = 'sin'): Op[] {
  const [X, Y] = o, d = new Draw('FL'), amp = { gbw: +r.o.gbw.toPrecision(6), gain: +(10 ** (r.o.a0db / 20)).toPrecision(6), rout: +r.o.ro.toPrecision(6) };
  const dist = r.o.dist === 'uniform' ? 'uniform' : 'gauss';
  if (src === 'tol') { d.xR = { tol: p6(r.o.rtol), tolDist: dist }; d.xC = { tol: p6(r.o.ctol), tolDist: dist }; }
  const tm = stepTiming(r);
  d.part('V_FL', src === 'step' ? 'vpulse' : 'vsin', [X, Y + 4], 0, src === 'step' ? { v1: 0, v2: 1, delay: tm.t0, rise: p6(tm.T / 1e5), fall: p6(tm.T / 1e5), width: p6(tm.T * 10), period: p6(tm.T * 20) } : { amp: 1, freq: +r.o.fc.toPrecision(6) }, [[X, Y + 2], [X, Y + 6]]);
  d.gnd([X, Y + 6]); d.w([X, Y], [X, Y + 2]); d.w([X, Y], [X + 2, Y]);
  let x = X + 2;
  r.st.forEach((s, i) => { const xe = section(d, s, i + 1, x, Y, amp); d.w([xe, Y], [xe + 2, Y]); x = xe + 2; });
  const ops = [...d.ops, ...d.wires()];
  ops.push({ op: 'label', name: 'IN', at: [X, Y] }, { op: 'probe', probe: { label: 'V IN', kind: 'v', at: [X, Y] } });
  ops.push({ op: 'label', name: 'OUT', at: [x, Y] }, { op: 'probe', probe: { label: 'V OUT', kind: 'v', at: [x, Y] } });
  // the Monte Carlo repeats the AC analysis with the setup of its own tab
  if (src === 'tol') ops.push({ op: 'set', id: '$doc', key: 'sim.ac', value: acArgs(r) } as Op);
  return ops;
}

/** the AC sweep and the measurements of the placed chain */
export function placeOpen(r: FilterResult): CalcOpen {
  const v = flVerifyPoints(r), m: NonNullable<CalcOpen['measurements']> = [];
  if (r.low) m.push({ name: 'Filter -3 dB', kind: 'bw3db', signal: 'V(OUT)', min: +(v.f3 * 0.99).toPrecision(6), max: +(v.f3 * 1.01).toPrecision(6) });
  else m.push({ name: 'Filter gain at -3 dB point', kind: 'gain', signal: 'V(OUT)', args: { at: +v.f3.toPrecision(6) }, min: +(v.g3 - 0.15).toFixed(3), max: +(v.g3 + 0.15).toFixed(3) });
  m.push({ name: 'Filter passband gain', kind: 'gain', signal: 'V(OUT)', args: { at: +v.fRef.toPrecision(6) }, min: +(v.gRef - 0.1).toFixed(3), max: +(v.gRef + 0.1).toFixed(3) });
  m.push({ name: 'Filter stopband gain', kind: 'gain', signal: 'V(OUT)', args: { at: +v.fStop.toPrecision(6) }, min: +(v.gStop - 0.5).toFixed(3), max: +(v.gStop + 0.5).toFixed(3) });
  return {
    view: 'split',
    analysis: { kind: 'ac', args: acArgs(r) },
    measurements: m,
    note: `Placed ${r.st.length} op-amp section${r.st.length > 1 ? 's' : ''} with V_FL and ran the AC analysis. The −3 dB point must read ${eng(v.f3, 'Hz')} and the stopband ${v.gStop.toFixed(1)} dB at ${eng(v.fStop, 'Hz')}.`,
  };
}

/** the step run: overshoot and 1 % settling of a low pass, the undershoot of a high pass, against the calculator's
 *  step of the rounded parts (ideal op-amps; the placed op-amps have the GBW typed) */
export function stepOpen(r: FilterResult): CalcOpen {
  const tm = stepTiming(r), m: NonNullable<CalcOpen['measurements']> = [];
  if (r.low) {
    const os = r.os * 100;
    m.push({ name: 'Step overshoot', kind: 'overshoot', signal: 'V(OUT)', min: +Math.max(0, os - 1).toFixed(2), max: +(os + 1).toFixed(2), args: { from: tm.t0, to: tm.stop } });
    m.push({ name: 'Settling to 1 %', kind: 'settling', signal: 'V(OUT)', min: p6(r.ts * 0.95), max: p6(r.ts * 1.05), args: { from: tm.t0, to: tm.stop, band: 0.01 } });
  } else {
    const ys = r.step.map(q => q[1]), kp = r.st.reduce((a, s) => a * s.act.k, 1), ext = kp > 0 ? Math.min(...ys) : Math.max(...ys), tol = 0.03 * Math.abs(kp);
    m.push({ name: kp > 0 ? 'Step undershoot' : 'Step overshoot (inverted)', kind: kp > 0 ? 'min' : 'max', signal: 'V(OUT)', min: p6(ext - tol), max: p6(ext + tol), args: { from: p6(tm.t0 + tm.T * 0.01), to: tm.stop } });
  }
  return {
    view: 'split', analysis: { kind: 'tran', args: { stop: tm.stop, maxStep: tm.maxStep } }, measurements: m,
    note: `Placed the chain with a 1 V step at ${eng(tm.t0, 's')} and ran the transient. ${r.low ? `The overshoot must read ${(r.os * 100).toFixed(1)} % and the 1 % settling ${eng(r.ts, 's')}.` : 'The undershoot is checked against the calculator.'}`,
  };
}
/** the Monte Carlo run: every R and C drawn inside its tolerance, the AC analysis repeated; the −3 dB point (low pass)
 *  or the gain at the −3 dB point (high pass) within the calculator's tolerance band */
export function tolOpen(r: FilterResult): CalcOpen {
  const v = flVerifyPoints(r), lo = Math.min(...r.f3s), hi = Math.max(...r.f3s), w = (hi - lo) * 0.25;
  const m: NonNullable<CalcOpen['measurements']> = r.low
    ? [{ name: 'Filter -3 dB, Monte Carlo', kind: 'bw3db', signal: 'V(OUT)', min: p6(r.f3c * (1 + lo - w)), max: p6(r.f3c * (1 + hi + w)) }]
    : [{ name: 'Filter gain at -3 dB, Monte Carlo', kind: 'gain', signal: 'V(OUT)', args: { at: p6(v.f3) }, min: +(v.g3 - 3).toFixed(2), max: +(v.g3 + 3).toFixed(2) }];
  return {
    view: 'split', analysis: { kind: 'tol', args: { mode: 'mc', base: 'ac', runs: 200, seed: 1 } }, measurements: m,
    note: `Placed the chain with R at ±${r.o.rtol} % and C at ±${r.o.ctol} % and ran 200 Monte Carlo AC runs. The −3 dB spread must stay near ±${(Math.max(Math.abs(lo), Math.abs(hi)) * 100).toFixed(1)} %.`,
  };
}
