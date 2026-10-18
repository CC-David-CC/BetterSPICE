import { withLay } from './_lay.mjs';

// State machines built with the `fsm` block (states / transitions as in docs/DEVICES.md) and a gate-level traffic light.
// fsm pins (rotation 'r'): in0.. at (-3, ..), out0.. at (3, ..), gnd at the bottom.
const COL = ['red', 'yellow', 'green', 'blue', 'orange', 'white', 'red', 'green'];
const sim = (stop, speed, dt = 1e-5) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const E = 2e-6;
/** every transition waits `d` before it may fire: a machine would otherwise chain several transitions in one instant (a held input satisfies each of them) */
const dwell = (list, d) => list.filter(t => !(t.from === t.to && !t.when)).map(t => ({ after: d, ...t })); // edge time of the stimulus sources
/** pwl for logic pulses [[t0, t1], ...] between 0 and 5 V, ending at tEnd */
const pulses = (list, tEnd) => {
  const pts = [[0, 0]];
  for (const [a, b] of list) pts.push([a, 0], [a + E, 5], [b, 5], [b + E, 0]);
  pts.push([tEnd, 0]);
  return pts;
};
/** pwl from a bit string, one bit per `T` seconds starting at t0 */
const bits = (str, T, t0 = 0) => {
  const pts = [[0, str[0] === '1' ? 5 : 0]];
  for (let i = 1; i < str.length; i++) if (str[i] !== str[i - 1]) pts.push([t0 + i * T - E, str[i - 1] === '1' ? 5 : 0], [t0 + i * T, str[i] === '1' ? 5 : 0]);
  pts.push([t0 + str.length * T, str[str.length - 1] === '1' ? 5 : 0]);
  return pts;
};
/** fsm block with its LED indicators: outs = [[net, color], ...] */
function fsm(L, id, at, p, ins, outs, ledX = at[0] + 14, ledPitch = 4) {
  L.sym(id, 'fsm', at, 'r', { vhi: 5, ...p, inputs: ins.length, outputs: outs.length }, undefined, [...ins, ...outs.map(o => o[0]), 'GND']);
  const y0 = at[1] - 2 * (outs.length - 1) / 2 * 1;
  outs.forEach((o, i) => L.ledh('D' + (i + 1), ledX, at[1] - (outs.length - 1) * ledPitch / 2 + i * ledPitch, o[0], o[1]));
}

export default function (def0) {
  const def = withLay(def0);
  const cat = 'State machines';

  def({ slug: 'traffic-light-counter-gates', category: cat, name: 'Traffic light from a counter and gates',
    description: 'A two-bit counter steps through four states and three gates decode the lamps: green for states 0 and 1, yellow for state 2, red for state 3 (G = Q1′, Y = Q1·Q0′, R = Q1·Q0). The simplest sequencer: a counter plus decoding logic, with no state-machine block at all.',
    sim: sim(16e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 1000);
    L.sym('UC', 'counter4', [20, 20], 'r', {}, undefined, ['CLK', 'Q0', 'Q1', undefined, undefined]);
    L.gate('NG', 'inv', [36, 14], ['Q1', 'G']);
    L.gate('NQ', 'inv', [36, 22], ['Q0', 'NQ0']);
    L.gate('AY', 'and2', [48, 22], ['Q1', 'NQ0', 'Y']);
    L.gate('AR', 'and2', [48, 30], ['Q1', 'Q0', 'R']);
    L.ledh('DG', 54, 14, 'G', 'green'); L.ledh('DY', 54, 22, 'Y', 'yellow'); L.ledh('DR', 54, 30, 'R', 'red');
    probes(L, 'CLK', 'Q0', 'Q1', 'G', 'Y', 'R');
  });

  def({ slug: 'pedestrian-crossing-controller', category: cat, name: 'Pedestrian crossing controller',
    description: 'Cars have green until a pedestrian presses REQ. The light then goes yellow, red with WALK for the pedestrians, and back to green; the machine only reacts to a request after the cars have had a minimum green time. State-machine block with five outputs: car red, yellow, green and pedestrian WALK / DONT WALK.',
    sim: sim(30e-3, 3e-3, 2e-5) }, L => {
    L.vpl('VR', 3, 4, 'REQ', pulses([[5e-3, 5.5e-3], [18e-3, 18.5e-3]], 30e-3));
    fsm(L, 'U1', [24, 16], { initial: 'green', clk: 0,
      states: [{ name: 'green', out: '00101' }, { name: 'yellow', out: '01001' }, { name: 'walk', out: '10010' }, { name: 'clear', out: '10001' }],
      transitions: [{ from: 'green', to: 'yellow', after: 4e-3, when: 'in0' }, { from: 'yellow', to: 'walk', after: 2e-3 }, { from: 'walk', to: 'clear', after: 5e-3 }, { from: 'clear', to: 'green', after: 2e-3 }] },
      ['REQ'], [['RED', 'red'], ['YEL', 'yellow'], ['GRN', 'green'], ['WALK', 'blue'], ['DONT', 'orange']]);
    probes(L, 'REQ', 'RED', 'YEL', 'GRN', 'WALK', 'DONT');
  });

  def({ slug: 'sequence-detector-1011', category: cat, name: 'Sequence detector for 1011',
    description: 'A synchronous state machine watches a serial bit stream and raises DET for one clock after each 1011, including overlapping occurrences (1011011 contains two). Five states remember how much of the pattern has been seen: the textbook Moore-machine example.',
    sim: sim(15e-3, 1e-3, 2e-5) }, L => {
    L.vpl('VD', 3, 4, 'DATA', bits('01011011001011', 1e-3, 0.5e-3).concat([[15e-3, 0]]).filter((p, i, a) => i === 0 || p[0] > a[i - 1][0]));
    const st = (n, o) => ({ name: n, out: [o] });
    fsm(L, 'U1', [24, 16], { initial: 'A', clk: 1000,
      states: [st('A', 0), st('B', 0), st('C', 0), st('D', 0), st('E', 1)],
      transitions: dwell([
        { from: 'A', to: 'B', when: 'in0' }, { from: 'A', to: 'A' },
        { from: 'B', to: 'B', when: 'in0' }, { from: 'B', to: 'C' },
        { from: 'C', to: 'D', when: 'in0' }, { from: 'C', to: 'A' },
        { from: 'D', to: 'E', when: 'in0' }, { from: 'D', to: 'C' },
        { from: 'E', to: 'B', when: 'in0' }, { from: 'E', to: 'C' }], 0.5e-3) },
      ['DATA'], [['DET', 'green']]);
    probes(L, 'DATA', 'DET');
  });

  def({ slug: 'vending-machine-controller', category: cat, name: 'Vending machine controller',
    description: 'A snack costs 15 cents. The machine accepts nickels (5) and dimes (10), keeps the credit in its state, dispenses when 15 cents are reached and also returns a nickel in change when a dime takes the credit to 20. Outputs: DISPENSE, CHANGE and a CREDIT lamp.',
    sim: sim(30e-3, 3e-3, 2e-5) }, L => {
    L.vpl('VN', 3, 4, 'NICKEL', pulses([[2e-3, 2.05e-3], [5e-3, 5.05e-3], [8e-3, 8.05e-3], [22e-3, 22.05e-3]], 30e-3));
    L.vpl('VD', 9, 4, 'DIME', pulses([[12e-3, 12.05e-3], [16e-3, 16.05e-3]], 30e-3));
    fsm(L, 'U1', [26, 16], { initial: 's0', clk: 0,
      states: [{ name: 's0', out: '000' }, { name: 's5', out: '001' }, { name: 's10', out: '001' }, { name: 'dis', out: '100' }, { name: 'disc', out: '110' }],
      transitions: [
        { from: 's0', to: 's5', when: 'in0' }, { from: 's0', to: 's10', when: 'in1' },
        { from: 's5', to: 's10', when: 'in0' }, { from: 's5', to: 'dis', when: 'in1' },
        { from: 's10', to: 'dis', when: 'in0' }, { from: 's10', to: 'disc', when: 'in1' },
        { from: 'dis', to: 's0', after: 2e-3 }, { from: 'disc', to: 's0', after: 2e-3 }].map(t => ({ after: 1e-4, ...t })) },
      ['NICKEL', 'DIME'], [['DISPENSE', 'green'], ['CHANGE', 'yellow'], ['CREDIT', 'orange']]);
    probes(L, 'NICKEL', 'DIME', 'DISPENSE', 'CHANGE', 'CREDIT');
  });

  def({ slug: 'turnstile-controller', category: cat, name: 'Turnstile controller',
    description: 'A coin unlocks the turnstile and a push locks it again. Pushing a locked turnstile or dropping more coins into an unlocked one changes nothing. Two states and two inputs: the classic first finite-state-machine example. The stimulus tries PUSH, COIN, COIN, PUSH, PUSH in turn.',
    sim: sim(30e-3, 3e-3, 2e-5) }, L => {
    L.vpl('VC', 3, 4, 'COIN', pulses([[8e-3, 8.05e-3], [14e-3, 14.05e-3]], 30e-3));
    L.vpl('VP', 9, 4, 'PUSH', pulses([[3e-3, 3.05e-3], [20e-3, 20.05e-3], [26e-3, 26.05e-3]], 30e-3));
    fsm(L, 'U1', [26, 16], { initial: 'locked', clk: 0,
      states: [{ name: 'locked', out: '10' }, { name: 'unlocked', out: '01' }],
      transitions: [{ from: 'locked', to: 'unlocked', when: 'in0' }, { from: 'unlocked', to: 'locked', when: 'in1' }] },
      ['COIN', 'PUSH'], [['LOCKED', 'red'], ['UNLOCKED', 'green']]);
    probes(L, 'COIN', 'PUSH', 'LOCKED', 'UNLOCKED');
  });

  def({ slug: 'combination-lock-fsm', category: cat, name: 'Combination lock (2-1-3)',
    description: 'Three keys K1, K2, K3 must be pressed in the order 2, 1, 3 to open the lock; any wrong key sends the machine back to the start. When the code is right, UNLOCK stays on for 4 ms (the solenoid) and the lock re-arms. The stimulus tries a wrong code first (2, 3) and then the right one.',
    sim: sim(40e-3, 4e-3, 2e-5) }, L => {
    L.vpl('V1', 3, 4, 'K1', pulses([[18e-3, 18.05e-3]], 40e-3));
    L.vpl('V2', 9, 4, 'K2', pulses([[3e-3, 3.05e-3], [14e-3, 14.05e-3]], 40e-3));
    L.vpl('V3', 15, 4, 'K3', pulses([[8e-3, 8.05e-3], [22e-3, 22.05e-3]], 40e-3));
    fsm(L, 'U1', [32, 18], { initial: 'start', clk: 0,
      states: [{ name: 'start', out: '00' }, { name: 's1', out: '10' }, { name: 's2', out: '10' }, { name: 'open', out: '01' }],
      transitions: [
        { from: 'start', to: 's1', when: 'in1' },
        { from: 's1', to: 's2', when: 'in0' }, { from: 's1', to: 'start', when: 'in1 || in2' },
        { from: 's2', to: 'open', when: 'in2' }, { from: 's2', to: 'start', when: 'in0 || in1' },
        { from: 'open', to: 'start', after: 4e-3 }].map(t => ({ after: 1e-4, ...t })) },
      ['K1', 'K2', 'K3'], [['PROGRESS', 'yellow'], ['UNLOCK', 'green']]);
    probes(L, 'K1', 'K2', 'K3', 'PROGRESS', 'UNLOCK');
  });

  def({ slug: 'led-dice-fsm', category: cat, name: 'Electronic dice',
    description: 'Hold the ROLL button and a six-state machine cycles through the faces 1 to 6 at 5 kHz, far too fast to follow; release it and the dice stops on a random-looking face. Seven LEDs in the pattern of a die show the pips (corners, sides, centre). Two rolls are played in the run.',
    sim: sim(30e-3, 3e-3, 2e-5) }, L => {
    L.vpl('VR', 3, 4, 'ROLL', pulses([[2e-3, 6.37e-3], [14e-3, 22.13e-3]], 30e-3));
    // outputs: TL TR ML C MR BL BR
    const face = { 1: '0001000', 2: '1000001', 3: '1001001', 4: '1100011', 5: '1101011', 6: '1110111' };
    const states = [1, 2, 3, 4, 5, 6].map(n => ({ name: 'f' + n, out: face[n] }));
    const transitions = [1, 2, 3, 4, 5, 6].map(n => ({ from: 'f' + n, to: 'f' + (n % 6 + 1), when: 'in0', after: 0.5 / 5000 }));
    fsm(L, 'U1', [26, 22], { initial: 'f1', clk: 5000, states, transitions },
      ['ROLL'], [['TL', 'red'], ['TR', 'red'], ['ML', 'red'], ['C', 'red'], ['MR', 'red'], ['BL', 'red'], ['BR', 'red']], 40, 4);
    probes(L, 'ROLL', 'TL', 'TR', 'ML', 'C', 'MR', 'BL', 'BR');
  });

  def({ slug: 'knight-rider-scanner', category: cat, name: 'Knight Rider scanner',
    description: 'A ten-state machine moves one lit LED along a row of six and back again, bouncing at the ends like the scanner on KITT: 1, 2, 3, 4, 5, 6, 5, 4, 3, 2 and round again. One state per clock; the logic analyzer shows the six outputs as a back-and-forth staircase.',
    sim: sim(24e-3, 2e-3, 2e-5) }, L => {
    const seq = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
    const states = seq.map((p, i) => ({ name: 's' + i, out: Array.from({ length: 6 }, (_, k) => +(k === p)) }));
    const transitions = seq.map((_, i) => ({ from: 's' + i, to: 's' + ((i + 1) % seq.length), after: 0.5e-3 }));
    fsm(L, 'U1', [22, 20], { initial: 's0', clk: 1000, states, transitions, inputs: 1 }, ['GND'], [0, 1, 2, 3, 4, 5].map(k => ['L' + k, 'red']));
    probes(L, 'L0', 'L1', 'L2', 'L3', 'L4', 'L5');
  });

  def({ slug: 'two-way-traffic-light', category: cat, name: 'Two-way intersection traffic lights',
    description: 'Six timed states run a crossing: north-south green, yellow, all red, then east-west green, yellow, all red. The all-red gaps clear the junction so the two directions are never green together. Outputs are the six lamps NS red / yellow / green and EW red / yellow / green.',
    sim: sim(24e-3, 2e-3, 2e-5) }, L => {
    const S = (n, o) => ({ name: n, out: o });
    fsm(L, 'U1', [24, 20], { initial: 'nsg', clk: 0, inputs: 1,
      states: [S('nsg', '001100'), S('nsy', '010100'), S('ar1', '100100'), S('ewg', '100001'), S('ewy', '100010'), S('ar2', '100100')],
      transitions: [{ from: 'nsg', to: 'nsy', after: 5e-3 }, { from: 'nsy', to: 'ar1', after: 1.5e-3 }, { from: 'ar1', to: 'ewg', after: 1e-3 }, { from: 'ewg', to: 'ewy', after: 5e-3 }, { from: 'ewy', to: 'ar2', after: 1.5e-3 }, { from: 'ar2', to: 'nsg', after: 1e-3 }] },
      ['GND'], [['NSR', 'red'], ['NSY', 'yellow'], ['NSG', 'green'], ['EWR', 'red'], ['EWY', 'yellow'], ['EWG', 'green']]);
    probes(L, 'NSR', 'NSY', 'NSG', 'EWR', 'EWY', 'EWG');
  });

  def({ slug: 'elevator-door-controller', category: cat, name: 'Elevator door controller',
    description: 'The OPEN button starts the door motor opening; the door stays open for 4 ms and then closes. If the light-curtain SENSOR is interrupted while the door is closing, the controller reverses and opens it again. Outputs drive the open and close motor windings.',
    sim: sim(40e-3, 4e-3, 2e-5) }, L => {
    L.vpl('VB', 3, 4, 'OPEN', pulses([[2e-3, 2.5e-3]], 40e-3));
    L.vpl('VS', 9, 4, 'SENSOR', pulses([[11.5e-3, 12.5e-3]], 40e-3));
    fsm(L, 'U1', [26, 16], { initial: 'closed', clk: 0,
      states: [{ name: 'closed', out: '00' }, { name: 'opening', out: '10' }, { name: 'open', out: '00' }, { name: 'closing', out: '01' }],
      transitions: [{ from: 'closed', to: 'opening', when: 'in0' }, { from: 'opening', to: 'open', after: 3e-3 }, { from: 'open', to: 'closing', after: 4e-3 },
        { from: 'closing', to: 'opening', when: 'in1' }, { from: 'closing', to: 'closed', after: 3e-3 }] },
      ['OPEN', 'SENSOR'], [['MOTOR_OPEN', 'green'], ['MOTOR_CLOSE', 'red']]);
    probes(L, 'OPEN', 'SENSOR', 'MOTOR_OPEN', 'MOTOR_CLOSE');
  });

  def({ slug: 'washing-machine-cycle', category: cat, name: 'Washing machine cycle controller',
    description: 'A START pulse runs the timed programme fill, wash, drain, spin and done. Each state switches a different output: the inlet valve, the drum motor, the drain pump and the DONE lamp. The step times are scaled to milliseconds so the whole cycle fits in the simulation.',
    sim: sim(40e-3, 4e-3, 2e-5) }, L => {
    L.vpl('VS', 3, 4, 'START', pulses([[2e-3, 2.5e-3]], 40e-3));
    fsm(L, 'U1', [24, 18], { initial: 'idle', clk: 0,
      states: [{ name: 'idle', out: '0000' }, { name: 'fill', out: '1000' }, { name: 'wash', out: '0100' }, { name: 'drain', out: '0010' }, { name: 'spin', out: '0110' }, { name: 'done', out: '0001' }],
      transitions: [{ from: 'idle', to: 'fill', when: 'in0' }, { from: 'fill', to: 'wash', after: 4e-3 }, { from: 'wash', to: 'drain', after: 8e-3 }, { from: 'drain', to: 'spin', after: 4e-3 }, { from: 'spin', to: 'done', after: 6e-3 }, { from: 'done', to: 'idle', after: 5e-3 }] },
      ['START'], [['VALVE', 'blue'], ['MOTOR', 'green'], ['PUMP', 'yellow'], ['DONE', 'white']]);
    probes(L, 'START', 'VALVE', 'MOTOR', 'PUMP', 'DONE');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const hi = (R, n, t) => R.b(n, t);
const seg = (R, n) => { const up = R.edges(n, 'rise'), dn = R.edges(n, 'fall'); return { up, dn }; };
export const checks = {
  'traffic-light-counter-gates': R => R.each(1e-3, 16, (t) => { const o = [R.b('G', t), R.b('Y', t), R.b('R', t)]; const q = R.word(['Q0', 'Q1'], t); const w = [[1, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]][q]; return o.join() === w.join() ? undefined : `state ${q}: lamps ${o}`; }),
  'pedestrian-crossing-controller': R => [
    ...(R.b('GRN', 4e-3) && !R.b('WALK', 4e-3) ? [] : ['not green before the request']),
    ...(R.b('YEL', 6e-3) ? [] : ['no yellow after the request']),
    ...(R.b('WALK', 9e-3) && R.b('RED', 9e-3) ? [] : ['no WALK with red']),
    ...(R.b('GRN', 16e-3) ? [] : ['not back to green']),
    ...(R.b('WALK', 22e-3) || R.b('YEL', 20e-3) ? [] : ['second request ignored']),
  ],
  'sequence-detector-1011': R => { const n = R.edges('DET', 'rise').length; return n === 3 ? [] : [`${n} detections, expected 3`]; },
  'vending-machine-controller': R => {
    const d = R.edges('DISPENSE', 'rise'), c = R.edges('CHANGE', 'rise'); const bad = [];
    if (d.length !== 2) bad.push(`${d.length} dispenses, expected 2`);
    if (c.length !== 1) bad.push(`${c.length} change returns, expected 1`);
    return bad;
  },
  'turnstile-controller': R => [...R.near('LOCKED', 5e-3, 5, 1, 'locked after a push'), ...R.near('UNLOCKED', 11e-3, 5, 1, 'unlocked after a coin'), ...R.near('UNLOCKED', 17e-3, 5, 1, 'extra coin keeps it unlocked'), ...R.near('LOCKED', 24e-3, 5, 1, 'push locks it')],
  'combination-lock-fsm': R => { const u = R.edges('UNLOCK', 'rise'); return u.length === 1 && u[0] > 21e-3 ? [] : [`UNLOCK rose ${u.length} times (first at ${u[0]})`]; },
  'led-dice-fsm': R => {
    const bad = []; const faces = new Set(['0001000', '1000001', '1001001', '1100011', '1101011', '1110111']);
    for (const t of [12e-3, 28e-3]) { const f = ['TL', 'TR', 'ML', 'C', 'MR', 'BL', 'BR'].map(n => R.b(n, t)).join(''); if (!faces.has(f)) bad.push(`not a die face at ${t}: ${f}`); }
    const a = ['TL', 'C', 'BR'].map(n => R.b(n, 10e-3)), b = ['TL', 'C', 'BR'].map(n => R.b(n, 12e-3)); if (a.join() !== b.join()) bad.push('face changes while the button is released');
    return bad;
  },
  'knight-rider-scanner': R => R.each(1e-3, 20, (t, k) => { const on = ['L0', 'L1', 'L2', 'L3', 'L4', 'L5'].map(n => R.b(n, t)); return on.reduce((a, b) => a + b, 0) === 1 ? undefined : `${on.join('')}`; }, { phase: 0.5 }),
  'two-way-traffic-light': R => R.each(0.25e-3, 90, (t) => (R.b('NSG', t) && R.b('EWG', t)) || (!R.b('NSR', t) && !R.b('NSY', t) && !R.b('NSG', t)) ? `conflict at t=${t}` : undefined, { phase: 0.5 }).concat(R.edges('EWG', 'rise').length >= 1 ? [] : ['EW never green']),
  'elevator-door-controller': R => [...R.near('MOTOR_OPEN', 3e-3, 5, 1), ...R.near('MOTOR_CLOSE', 9.5e-3, 5, 1, 'closing'), ...R.near('MOTOR_OPEN', 13e-3, 5, 1, 'reopening after the sensor')],
  'washing-machine-cycle': R => [...R.near('VALVE', 4e-3, 5, 1), ...R.near('MOTOR', 10e-3, 5, 1), ...R.near('PUMP', 16e-3, 5, 1), ...R.near('MOTOR', 22e-3, 5, 1, 'spin'), ...R.near('DONE', 26e-3, 5, 1)],
};
