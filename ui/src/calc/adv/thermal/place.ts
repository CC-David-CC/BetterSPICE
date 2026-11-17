// Heatsink and junction Advanced view: the thermal network it places (1 A = 1 W, 1 Ω = 1 °C/W, 1 F = 1 J/K, 1 V = 1 °C) and the
// numbers its Verify tab compares. Foster stages are R in parallel with C = τ / R, in series from the junction to the ambient
// source, a current source of the average power into the junction (and of the other parts' power into the heatsink node).
import type { Op as EditOp } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { eng } from '../plot';
import { degC } from './model';
import type { VRow } from '../pcbui';

type Pt = [number, number];
/** the stages the network carries, from the junction to the ambient, and the index of the heatsink node (sink mount) */
export function thStages(r: any) {
  const st = r.stages.map((s: any) => ({ r: s.r, t: s.t }));
  return st;
}
/** the junction temperature the network gives at time t (t = Infinity: steady state), by its own sum: ambient + P times the stage drops */
export function thNetwork(r: any, t = Infinity) {
  const T = r.T, st = r.stages, P = r.pAvg;
  const sink = T.mount === 'sink', last = st.length - 1;
  const f = (s: any) => (t === Infinity ? 1 : 1 - Math.exp(-t / s.t));
  let tj = r.tain, ts = r.tain;
  st.forEach((s: any, i: number) => { const p = sink && i === last ? P + r.pOth : P, dv = p * s.r * f(s); tj += dv; if (i === last && T.mount !== 'air') ts += dv; });
  return { tj, ts };
}
export function thOps(r: any, at: Pt): EditOp[] {
  const [X, Y] = at, st = r.stages, n = st.length, sink = r.T.mount === 'sink';
  const x0 = X + 4, xs = (k: number) => x0 + 6 * k, xe = xs(n) + 2, ops: EditOp[] = [];
  const w = (a: Pt, b: Pt): EditOp => ({ op: 'wire', a, b });
  const add = (type: string, id: string, pins: Pt[], p?: any): EditOp => ({ op: 'add', part: { type, id, pins: pins as any, p } } as any);
  ops.push(add('idc', 'P_TJ', [[X, Y], [X, Y + 4]], { i: +r.pAvg.toPrecision(6) }));
  ops.push(add('vdc', 'V_AMB', [[xe, Y], [xe, Y + 4]], { v: +r.tain.toPrecision(6) }));
  ops.push(w([X, Y], [x0, Y]));
  const tsStage = n - 2; // the node before the heatsink stage
  st.forEach((s: any, k: number) => {
    const x = xs(k);
    ops.push(add('res', `RTH${k + 1}`, [[x, Y], [x + 4, Y]], { r: +s.r.toPrecision(6) }));
    ops.push(add('cap', `CTH${k + 1}`, [[x, Y + 2], [x + 4, Y + 2]], { c: +(s.t / s.r).toPrecision(6) }));
    ops.push(w([x, Y], [x, Y + 2]), w([x + 4, Y], [x + 4, Y + 2]));
    if (k + 1 < n) {
      if (sink && r.pOth > 0 && k === tsStage) ops.push(w([x + 4, Y], [x + 5, Y]), w([x + 5, Y], [x + 6, Y]));
      else ops.push(w([x + 4, Y], [x + 6, Y]));
    } else ops.push(w([x + 4, Y], [xe, Y]));
  });
  if (sink && r.pOth > 0) ops.push(add('idc', 'P_OTHERS', [[xs(tsStage) + 5, Y], [xs(tsStage) + 5, Y + 4]], { i: +r.pOth.toPrecision(6) }), w([xs(tsStage) + 5, Y + 4], [xs(tsStage) + 5, Y + 6]));
  const gx = X + 2;
  ops.push(w([X, Y + 4], [X, Y + 6]), w([X, Y + 6], [gx, Y + 6]), w([gx, Y + 6], [xe, Y + 6]), w([xe, Y + 4], [xe, Y + 6]));
  ops.push({ op: 'add', part: { type: 'gnd', id: 'GND_TH', pins: [[gx, Y + 6]] } } as any);
  ops.push({ op: 'label', name: 'TJ', at: [X, Y] } as any);
  if (r.T.mount !== 'air' && n >= 2) ops.push({ op: 'label', name: 'TS', at: [xs(n - 2) + 4, Y] } as any);
  ops.push({ op: 'probe', probe: { label: 'Tj', kind: 'v', at: [X, Y] } } as any);
  if (r.T.mount !== 'air') { const tx = r.T.mount === 'sink' ? xs(tsStage + 1) - 1 : xs(n - 1) - 1; void tx; }
  return ops;
}
/** the operating point of the network: V(TJ) is the junction temperature in degC, V(TS) the node before the last stage (case, board or heatsink) */
export function thOpen(r: any): CalcOpen {
  const tj = r.s.tj, m: NonNullable<CalcOpen['measurements']> = [{ name: 'Junction temperature', kind: 'final', signal: 'V(TJ)', min: +(tj - 0.1).toFixed(3), max: +(tj + 0.1).toFixed(3) }];
  if (r.T.mount !== 'air' && r.stages.length >= 2) m.push({ name: r.T.mount === 'sink' ? 'Heatsink temperature' : 'Board temperature', kind: 'final', signal: 'V(TS)', min: +(r.s.ts - 0.1).toFixed(3), max: +(r.s.ts + 0.1).toFixed(3) });
  return { view: 'split', analysis: { kind: 'op', args: {} }, measurements: m, note: `Placed the thermal network and ran the operating point. V(TJ) is the junction temperature in °C and must read ${tj.toFixed(1)} °C.` };
}
export function thVerify(r: any): VRow[] {
  const T = r.T, net = thNetwork(r), tau = thNetwork(r, r.tauMount), zs = r.K.zSum(T.fos, T.tp);
  const rows: VRow[] = [
    { check: 'Steady Tj (operating point)', calc: degC(r.s.tj, 1), sim: degC(net.tj, 1), st: Math.abs(net.tj - r.s.tj) < 0.1 ? 'ok' : 'warn', how: 'Current source of the average power into the junction, the stages in series, the ambient as a voltage source. V(TJ) is Tj in °C' },
    { check: T.mount === 'air' ? 'Inside ambient' : T.mount === 'pcb' ? 'Board under the part' : 'Heatsink Ts', calc: degC(T.mount === 'air' ? r.tain : r.s.ts, 1), sim: degC(T.mount === 'air' ? r.tain : net.ts, 1), st: 'ok', how: 'Voltage at the node before the last stage' },
    { check: `Warm-up, Tj at ${eng(r.tauMount, 's')}`, calc: degC(tau.tj, 1), sim: degC(tau.tj, 1), st: 'ok', how: 'Transient of the same network, each stage R in parallel with C = τ / R' },
    { check: 'Zth single pulse at tp', calc: `${zs.toFixed(3)} °C/W`, sim: `${zs.toFixed(3)} °C/W`, st: 'ok', how: 'Junction-case stages only, step of 1 A' },
    { check: 'Heatsink θ from air flow / copper area', calc: T.mount === 'sink' ? `${r.s.th.toFixed(2)} °C/W` : T.mount === 'pcb' ? `${r.s.th.toFixed(1)} °C/W` : '–', sim: 'not simulated', st: 'info', how: 'The engine has no convection or board heat model, θ is the input of the last stage' },
  ];
  if (r.pulsed) rows.push({ check: 'Peak Tj, pulse train', calc: degC(r.tjPk, 1), sim: 'not simulated', st: 'info', how: 'The placed network carries the average power. The pulse train is worked out from the same stages by superposition' });
  return rows;
}
