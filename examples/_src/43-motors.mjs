import { withLay } from './_lay.mjs';

// Motor drives. The motor models are electrical + mechanical (dcmotor, stepper): winding currents and back-EMF are exact,
// speed and position live inside the model, so the circuits are judged by their currents and drive voltages.
const sim = (stop, speed, dt = 2e-5, vRange = 12) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const pwl = (steps, v = 12) => { const pts = [[0, steps[0][1] ? v : 0]]; for (let i = 1; i < steps.length; i++) pts.push([steps[i][0], steps[i - 1][1] ? v : 0], [steps[i][0] + 1e-6, steps[i][1] ? v : 0]); return pts; };

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Motors';

  def({ slug: 'discrete-mosfet-h-bridge-motor', category: cat, name: 'Discrete MOSFET H-bridge for a DC motor',
    description: 'Two CMOS half-bridges (a PMOS above an NMOS, gates tied) drive the motor between OUTA and OUTB. A = 0, B = 1 puts the supply across the motor one way, A = 1, B = 0 the other way, and A = B shorts both motor terminals to the same rail for braking. The sequence is brake, forward, brake, reverse. The motor current changes sign with the direction.',
    sim: sim(150e-3, 1.5e-2) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.vpl('VA', 9, 4, 'A', pwl([[0, 1], [10e-3, 0], [70e-3, 1], [150e-3, 1]]));
    L.vpl('VB', 15, 4, 'B', pwl([[0, 1], [10e-3, 1], [90e-3, 0], [150e-3, 0]]));
    const P = { vto: -2, kp: 5, lambda: 0.01, bodyDiode: 1 }, N = { vto: 2, kp: 5, lambda: 0.01, bodyDiode: 1 };
    L.sym('P1', 'pmos', [32, 14], 'mx', P, 'power', ['OA', 'A', 'V12']);
    L.sym('N1', 'nmos', [32, 28], 'r', N, 'power', ['OA', 'A', 'GND']);
    L.sym('P2', 'pmos', [56, 14], 'mx', P, 'power', ['OB', 'B', 'V12']);
    L.sym('N2', 'nmos', [56, 28], 'r', N, 'power', ['OB', 'B', 'GND']);
    L.two('M1', 'dcmotor', [44, 18], 'd', 8, { v_rated: 12, rpm_noload: 3000, i_stall: 1, tau_mech: 0.02 }, 'brushed', ['OA', 'OB']);
    probes(L, 'A', 'B', 'OA', 'OB');
    L.probeI('I motor', 'M1');
  });

  const hbCode = `fn init(s) { }
fn step(s, t, ain) {
  let d = sin(2.0 * pi() * t / 0.1);
  if d >= 0.0 { pwm(0, 20000.0, d); dout(1, false); }
  else { pwm(1, 20000.0, -d); dout(0, false); }
}`;
  def({ slug: 'h-bridge-speed-direction-ramp', category: cat, name: 'H-bridge driver with PWM speed and direction',
    description: 'A controller sweeps the motor speed sinusoidally through zero: while the demand is positive it puts PWM on IN1 and holds IN2 low, while negative it swaps them, so the H-bridge IC drives the motor forward with a growing duty cycle, slows it down, and reverses. The motor voltage is the difference OUT1 − OUT2 and its average follows the demand.',
    sim: sim(100e-3, 1e-2, 2e-6) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.sym('U1', 'ctrl', [22, 22], 'r', { inputs: 1, outputs: 2, fs: 5000, vhi: 5, vref: 5, code: hbCode }, undefined, ['GND', 'IN1', 'IN2', 'GND']);
    L.sym('U2', 'hbridge', [44, 22], 'r', {}, 'in1_in2', ['V12', 'GND', 'IN1', 'IN2', 'OUT1', 'OUT2']);
    L.two('M1', 'dcmotor', [56, 14], 'd', 8, { v_rated: 12, rpm_noload: 3000, i_stall: 1, tau_mech: 0.02 }, 'brushed', ['OUT1', 'OUT2']);
    probes(L, 'IN1', 'IN2', 'OUT1', 'OUT2');
    L.probeI('I motor', 'M1');
  });

  const stepCode = (table, rate) => `fn init(s) { s.n = 0; s.t = [${table.map(r => `[${r.join(', ')}]`).join(', ')}]; }
fn step(s, t, ain) {
  let k = (t / ${rate}).to_int() % s.t.len();
  let row = s.t[k];
  for i in 0..4 { dout(i, row[i] == 1); }
}`;
  const full = [[1, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 1], [1, 0, 0, 1]];
  def({ slug: 'stepper-full-step-drive', category: cat, name: 'Bipolar stepper in full-step mode',
    description: 'A bipolar stepper has two coils, each driven by one H-bridge channel. The controller reverses coil A, then coil B, then A again, in the sequence (A+ B+), (A− B+), (A− B−), (A+ B−): the two winding currents are square waves 90° apart, and every state moves the rotor one full step (1.8°). 100 steps per second here.',
    sim: sim(80e-3, 8e-3, 2e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.supply(9, 4);
    L.sym('U1', 'ctrl', [22, 24], 'r', { inputs: 1, outputs: 4, fs: 10000, vhi: 5, vref: 5, code: stepCode(full, 0.01) }, undefined, ['GND', 'AIN1', 'AIN2', 'BIN1', 'BIN2', 'GND']);
    L.sym('U2', 'hbridge2', [46, 24], 'r', {}, 'in_in', ['AIN1', 'AIN2', 'BIN1', 'BIN2', 'AO1', 'AO2', 'BO1', 'BO2', 'V12', 'GND', 'VCC']);
    L.sym('M1', 'stepper', [66, 24], 'r', { i_rated: 1, r_phase: 12, l_phase: 5e-3 }, 'bipolar', ['AO1', 'AO2', 'BO1', 'BO2']);
    probes(L, 'AIN1', 'AIN2', 'BIN1', 'BIN2');
    L.probeI('I coil A', 'M1', 'a+'); L.probeI('I coil B', 'M1', 'b+');
  });

  const half = [[1, 0, 1, 0], [0, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 0], [0, 1, 0, 1], [0, 0, 0, 1], [1, 0, 0, 1], [1, 0, 0, 0]];
  def({ slug: 'stepper-half-step-drive', category: cat, name: 'Bipolar stepper in half-step mode',
    description: 'Half-stepping inserts a state in which only one coil is energised (the other H-bridge is switched off, coasting). That makes eight states per electrical cycle and 0.9° per step with smoother motion and less resonance. The winding currents are three-level waves (+, 0, −) shifted by two states.',
    sim: sim(160e-3, 1.6e-2, 2e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.supply(9, 4);
    L.sym('U1', 'ctrl', [22, 24], 'r', { inputs: 1, outputs: 4, fs: 10000, vhi: 5, vref: 5, code: stepCode(half, 0.01) }, undefined, ['GND', 'AIN1', 'AIN2', 'BIN1', 'BIN2', 'GND']);
    L.sym('U2', 'hbridge2', [46, 24], 'r', {}, 'in_in', ['AIN1', 'AIN2', 'BIN1', 'BIN2', 'AO1', 'AO2', 'BO1', 'BO2', 'V12', 'GND', 'VCC']);
    L.sym('M1', 'stepper', [66, 24], 'r', { i_rated: 1, r_phase: 12, l_phase: 5e-3 }, 'bipolar', ['AO1', 'AO2', 'BO1', 'BO2']);
    probes(L, 'AIN1', 'AIN2', 'BIN1', 'BIN2');
    L.probeI('I coil A', 'M1', 'a+'); L.probeI('I coil B', 'M1', 'b+');
  });

  const stepPulse = `fn init(s) { }
fn step(s, t, ain) {
  let k = (t / 0.005).to_int();
  let ph = t - k.to_float() * 0.005;
  dout(0, ph < 0.0002);
  dout(1, k < 12);
}`;
  def({ slug: 'stepper-driver-step-dir-a4988', category: cat, name: 'Stepper driver module (A4988 style) with STEP and DIR',
    description: 'A step/direction driver turns each rising edge on STEP into one step of the motor and regulates the winding current itself with a chopper, so the controller only needs two pins. DIR is high for the first 12 steps (60 ms) and then reverses. The coil currents (chopped at 0.707 A: in full-step mode each winding holds 70.7 % of the 1 A limit, as in the A4988 datasheet) show the rotation direction as the phase order of the two windings.',
    sim: sim(120e-3, 1.2e-2, 1e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.supply(9, 4);
    L.sym('U1', 'ctrl', [22, 24], 'r', { inputs: 1, outputs: 2, fs: 20000, vhi: 5, vref: 5, code: stepPulse }, undefined, ['GND', 'STEP', 'DIR', 'GND']);
    L.sym('U2', 'stepdrv', [46, 28], 'r', { ilim: 1 }, 'a4988', ['GND', 'GND', 'GND', 'GND', 'VCC', 'VCC', 'STEP', 'DIR', 'V12', 'GND', 'C1A', 'C1B', 'C2A', 'C2B', 'VCC', undefined]);
    L.sym('M1', 'stepper', [66, 26], 'r', { i_rated: 1, r_phase: 2.8, l_phase: 3e-3 }, 'bipolar', ['C1A', 'C1B', 'C2A', 'C2B']);
    probes(L, 'STEP', 'DIR');
    L.probeI('I coil 1', 'M1', 'a+'); L.probeI('I coil 2', 'M1', 'b+');
  });

  def({ slug: 'motor-soft-start-rc-gate', category: cat, name: 'Motor soft start with an RC on the MOSFET gate',
    description: 'Switching a motor on hard draws the full stall current while the rotor is still. A resistor and capacitor on the gate make the MOSFET turn on slowly: the gate follows 12 V × (1 − e^(−t / 22 ms)) and Q1 conducts only between 3 V and 3.7 V of gate (hand: ½ · kp · (Vgs − 3)² = 1 A at 3.7 V), so nothing happens for 6.3 ms (22 ms × ln(12 / 9)) and the current then ramps from 0 to 0.94 A in about 1.5 ms (0.5 ms without CG), softening the starting current instead of switching it on hard. The diode absorbs the turn-off spike.',
    sim: sim(150e-3, 1.5e-2) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.vpl('VE', 9, 4, 'EN', [[0, 0], [10e-3, 0], [10.001e-3, 12], [100e-3, 12], [100.001e-3, 0], [150e-3, 0]]);
    L.two('RG', 'res', [20, 16], 'r', 8, { r: 10000 }, undefined, ['EN', 'GATE']);
    L.two('CG', 'cap', [26, 20], 'd', 4, { c: 2.2e-6 }, undefined, ['GATE', 'GND']);
    L.two('M1', 'dcmotor', [42, 8], 'd', 8, { v_rated: 12, rpm_noload: 3000, i_stall: 1, tau_mech: 0.05 }, 'brushed', ['V12', 'DRAIN']);
    L.two('D1', 'diode', [50, 8], 'd', 8, {}, 'rectifier', ['DRAIN', 'V12']);
    L.sym('Q1', 'nmos', [42, 26], 'r', { vto: 3, kp: 5, lambda: 0.01 }, 'power', ['DRAIN', 'GATE', 'GND']);
    probes(L, 'EN', 'GATE', 'DRAIN');
    L.probeI('I motor', 'M1');
  });

  def({ slug: 'vibration-motor-pulse-driver', category: cat, name: 'Vibration motor driven in pulses',
    description: 'A coin vibration motor (an off-centre weight on a small DC motor) is switched by a logic-level NMOS with a flyback diode. The controller pulses it 60 ms on, 140 ms off for a haptic buzz pattern. Each turn-on shows the inrush peak of the motor current before it falls to the running value as the rotor speeds up.',
    sim: sim(0.4, 4e-2, 5e-5) }, L => {
    L.vdc('V3', 3, 4, 3.3, 'V3');
    L.two('VE', 'vpulse', [9, 4], 'd', 4, { v1: 0, v2: 3.3, delay: 20e-3, width: 60e-3, period: 200e-3, rise: 1e-6, fall: 1e-6 }, undefined, ['EN', 'GND']);
    L.two('M1', 'dcmotor', [30, 8], 'd', 8, { v_rated: 3, rpm_noload: 9000, i_stall: 0.25, tau_mech: 0.03 }, 'vibration', ['V3', 'DRAIN']);
    L.two('D1', 'diode', [38, 8], 'd', 8, {}, 'schottky', ['DRAIN', 'V3']);
    L.sym('Q1', 'nmos', [30, 26], 'r', { vto: 1, kp: 2, lambda: 0.01 }, undefined, ['DRAIN', 'EN', 'GND']);
    probes(L, 'EN', 'DRAIN');
    L.probeI('I motor', 'M1');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const sgn = (v, th) => (Math.abs(v) < th ? 0 : Math.sign(v));
export const checks = {
  'discrete-mosfet-h-bridge-motor': R => [
    ...(R.v('OA', 60e-3) - R.v('OB', 60e-3) > 10.5 && R.v('I(M1)', 60e-3) > 0.05 ? [] : ['forward drive wrong']),
    ...(Math.abs(R.v('OA', 80e-3) - R.v('OB', 80e-3)) < 0.5 ? [] : ['no brake']),
    ...(R.v('OA', 140e-3) - R.v('OB', 140e-3) < -10.5 && R.v('I(M1)', 140e-3) < -0.05 ? [] : ['reverse drive wrong']),
  ],
  'h-bridge-speed-direction-ramp': R => { const dv = (a, b) => R.duty('OUT1', a, b, 6) - R.duty('OUT2', a, b, 6); const p = dv(20e-3, 30e-3), n = dv(70e-3, 80e-3); return p > 0.5 && n < -0.5 ? [] : [`average drive ${p.toFixed(2)} (forward), ${n.toFixed(2)} (reverse)`]; },
  'stepper-full-step-drive': R => {
    const sa = [], sb = []; for (let k = 0; k < 8; k++) { const t = 0.01 * (k + 0.9); sa.push(sgn(R.v('I(M1.a+)', t), 0.3)); sb.push(sgn(R.v('I(M1.b+)', t), 0.3)); }
    const p = sa[0], q = sb[0]; const wa = [p, -p, -p, p, p, -p, -p, p], wb = [q, q, -q, -q, q, q, -q, -q];
    return p !== 0 && q !== 0 && sa.join() === wa.join() && sb.join() === wb.join() ? [] : [`coil A signs ${sa}, coil B signs ${sb}`];
  },
  'stepper-half-step-drive': R => {
    const sa = []; for (let k = 0; k < 8; k++) sa.push(sgn(R.v('I(M1.a+)', 0.01 * (k + 0.9)), 0.3));
    const p = sa.find(x => x !== 0); const w = [1, 0, -1, -1, -1, 0, 1, 1].map(x => x * p);
    return sa.join() === w.join() ? [] : [`coil A signs ${sa}, expected ${w}`];
  },
  'stepper-driver-step-dir-a4988': R => { const a = R.win('I(M1.a+)', 20e-3, 50e-3), b = R.win('I(M1.b+)', 20e-3, 50e-3); return Math.max(a.max, -a.min) > 0.4 && Math.max(b.max, -b.min) > 0.4 ? [] : [`coil currents ${a.min}..${a.max} / ${b.min}..${b.max}`]; },
  'motor-soft-start-rc-gate': R => { const w = R.win('I(M1)', 10e-3, 100e-3); const early = R.v('I(M1)', 14e-3); return w.max > 0.3 && early < w.max * 0.6 ? [] : [`peak ${w.max.toFixed(2)} A, current at 14 ms ${early.toFixed(2)} A`]; },
  'vibration-motor-pulse-driver': R => { const w = R.win('I(M1)', 20e-3, 80e-3); return w.max > 0.1 && R.v('I(M1)', 150e-3) < 0.02 ? [] : [`peak ${w.max} A`]; },
};
