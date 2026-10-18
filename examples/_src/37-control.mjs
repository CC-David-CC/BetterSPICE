import { withLay } from './_lay.mjs';

// Control systems. Plants are electrical analogies: a voltage is the controlled quantity (temperature, speed, level),
// an RC pair is a first-order lag (thermal mass, vehicle inertia, tank), the pid block or a ctrl script is the controller.
// pid pins: in (-3,-1) sp (-3,1) out (3,0) gnd (0,5). vcvs: + (0,-2) - (0,2) c+ (-2,-1) c- (-2,1).
const sim = (stop, speed, dt = 2e-5) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const pid = (L, id, at, p, nets) => L.sym(id, 'pid', at, 'r', { kd: 0, fs: 2000, out_min: 0, out_max: 5, ...p }, undefined, [...nets, 'GND']);
/** thermal-style plant: input node u through ru into a node t with C to ground and a loss resistor rl */
function plant(L, p, x, y, u, t, { ru = 1000, rl = 1000, c = 10e-6 } = {}) {
  L.two('RU' + p, 'res', [x, y], 'r', 6, { r: ru }, undefined, [u, t]);
  L.two('C' + p, 'cap', [x + 8, y], 'd', 4, { c }, undefined, [t, 'GND']);
  L.two('RL' + p, 'res', [x + 14, y], 'd', 4, { r: rl }, undefined, [t, 'GND']);
}

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Control systems';

  def({ slug: 'pid-temperature-controller', category: cat, name: 'PID temperature controller with a thermal model',
    description: 'A PID block holds a heated body at the setpoint. The plant is an electrical model of a heater and a thermal mass: heater drive through 1 kΩ into a 10 µF heat capacity that leaks to ambient through 1 kΩ, time constant 5 ms (the time scale is compressed). The setpoint steps from 1 V to 2 V; the integral term removes the error left by the proportional part.',
    sim: sim(100e-3, 1e-2) }, L => {
    L.vpl('VS', 3, 4, 'SP', [[0, 1], [40e-3, 1], [40.001e-3, 2], [100e-3, 2]]);
    pid(L, 'U1', [26, 18], { kp: 4, ki: 400 }, ['T', 'SP', 'U']);
    plant(L, 'P', 38, 18, 'U', 'T');
    L.ledh('D1', 58, 12, 'U', 'red', 1000);
    probes(L, 'SP', 'T', 'U');
  });

  def({ slug: 'bang-bang-thermostat-hysteresis', category: cat, name: 'Bang-bang thermostat with hysteresis',
    description: 'The simplest controller: a comparator with hysteresis switches the heater fully on when the temperature falls below the setpoint minus half the hysteresis and fully off above it. The temperature never settles but cycles inside a band around 1.5 V (a limit cycle), and the heater duty cycle adjusts itself to the heat loss.',
    sim: sim(120e-3, 1.2e-2) }, L => {
    L.vdc('VSP', 3, 4, 1.5, 'SP'); L.supply(9, 4);
    L.sym('U1', 'comparator', [24, 18], 'r', { hyst: 0.2, tpd: 1e-6 }, undefined, ['SP', 'T', 'HEAT', 'VCC', 'GND']);
    plant(L, 'P', 38, 18, 'HEAT', 'T');
    L.ledh('D1', 36, 8, 'HEAT', 'red', 1000);
    probes(L, 'SP', 'T', 'HEAT');
  });

  def({ slug: 'p-vs-pi-control-steady-state-error', category: cat, name: 'Proportional vs PI control: steady-state error',
    description: 'Two identical heated bodies, one with a P-only controller (kp = 4) and one with PI. A proportional controller needs an error to produce any output, so it settles short of the 1.5 V setpoint (TP stops at 1.0 V, a one-third error for this plant). Adding the integral term makes TPI creep up until the error is exactly zero.',
    sim: sim(100e-3, 1e-2) }, L => {
    L.vdc('VS', 3, 4, 1.5, 'SP');
    pid(L, 'U1', [26, 16], { kp: 4, ki: 0 }, ['TP', 'SP', 'UP']);
    plant(L, 'A', 38, 16, 'UP', 'TP');
    pid(L, 'U2', [26, 36], { kp: 4, ki: 400 }, ['TI', 'SP', 'UI']);
    plant(L, 'B', 38, 36, 'UI', 'TI');
    probes(L, 'SP', 'TP', 'TI');
  });

  def({ slug: 'cruise-control-pid-disturbance', category: cat, name: 'Cruise control with a hill disturbance',
    description: 'The vehicle is a first-order lag: throttle drive and the hill force both act on the speed node through 1 kΩ, drag leaks through 2 kΩ. The PI controller holds the 1.2 V speed setpoint; when the hill starts at 100 ms the speed dips and the integrator raises the throttle until the speed is back on target.',
    sim: sim(220e-3, 2e-2, 5e-5) }, L => {
    L.vdc('VS', 3, 4, 1.2, 'SP'); L.vpl('VH', 9, 4, 'HILL', [[0, 0], [100e-3, 0], [100.001e-3, -1], [220e-3, -1]]);
    pid(L, 'U1', [26, 18], { kp: 3, ki: 300, fs: 1000 }, ['V', 'SP', 'U']);
    plant(L, 'P', 38, 18, 'U', 'V', { rl: 2000, c: 10e-6 });
    L.two('RH', 'res', [38, 28], 'r', 6, { r: 1000 }, undefined, ['HILL', 'V']);
    probes(L, 'SP', 'V', 'U', 'HILL');
  });

  def({ slug: 'tank-level-on-off-control', category: cat, name: 'Tank level control with a hysteresis pump controller',
    description: 'The tank level is the voltage on a capacitor: the pump charges it through 10 kΩ, a drain resistor discharges it. A comparator with hysteresis starts the pump below 1.75 V and stops it above 2.25 V, so the level saws up and down inside the dead band instead of the pump chattering on and off at the setpoint.',
    sim: sim(0.6, 6e-2, 1e-4) }, L => {
    L.vdc('VSP', 3, 4, 2.0, 'SP'); L.supply(9, 4);
    L.sym('U1', 'comparator', [24, 18], 'r', { hyst: 0.5, tpd: 1e-6 }, undefined, ['SP', 'LEVEL', 'PUMP', 'VCC', 'GND']);
    L.two('RP', 'res', [38, 18], 'r', 6, { r: 10000 }, undefined, ['PUMP', 'LEVEL']);
    L.two('C1', 'cap', [46, 18], 'd', 4, { c: 10e-6 }, undefined, ['LEVEL', 'GND']);
    L.two('RD', 'res', [52, 18], 'd', 4, { r: 20000 }, undefined, ['LEVEL', 'GND']);
    L.ledh('D1', 36, 8, 'PUMP', 'blue', 1000);
    probes(L, 'SP', 'LEVEL', 'PUMP');
  });

  def({ slug: 'fir-moving-average-filter', category: cat, name: 'FIR moving-average filter block',
    description: 'A 5-tap moving-average filter (each tap 0.2, sampled at 1 kHz) averages the last five samples: it smooths the 300 Hz interference riding on a 20 Hz square wave to about a quarter of its size while the square wave only gets slightly slower edges (five samples). The simplest digital low-pass filter.',
    sim: sim(100e-3, 1e-2, 2e-5) }, L => {
    L.two('V1', 'vsquare', [3, 4], 'd', 4, { vlo: 1, vhi: 3, freq: 20 }, undefined, ['SQ', 'MID']);
    L.two('V2', 'vsin', [9, 4], 'd', 4, { amp: 0.5, freq: 300, offset: 0 }, undefined, ['MID', 'GND']);
    L.two('RB', 'res', [18, 14], 'r', 6, { r: 1 }, undefined, ['SQ', 'IN']);
    L.sym('U1', 'filter', [40, 16], 'r', { kind: 'fir', fs: 1000, coeffs: [0.2, 0.2, 0.2, 0.2, 0.2] }, undefined, ['IN', 'OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'iir-low-pass-filter-block', category: cat, name: 'IIR low-pass filter block (digital first-order)',
    description: 'The digital equivalent of an RC filter: y[n] = 0.1·x[n] + 0.9·y[n−1] at 1 kHz sampling, a time constant of about ten samples (10 ms). The 10 Hz square wave with a 200 Hz interferer comes out smoothed with an exponential response, using only one multiplication per sample.',
    sim: sim(200e-3, 2e-2, 2e-5) }, L => {
    L.two('V1', 'vsquare', [3, 4], 'd', 4, { vlo: 1, vhi: 4, freq: 10 }, undefined, ['SQ', 'MID']);
    L.two('V2', 'vsin', [9, 4], 'd', 4, { amp: 0.5, freq: 200, offset: 0 }, undefined, ['MID', 'GND']);
    L.two('RB', 'res', [18, 14], 'r', 6, { r: 1 }, undefined, ['SQ', 'IN']);
    L.sym('U1', 'filter', [40, 16], 'r', { kind: 'iir', fs: 1000, coeffs: { b: [0.1], a: [1, -0.9] } }, undefined, ['IN', 'OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  const w0 = 2 * Math.PI * 50 / 1000, r = 0.92, a1 = -2 * r * Math.cos(w0), a2 = r * r, g = (1 + a1 + a2) / (2 - 2 * Math.cos(w0));
  def({ slug: 'biquad-notch-50hz', category: cat, name: 'Digital notch filter against 50 Hz hum',
    description: 'A 10 Hz signal is contaminated by 50 Hz mains hum of the same size. A biquad (second-order IIR) notch filter sampled at 1 kHz has zeros on the unit circle at 50 Hz and poles just inside: it removes the hum and leaves the 10 Hz signal almost untouched. The same structure with other coefficients makes low-pass, high-pass and band-pass sections.',
    sim: sim(0.2, 2e-2, 5e-5) }, L => {
    L.two('V1', 'vsin', [3, 4], 'd', 4, { amp: 1, freq: 10, offset: 2.5 }, undefined, ['SIG', 'MID']);
    L.two('V2', 'vsin', [9, 4], 'd', 4, { amp: 1, freq: 50, offset: 0 }, undefined, ['MID', 'GND']);
    L.two('RB', 'res', [18, 14], 'r', 6, { r: 1 }, undefined, ['SIG', 'IN']);
    L.sym('U1', 'filter', [40, 16], 'r', { kind: 'biquad', fs: 1000, coeffs: [g, -2 * Math.cos(w0) * g, g, a1, a2] }, undefined, ['IN', 'OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'step-response-ziegler-nichols', category: cat, name: 'Plant step response for Ziegler-Nichols tuning',
    description: 'Before tuning a controller you measure the plant: three buffered RC lags (5 ms each) model a heater with sensor delay. The open-loop 2 V step gives the S-shaped curve whose tangent at the inflection point yields the delay L and the time T used by the Ziegler-Nichols rules (Kp = 1.2·T/(K·L) for a PID).',
    sim: sim(80e-3, 8e-3, 4e-5) }, L => {
    L.vpl('VS', 3, 4, 'STEP', [[0, 0], [5e-3, 0], [5.001e-3, 2], [80e-3, 2]]);
    [['A', 'STEP', 'S1'], ['B', 'S1B', 'S2'], ['C', 'S2B', 'S3']].forEach(([k, a, b], i) => {
      L.two('R' + k, 'res', [20 + i * 22, 14], 'r', 6, { r: 5000 }, undefined, [a, b]);
      L.two('C' + k, 'cap', [28 + i * 22, 14], 'd', 4, { c: 1e-6 }, undefined, [b, 'GND']);
      if (i < 2) L.sym('E' + k, 'vcvs', [38 + i * 22, 28], 'r', { gain: 1 }, undefined, [b + 'B', 'GND', b, 'GND']);
    });
    probes(L, 'STEP', 'S1', 'S2', 'S3');
  });

  def({ slug: 'lead-compensator-network', category: cat, name: 'Passive lead compensator',
    description: 'A resistor in parallel with a capacitor in series with a second resistor to ground gives a lead network: H(s) = R2/(R1+R2) · (1 + sR1C)/(1 + sC·R1R2/(R1+R2)), a zero at 1 kHz and a pole at 10 kHz. In the AC analysis the phase rises by up to 55° around 3 kHz while the gain climbs 20 dB, the phase boost a control loop uses to gain stability margin. Run the AC sweep to see the Bode plot.',
    ac: ['V1', 10, 1e6], sim: sim(2e-3, 2e-4, 1e-6) }, L => {
    L.vsn('V1', 3, 4, 'IN', { amp: 1, freq: 3000, offset: 0 });
    L.two('R1', 'res', [20, 12], 'r', 6, { r: 1000 }, undefined, ['IN', 'OUT']);
    L.two('C1', 'cap', [20, 18], 'r', 6, { c: 159e-9 }, undefined, ['IN', 'OUT']);
    L.two('R2', 'res', [30, 12], 'd', 6, { r: 111 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'fan-speed-temperature-control', category: cat, name: 'Temperature-controlled fan with PWM',
    description: 'A controller reads an LM35-style temperature sensor (10 mV per degree, simulated here by a ramp from 25 to 60 degrees) and sets a 25 kHz PWM duty from 20 % at 30 degrees up to 100 % at 50 degrees. A low-side MOSFET with a flyback diode drives the 12 V fan: it speeds up as the temperature climbs.',
    sim: sim(0.1, 1e-2, 2e-6) }, L => {
    L.vpl('VT', 3, 4, 'TEMP', [[0, 0.25], [0.1, 0.6]]); L.vdc('V12', 9, 4, 12, 'V12');
    const code = `fn init(s) { s.duty = 0.2; }
fn step(s, t, ain) {
  let d = (ain[0] - 0.30) / 0.20;
  s.duty = clamp(0.2 + 0.8 * d, 0.2, 1.0);
  pwm(0, 25000, s.duty);
}`;
    L.sym('U1', 'ctrl', [26, 20], 'r', { inputs: 1, outputs: 1, fs: 2000, vhi: 5, vref: 5, code }, undefined, ['TEMP', 'PWM', 'GND']);
    L.sym('Q1', 'nmos', [44, 28], 'r', { vto: 2, kp: 5, lambda: 0.01 }, 'power', ['DRAIN', 'PWM', 'GND']);
    L.two('M1', 'dcmotor', [48, 12], 'd', 6, { v_rated: 12, rpm_noload: 3000, i_stall: 1.0, tau_mech: 0.01 }, 'fan', ['V12', 'DRAIN']);
    L.two('D1', 'diode', [54, 12], 'd', 6, {}, 'schottky', ['DRAIN', 'V12']);
    probes(L, 'TEMP', 'PWM');
    L.probeI('I fan', 'M1');
  });

  def({ slug: 'servo-position-loop', category: cat, name: 'Position servo loop (integrator plant)',
    description: 'A motor driving a load is a speed lag followed by an integrator (position is the integral of speed). A proportional position controller closes the loop: when the setpoint jumps from 1 V to 3 V the position follows in a slightly under-damped step and settles on the target without steady-state error, because the plant itself integrates.',
    sim: sim(150e-3, 1.5e-2, 5e-5) }, L => {
    L.vpl('VS', 3, 4, 'SP', [[0, 1], [50e-3, 1], [50.001e-3, 3], [150e-3, 3]]);
    pid(L, 'U1', [26, 18], { kp: 1.5, ki: 0, fs: 4000, out_min: -5, out_max: 5 }, ['POS', 'SP', 'U']);
    L.two('RS', 'res', [38, 18], 'r', 6, { r: 1000 }, undefined, ['U', 'SPD']);
    L.two('CS', 'cap', [46, 18], 'd', 4, { c: 5e-6 }, undefined, ['SPD', 'GND']);
    L.sym('G1', 'vccs', [58, 28], 'r', { gm: 1e-4 }, undefined, ['GND', 'POS', 'SPD', 'GND']);
    L.two('CP', 'cap', [64, 20], 'd', 4, { c: 1e-6, ic: 1 }, undefined, ['POS', 'GND']);
    probes(L, 'SP', 'POS', 'SPD', 'U');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'pid-temperature-controller': R => [...R.near('T', 38e-3, 1, 0.08), ...R.near('T', 98e-3, 2, 0.08), ...(R.win('T', 40e-3, 100e-3).max < 2.6 ? [] : ['overshoot above 30 %'])],
  'bang-bang-thermostat-hysteresis': R => { const w = R.win('T', 40e-3, 120e-3), n = R.edges('HEAT', 'rise', 2.5).length; return w.min > 1.2 && w.max < 1.8 && n >= 3 ? [] : [`T in ${w.min.toFixed(2)}..${w.max.toFixed(2)} V with ${n} heater cycles`]; },
  'p-vs-pi-control-steady-state-error': R => [...R.near('TP', 98e-3, 1.0, 0.1, 'P-only'), ...R.near('TI', 98e-3, 1.5, 0.06, 'PI')],
  'cruise-control-pid-disturbance': R => [...R.near('V', 98e-3, 1.2, 0.08), ...(R.win('V', 100e-3, 130e-3).min < 1.1 ? [] : ['no dip at the hill']), ...R.near('V', 218e-3, 1.2, 0.08, 'speed after the hill')],
  'tank-level-on-off-control': R => { const w = R.win('LEVEL', 0.2, 0.6), n = R.edges('PUMP', 'rise').length; return w.min > 1.5 && w.max < 2.6 && n >= 2 ? [] : [`level ${w.min.toFixed(2)}..${w.max.toFixed(2)} V, ${n} pump starts`]; },
  'fir-moving-average-filter': R => { const a = R.win('IN', 60e-3, 70e-3), b = R.win('OUT', 60e-3, 70e-3); const ra = a.max - a.min, rb = b.max - b.min; return rb < ra * 0.6 && b.max > 2.5 ? [] : [`ripple ${ra.toFixed(2)} -> ${rb.toFixed(2)} V p-p (flat top)`]; },
  'iir-low-pass-filter-block': R => { const out = R.win('OUT', 0.01, 0.1); const bad = []; if (out.max < 3 || out.min > 2) bad.push('output does not follow the square wave'); const t1 = R.edges('IN', 'rise', 2.5)[1]; const v = R.v('OUT', t1 + 0.0105); if (!(v > 2.0 && v < 3.5)) bad.push(`10 ms after the edge the output is ${v}`); return bad; },
  'biquad-notch-50hz': R => { const c = (n) => R.edges(n, 'rise', 2.5).filter(t => t > 0.06).length; const ci = c('IN'), co = c('OUT'); return co * 2 <= ci && co >= 1 ? [] : [`rising crossings IN ${ci}, OUT ${co}`]; },
  'step-response-ziegler-nichols': R => [...R.near('S3', 79e-3, 2, 0.05), ...(R.v('S3', 10e-3) < 0.2 ? [] : ['no S-shaped delay'])],
  'fan-speed-temperature-control': R => { const a = R.duty('PWM', 5e-3, 15e-3), b = R.duty('PWM', 85e-3, 100e-3); return a < 0.3 && b > 0.85 ? [] : [`duty ${(a * 100).toFixed(0)} % early, ${(b * 100).toFixed(0)} % late`]; },
  'servo-position-loop': R => [...R.near('POS', 48e-3, 1, 0.1), ...R.near('POS', 148e-3, 3, 0.1)],
};
