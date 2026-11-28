import { withLay } from './_lay.mjs';

// Sensor front ends. Physical stimuli that change in time are replayed by sources (vpwl / ifunc); parts with a static
// physical parameter (t_amb, lux, x ...) are shown at one operating point.
const sim = (stop, speed, dt = 1e-5) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const oa = (L, id, at, ip, im, out) => L.sym(id, 'opamp', at, 'r', {}, '3pin', [ip, im, out]);
const bus = (p, n) => Array.from({ length: n }, (_, i) => p + i);
const rNtc = (T, r25 = 10000, beta = 3950) => r25 * Math.exp(beta * (1 / (273.15 + T) - 1 / 298.15));

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Sensors';

  def({ slug: 'lm35-temperature-gain-stage', category: cat, name: 'Linear temperature sensor with a gain stage',
    description: 'An LM35-style sensor outputs 10 mV per degree Celsius. At 40 degrees that is only 0.4 V, so a non-inverting op-amp with gain 1 + 40 k / 10 k = 5 scales it to 50 mV per degree for an ADC input: OUT = 2.0 V at 40 degrees. Change the sensor temperature in the inspector to see the output move.',
    sim: sim(2e-3, 2e-4) }, L => {
    L.supply(3, 4);
    L.sym('S1', 'asensor', [20, 18], 'r', { x: 40, sens: 0.01 }, 'temp', ['VCC', 'GND', 'TS']);
    oa(L, 'U1', [40, 18], 'TS', 'FB', 'OUT');
    L.two('RF', 'res', [36, 8], 'r', 14, { r: 40000 }, undefined, ['FB', 'OUT']);
    L.two('RG', 'res', [30, 28], 'd', 4, { r: 10000 }, undefined, ['FB', 'GND']);
    L.ledh('D1', 48, 18, 'OUT', 'green', 4700);
    probes(L, 'TS', 'OUT');
  });

  def({ slug: 'ntc-bridge-amplifier', category: cat, name: 'NTC thermistor bridge with a differential amplifier',
    description: 'A Wheatstone bridge of three 10 kΩ resistors and a 10 kΩ NTC thermistor is balanced at 25 degrees. At 40 degrees the NTC drops to about 5.3 kΩ, the bridge unbalances and an instrumentation amplifier with gain 3 turns the difference into a single-ended output of 2.3 V. The bridge makes the output zero at the reference temperature. The amplifier is a rail-to-rail type (output within 0.05 V of the supply rails, not the 1.2 V default, which would hold the output at 1.2 V for every temperature below about 31 degrees).',
    sim: sim(2e-3, 2e-4) }, L => {
    L.supply(3, 4);
    L.two('R1', 'res', [20, 12], 'd', 4, { r: 10000 }, undefined, ['VCC', 'A']);
    L.two('R2', 'res', [20, 20], 'd', 4, { r: 10000 }, undefined, ['A', 'GND']);
    L.two('R3', 'res', [30, 12], 'd', 4, { r: 10000 }, undefined, ['VCC', 'B']);
    L.two('RT', 'ntc', [30, 20], 'd', 4, { r25: 10000, beta: 3950, t_amb: 40 }, undefined, ['B', 'GND']);
    L.sym('U1', 'inamp', [48, 22], 'r', { gain: 3, rail: 0.05 }, 'fixed', ['A', 'B', 'GND', 'OUT', 'VCC', 'GND']);
    L.ledh('D1', 56, 22, 'OUT', 'green', 4700);
    probes(L, 'A', 'B', 'OUT');
  });

  def({ slug: 'current-loop-4-20ma-transmitter', category: cat, name: '4-20 mA current-loop transmitter and receiver',
    description: 'Industrial sensors send their value as a current: 4 mA for zero, 20 mA for full scale, so a broken wire (0 mA) is detectable and the line resistance does not matter. An op-amp and a transistor regulate the loop current through a 50 Ω sense resistor to 4 mA + 16 mA × VIN, and the receiver turns it back into 1 to 5 V across 250 Ω. VIN ramps from 0 to 1 V.',
    sim: sim(10e-3, 1e-3, 1e-5) }, L => {
    L.vpl('VI', 3, 4, 'VIN', [[0, 0], [10e-3, 1]]); L.vdc('VO', 9, 4, 0.2, 'OFF'); L.vdc('VL', 15, 4, 24, 'LOOP');
    L.sym('E1', 'vcvs', [26, 16], 'r', { gain: 0.8 }, undefined, ['TGT', 'OFF', 'VIN', 'GND']);
    oa(L, 'U1', [44, 18], 'TGT', 'SENSE', 'DRV');
    L.two('RB', 'res', [50, 18], 'r', 4, { r: 1000 }, undefined, ['DRV', 'BASE']);
    L.sym('Q1', 'npn', [58, 22], 'r', {}, undefined, ['COL', 'BASE', 'SENSE']);
    L.two('RS', 'res', [59, 24], 'r', 6, { r: 50 }, undefined, ['-', 'GND']);
    L.two('RX', 'res', [59, 8], 'd', 4, { r: 250 }, undefined, ['LOOP', 'COL']);
    probes(L, 'VIN', 'TGT', 'SENSE', 'COL');
    L.probeI('I loop', 'RX');
  });

  def({ slug: 'load-cell-instrumentation-amplifier', category: cat, name: 'Load cell with an instrumentation amplifier',
    description: 'A load cell is a bridge of strain gauges producing only 2 mV per volt of excitation at full scale. At half load and 5 V excitation that is 5 mV riding on 2.5 V of common-mode voltage, which an instrumentation amplifier with Rg = 100 Ω (gain 1 + 2·24.7 k / Rg = 495) lifts to about 2.5 V while rejecting the common mode. At full load (10 mV) 495 × 10 mV would be 4.95 V, but the output stops at 3.8 V (the 5 V supply minus 1.2 V of headroom).',
    sim: sim(2e-3, 2e-4) }, L => {
    L.supply(3, 4);
    L.sym('B1', 'bridge_sensor', [24, 20], 'r', { r_bridge: 350, sens: 2, x: 0.5 }, 'loadcell', ['VCC', 'GND', 'SP', 'SN']);
    L.sym('U1', 'inamp', [46, 22], 'r', { rf: 24700 }, 'rg', ['SP', 'SN', 'RG1', 'RG2', 'GND', 'OUT', 'VCC', 'GND']);
    L.two('RG', 'res', [38, 30], 'r', 4, { r: 100 }, undefined, ['RG1', 'RG2']);
    L.ledh('D1', 54, 22, 'OUT', 'green', 4700);
    probes(L, 'SP', 'SN', 'OUT');
  });

  def({ slug: 'microphone-preamp-envelope-detector', category: cat, name: 'Electret microphone preamp with envelope detector',
    description: 'An electret microphone needs a bias resistor to the supply. A coupling capacitor passes its few millivolts of 1 kHz sound to an inverting op-amp stage with gain 470 centred on 2.5 V, and a diode peak detector turns the amplified tone into a DC envelope that a comparator uses to switch the SOUND lamp when the level passes a threshold.',
    sim: sim(5e-3, 5e-4, 4e-6) }, L => {
    L.supply(3, 4); L.vdc('VM', 9, 4, 2.5, 'VMID');
    L.two('RB', 'res', [20, 10], 'd', 4, { r: 2200 }, undefined, ['VCC', 'MIC']);
    L.sym('M1', 'mic', [22, 22], 'r', { sens: -42, spl: 94, tone_f: 1000 }, 'electret', ['MIC', 'GND']);
    L.two('CC', 'cap', [26, 14], 'r', 6, { c: 1e-6 }, undefined, ['MIC', 'AIN']);
    L.two('RI', 'res', [34, 14], 'r', 6, { r: 1000 }, undefined, ['AIN', 'INM']);
    oa(L, 'U1', [52, 16], 'VMID', 'INM', 'AMP');
    L.two('RF', 'res', [46, 6], 'r', 14, { r: 470000 }, undefined, ['INM', 'AMP']);
    L.two('D1', 'diode', [60, 16], 'r', 4, {}, 'schottky', ['AMP', 'ENV']);
    L.two('CE', 'cap', [66, 16], 'd', 4, { c: 1e-6 }, undefined, ['ENV', 'GND']);
    L.two('RE', 'res', [72, 16], 'd', 4, { r: 100000 }, undefined, ['ENV', 'GND']);
    L.vdc('VT', 15, 4, 3.2, 'THR');
    L.sym('U2', 'comparator', [88, 20], 'r', {}, undefined, ['ENV', 'THR', 'SOUND', 'VCC', 'GND']);
    L.ledh('D2', 96, 20, 'SOUND', 'red', 1000);
    probes(L, 'MIC', 'AMP', 'ENV', 'SOUND');
  });

  def({ slug: 'ultrasonic-distance-echo-timer', category: cat, name: 'Ultrasonic distance sensor with an echo timer',
    description: 'A 10 µs pulse on TRIG makes the HC-SR04 module send a burst and raise ECHO for the round-trip time: 2.9 ms for a target 0.5 m away (2 × 0.5 m / 343 m/s). A gate passes 100 kHz clock pulses to a CD4040 counter while ECHO is high, so the counter holds about 291 counts, 10 µs per count, i.e. 1.7 mm per count. The counter is cleared before each measurement.',
    sim: sim(6e-3, 6e-4, 1e-6) }, L => {
    L.vpu('VT', 3, 4, 'TRIG', { v1: 0, v2: 5, delay: 1e-3, width: 10e-6, period: 20e-3, rise: 1e-8, fall: 1e-8 });
    L.vsq('VC', 9, 4, 'CLK', 100000); L.supply(15, 4);
    L.vpu('VR', 21, 4, 'RST', { v1: 0, v2: 5, delay: 0.2e-3, width: 0.1e-3, period: 20e-3, rise: 1e-8, fall: 1e-8 });
    L.sym('S1', 'ultrasonic', [28, 20], 'r', { dist: 0.5 }, undefined, ['VCC', 'TRIG', 'ECHO', 'GND']);
    L.gate('G1', 'and2', [44, 20], ['ECHO', 'CLK', 'GCLK']);
    const n = { clk: 'GCLK', rst: 'RST', vss: 'GND', vdd: 'VCC' };
    for (let i = 1; i <= 12; i++) n['q' + i] = 'Q' + i;
    L.logic('U1', '4040', [64, 26], n);
    [1, 2, 3, 4, 5, 6, 7, 8, 9].forEach((q, i) => L.ledh('D' + q, 72, 17 + i * 3.5 | 0, 'Q' + q, 'green'));
    probes(L, 'TRIG', 'ECHO', 'GCLK', bus('Q', 10).slice(1).map(k => k));
  });

  def({ slug: 'hall-current-sensor-acs712', category: cat, name: 'Hall-effect current sensor (ACS712 style)',
    description: 'A Hall sensor measures current without touching the conductor: the primary current flows through a 1.2 mΩ path inside the package and a galvanically isolated output gives 2.5 V plus 185 mV per ampere (the 5 A part). A 50 Hz alternating current of ±5 A produces an output swinging 2.5 V ± 0.93 V, which an ADC can read directly.',
    sim: sim(20e-3, 2e-3, 2e-5) }, L => {
    L.supply(3, 4);
    L.two('I1', 'isin', [9, 4], 'd', 4, { amp: 5, freq: 50, offset: 0 }, undefined, ['IPP', 'IPN']);
    L.sym('U1', 'isense_hall', [32, 22], 'r', { sens: 0.185 }, undefined, ['IPP', 'IPN', 'VCC', 'GND', 'OUT', undefined]);
    L.two('RN', 'res', [22, 30], 'd', 2, { r: 0.01 }, undefined, ['IPN', 'GND']);
    L.ledh('D1', 40, 21, 'OUT', 'green', 4700);
    probes(L, 'IPP', 'OUT');
  });

  def({ slug: 'log-amplifier-photodiode-decades', category: cat, name: 'Logarithmic amplifier for wide-range light measurement',
    description: 'A diode in the feedback path of an op-amp makes the output proportional to the logarithm of the input current: about −60 mV per decade. The photocurrent here sweeps four decades, 100 pA to 1 µA (a voltage ramp through 10 MΩ stands for the photodiode), yet the output moves only 0.24 V in equal steps per decade: a light meter that covers moonlight to sunshine without range switching.',
    sim: sim(20e-3, 2e-3, 1e-5) }, L => {
    const pts = []; for (let i = 0; i <= 40; i++) pts.push([+(i * 0.5e-3).toFixed(6), +(1e-3 * 10 ** (4 * i / 40)).toFixed(6)]);
    L.vpl('VP', 3, 4, 'VPH', pts);
    L.two('RP', 'res', [16, 12], 'r', 6, { r: 10e6 }, undefined, ['VPH', 'INM']);
    oa(L, 'U1', [34, 14], 'GND', 'INM', 'OUT');
    L.two('D1', 'diode', [22, 4], 'r', 12, {}, 'signal', ['INM', 'OUT']);
    probes(L, 'VPH', 'OUT');
  });

  def({ slug: 'thermistor-linearisation-lut', category: cat, name: 'Thermistor divider linearised with a look-up table',
    description: 'An NTC divider gives a strongly non-linear voltage. A look-up table (as a microcontroller would use) maps the divider voltage to 10 mV per degree, a straight scale, over −10 to 100 degrees. At 40 degrees the divider reads about 1.7 V and the table output is 0.40 V.',
    sim: sim(2e-3, 2e-4) }, L => {
    L.supply(3, 4);
    L.two('R1', 'res', [20, 12], 'd', 4, { r: 10000 }, undefined, ['VCC', 'DIV']);
    L.two('RT', 'ntc', [20, 20], 'd', 4, { r25: 10000, beta: 3950, t_amb: 40 }, undefined, ['DIV', 'GND']);
    const table = []; for (let T = 100; T >= -10; T -= 5) table.push([+(5 * rNtc(T) / (rNtc(T) + 10000)).toFixed(4), +(0.01 * T).toFixed(3)]);
    L.sym('U1', 'lut', [40, 18], 'r', { table, interp: 'linear' }, undefined, ['DIV', 'TEMPV', 'GND']);
    probes(L, 'DIV', 'TEMPV');
  });

  def({ slug: 'solar-cell-iv-curve', category: cat, name: 'Solar cell I-V curve',
    description: 'A single-diode solar cell model (Isc 100 mA, Voc 0.6 V) is swept from short circuit to open circuit by a voltage ramp: the current stays near 100 mA, then bends sharply down around 0.5 V (the knee) and reaches zero at Voc. The power peak (the maximum power point) sits just before the knee. MPPT converters track it.',
    sim: sim(10e-3, 1e-3, 2e-5) }, L => {
    L.vpl('VT', 3, 4, 'VT', [[0, 0], [10e-3, 0.65]]);
    L.two('SC', 'solar', [24, 12], 'd', 6, { isc: 0.1, voc: 0.6, cells: 1, g: 1000 }, undefined, ['VT', 'GND']);
    probes(L, 'VT');
    L.probeI('I source', 'VT');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'lm35-temperature-gain-stage': R => [...R.near('TS', 1.5e-3, 0.4, 0.02), ...R.near('OUT', 1.5e-3, 2.0, 0.08)],
  'ntc-bridge-amplifier': R => { const vb = 5 * rNtc(40) / (rNtc(40) + 10000); return [...R.near('B', 1.5e-3, vb, 0.05), ...R.near('A', 1.5e-3, 2.5, 0.02), ...R.near('OUT', 1.5e-3, 3 * (2.5 - vb), 0.15)]; },
  'current-loop-4-20ma-transmitter': R => R.each(1e-3, 9, (t, k) => { const vin = R.v('VIN', t), i = R.v('I(RX)', t) * 1e3, want = 4 + 16 * vin; return Math.abs(i - want) < 0.5 ? undefined : `VIN ${vin.toFixed(2)}: ${i.toFixed(2)} mA, expected ${want.toFixed(2)} mA`; }, { phase: 0.8, t0: 0.5e-3 }),
  'load-cell-instrumentation-amplifier': R => R.near('OUT', 1.5e-3, 495 * 0.005, 0.15),
  'microphone-preamp-envelope-detector': R => { const a = R.win('AMP', 2e-3, 5e-3), e = R.win('ENV', 3e-3, 5e-3); return a.max - a.min > 2 && e.mean > 3.3 ? [] : [`amp ${(a.max - a.min).toFixed(2)} V p-p, envelope ${e.mean.toFixed(2)} V`]; },
  'ultrasonic-distance-echo-timer': R => {
    const up = R.edges('ECHO', 'rise')[0], dn = R.edges('ECHO', 'fall')[0], bad = []; const w = dn - up;
    if (Math.abs(w - 2 * 0.5 / 343) > 0.1e-3) bad.push(`echo width ${(w * 1e3).toFixed(3)} ms`);
    const c = R.word(bus('Q', 12).map((_, i) => 'Q' + (i + 1)).slice(0, 9), 5.5e-3); if (Math.abs(c - 291) > 3) bad.push(`counter ${c}, expected about 291`); return bad;
  },
  'hall-current-sensor-acs712': R => R.each(1e-3, 14, (t) => { const i = 5 * Math.sin(2 * Math.PI * 50 * t), v = R.v('OUT', t), want = 2.5 + 0.185 * i; return Math.abs(v - want) < 0.06 ? undefined : `I=${i.toFixed(2)} A: ${v.toFixed(3)} V, expected ${want.toFixed(3)}`; }, { phase: 0.5, t0: 3e-3 }),
  'log-amplifier-photodiode-decades': R => { const bad = []; const pts = [2.5e-3, 7.5e-3, 12.5e-3, 17.5e-3]; const v = pts.map(t => R.v('OUT', t)), dec = pts.map(t => Math.log10(R.v('VPH', t) / 1e7)); for (let i = 1; i < 4; i++) { const slope = (v[i] - v[i - 1]) / (dec[i] - dec[i - 1]); if (!(slope < -0.045 && slope > -0.075)) bad.push(`slope ${slope.toFixed(3)} V/decade between points ${i - 1} and ${i}`); } return bad; },
  'thermistor-linearisation-lut': R => R.near('TEMPV', 1.5e-3, 0.4, 0.015),
  'solar-cell-iv-curve': R => { const a = Math.abs(R.v('I(VT)', 0.05e-3)), b = Math.abs(R.v('I(VT)', 9.2e-3)); return Math.abs(a - 0.1) < 0.01 && b < 0.02 ? [] : [`Isc ${a} A, current at Voc ${b} A`]; },
};
