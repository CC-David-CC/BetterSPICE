import { withLay } from './_lay.mjs';
import { hsch } from './_hier.mjs';
import { OPT, SUP, G, LEDH } from './_hgates.mjs';

// Data converters (ADC, DAC, sample and hold) and PLL / clocking circuits.
// opamp 3pin 'r': in+ (-3,1) in- (-3,-1) out (3,0); comparator: in+ (-3,1) in- (-3,-1) out (3,0) v+ (0,-2) v- (0,2);
// vswitch: a (-2,0) b (2,0) c+ (-1,2) c- (1,2).
const COL = ['red', 'green', 'yellow', 'blue', 'orange', 'white'];
const sim = (stop, speed, dt = 1e-5) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const bus = (p, n) => Array.from({ length: n }, (_, i) => p + i);
const cmp = (L, id, at, ip, im, out) => L.sym(id, 'comparator', at, 'r', {}, undefined, [ip, im, out, 'VCC', 'GND']);
const oa = (L, id, at, ip, im, out) => L.sym(id, 'opamp', at, 'r', {}, '3pin', [ip, im, out]);

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Data converters';

  def0({ slug: 'flash-adc-3bit', category: cat, name: '3-bit flash ADC',
    description: 'A resistor ladder makes seven reference voltages (k/8 of 5 V) and seven comparators compare the input with every one of them at once. The result is a thermometer code T1..T7. A priority encoder turns it into the 3-bit result B2 B1 B0. The fastest ADC architecture, but it needs 2^N − 1 comparators. The input ramps from 0 to 5 V.',
    sim: sim(8e-3, 1e-3, 2e-5) }, c => {
    // the ladder, the seven comparators and the encoder as three sheets
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: true }, { 'Reference ladder': [/^RL\d$/], 'Comparators': [/^C[1-7]$/], 'Encoder': ['N4', 'N2', 'N6', 'A1', 'A2', 'A3', 'A4', 'O1', 'O0', 'B2', 'D0', 'D1', 'D2', 'RD0', 'RD1', 'RD2'] });
    S.V('VI', 'vpwl', 'VIN', 0, { points: [[0, 0], [8e-3, 5]] }, 0, 0); SUP(S, 0, 1.4);
    for (let i = 0; i < 8; i++) S.R('RL' + i, i === 0 ? 'VCC' : 'REF' + (8 - i), i === 7 ? 0 : 'REF' + (7 - i), 1000, 2.0, -3.6 + i * 1.0, 'v');
    for (let k = 1; k <= 7; k++) S.p('C' + k, 'comparator', 3.8, -3.6 + (k - 1) * 1.3, 'r', ['VIN', 'REF' + k, 'T' + k, 'VCC', 0], {});
    G(S, 'N4', 'inv', 6.0, -3.0, ['T4', 'N4']); G(S, 'N2', 'inv', 6.0, -1.8, ['T2', 'N2']); G(S, 'N6', 'inv', 6.0, -0.6, ['T6', 'N6']);
    G(S, 'A1', 'and2', 7.4, 0.6, ['T2', 'N4', 'X1']); G(S, 'O1', 'or2', 8.8, 0.6, ['T6', 'X1', 'B1']);
    G(S, 'A2', 'and2', 7.4, 2.0, ['T5', 'N6', 'X2']); G(S, 'A3', 'and2', 7.4, 3.2, ['T3', 'N4', 'X3']); G(S, 'A4', 'and2', 7.4, 4.4, ['T1', 'N2', 'X4']);
    G(S, 'O0', 'or4', 8.8, 3.2, ['T7', 'X2', 'X3', 'X4', 'B0']);
    G(S, 'B2', 'buf', 8.8, 5.4, ['T4', 'B2']);
    LEDH(S, 'D2', 10.4, 5.4, 'B2', 'red'); LEDH(S, 'D1', 10.4, 0.6, 'B1', 'yellow'); LEDH(S, 'D0', 10.4, 3.2, 'B0', 'green');
    ['VIN', 'T1', 'T4', 'T7', 'B2', 'B1', 'B0'].forEach(k => S.v(k, k));
  });

  def({ slug: 'sar-adc-4bit-ctrl', category: cat, name: '4-bit successive-approximation ADC',
    description: 'A SAR ADC finds the code by binary search: the controller (a ctrl block) tries the MSB, a DAC turns the trial code into a voltage and a comparator says whether the input is higher. The bit is kept or dropped and the next one is tried: 4 comparisons for 4 bits. The result R3..R0 updates after every conversion. The input slowly ramps.',
    sim: sim(12e-3, 1.5e-3, 5e-6) }, L => {
    L.vpl('VI', 3, 4, 'VIN', [[0, 0.1], [12e-3, 4.9]]); L.supply(9, 4);
    const code = `fn init(s) { s.n = 0; s.code = 0; s.res = 0; }
fn step(s, t, ain) {
  let c = ain[0] > 2.5;
  if s.n == 0 { s.code = 8; }
  else if s.n <= 4 {
    let bit = 8 >> (s.n - 1);
    if !c { s.code -= bit; }
    if s.n < 4 { s.code += bit >> 1; } else { s.res = s.code; }
  }
  s.n = (s.n + 1) % 6;
  for i in 0..4 { dout(i, ((s.code >> i) & 1) == 1); dout(4 + i, ((s.res >> i) & 1) == 1); }
}`;
    L.sym('U1', 'ctrl', [40, 24], 'r', { inputs: 1, outputs: 8, fs: 16000, vhi: 5, vref: 5, code }, undefined, ['CMP', 'D0', 'D1', 'D2', 'D3', 'R0', 'R1', 'R2', 'R3', 'GND']);
    L.sym('U2', 'dac', [62, 24], 'r', { bits: 4, vref: 5, vhi: 5, tsettle: 1e-6 }, undefined, ['D0', 'D1', 'D2', 'D3', 'VDAC', 'GND']);
    cmp(L, 'U3', [24, 24], 'VIN', 'VDAC', 'CMP');
    for (let i = 0; i < 4; i++) L.ledh('D' + (i + 10), 76, 18 + i * 4, 'R' + i, COL[i]);
    probes(L, 'VIN', 'VDAC', 'CMP', 'R0', 'R1', 'R2', 'R3');
  });

  def({ slug: 'dual-slope-adc', category: cat, name: 'Dual-slope integrating ADC',
    description: 'Phase 1 integrates the unknown input for a fixed 2 ms, phase 2 integrates a −2.5 V reference until the integrator output returns to zero: the time that takes is proportional to the input, and the controller counts it. Component values drop out of the result, which is why bench multimeters use this. VIN steps from 0.5 V to 1.5 V to 2.4 V. The DAC shows the digital result.',
    sim: sim(27e-3, 3e-3, 5e-6) }, L => {
    L.vpl('VI', 3, 4, 'VIN', [[0, 0.5], [9e-3, 0.5], [9.001e-3, 1.5], [18e-3, 1.5], [18.001e-3, 2.4], [27e-3, 2.4]]);
    L.vdc('VR', 9, 4, -2.5, 'VREFN'); L.supply(15, 4);
    const sw = (id, y, a, b, ctl, ron = 10) => L.sym(id, 'vswitch', [26, y], 'r', { von: 2.5, voff: 2.5, ron, roff: 1e9 }, undefined, [a, b, ctl, 'GND']);
    sw('S1', 14, 'VIN', 'NR', 'SW1'); sw('S2', 24, 'VREFN', 'NR', 'SW2');
    L.two('RI', 'res', [34, 18], 'r', 6, { r: 100000 }, undefined, ['NR', 'INM']);
    oa(L, 'U1', [50, 18], 'GND', 'INM', 'INT');
    L.two('CI', 'cap', [42, 8], 'r', 14, { c: 10e-9 }, undefined, ['INM', 'INT']);
    L.sym('S3', 'vswitch', [48, 30], 'r', { von: 2.5, voff: 2.5, ron: 100, roff: 1e9 }, undefined, ['INM', 'INT', 'SW3', 'GND']);
    cmp(L, 'U2', [66, 18], 'INT', 'GND', 'CMP');
    const code = `fn init(s) { s.ph = 0; s.n = 0; s.res = 0; }
fn step(s, t, ain) {
  let c = ain[0] > 2.5;
  s.n += 1;
  if s.ph == 0 { if s.n >= 40 { s.ph = 1; s.n = 0; } }
  else if s.ph == 1 { if s.n >= 400 { s.ph = 2; s.n = 0; } }
  else if s.ph == 2 { if c || s.n >= 1000 { s.res = s.n; s.ph = 3; s.n = 0; } }
  else { if s.n >= 100 { s.ph = 0; s.n = 0; } }
  dout(0, s.ph == 1); dout(1, s.ph == 2); dout(2, s.ph == 0 || s.ph == 3);
  let code = s.res / 3;
  for i in 0..8 { dout(3 + i, ((code >> i) & 1) == 1); }
}`;
    const outs = ['SW1', 'SW2', 'SW3', ...bus('Q', 8)];
    L.sym('U3', 'ctrl', [84, 32], 'r', { inputs: 1, outputs: 11, fs: 200000, vhi: 5, vref: 5, code }, undefined, ['CMP', ...outs, 'GND']);
    L.sym('U4', 'dac', [102, 32], 'r', { bits: 8, vref: 5, vhi: 5, tsettle: 1e-6 }, undefined, [...bus('Q', 8), 'RESULT', 'GND']);
    probes(L, 'VIN', 'INT', 'CMP', 'SW1', 'SW2', 'RESULT');
  });

  def({ slug: 'sigma-delta-modulator-discrete', category: cat, name: 'First-order sigma-delta modulator (discrete)',
    description: 'An op-amp integrator sums the input and the fed-back output bit, a comparator checks its sign and a D flip-flop samples it at 100 kHz: the feedback forces the average of the bit stream to equal the input. Density of ones follows the 1 kHz sine. The RC low-pass on the right averages the 1-bit stream back into an analog signal.',
    sim: { dt: 2e-7, speed: 4e-4, vRange: 5, simulate: { stop: 2e-3, maxStep: 5e-7 } } }, L => {
    L.vsn('VI', 3, 4, 'VIN', { amp: 1.2, freq: 1000, offset: 2.5 }); L.vdc('VM', 9, 4, 2.5, 'VMID'); L.supply(15, 4); L.vsq('VC', 21, 4, 'CLK', 100000);
    L.two('R1', 'res', [28, 18], 'r', 6, { r: 10000 }, undefined, ['VIN', 'INM']);
    L.two('R2', 'res', [28, 28], 'r', 6, { r: 10000 }, undefined, ['BIT', 'INM']);
    oa(L, 'U1', [44, 20], 'VMID', 'INM', 'INT');
    L.two('C1', 'cap', [36, 8], 'r', 14, { c: 1e-9, ic: 0 }, undefined, ['INM', 'INT']);
    cmp(L, 'U2', [60, 20], 'INT', 'VMID', 'CQ');
    L.sym('FF', 'dff', [76, 20], 'r', { tpd: 2e-8 }, undefined, ['CQ', 'CLK', 'BIT', 'BITN']);
    L.two('RF', 'res', [86, 20], 'r', 6, { r: 10000 }, undefined, ['BITN', 'AVG']);
    L.two('CF', 'cap', [92, 20], 'd', 4, { c: 22e-9 }, undefined, ['AVG', 'GND']);
    probes(L, 'VIN', 'INT', 'BITN', 'AVG');
  });

  def({ slug: 'ramp-adc-counter', category: cat, name: 'Counter (ramp) ADC',
    description: 'A 4-bit counter drives a DAC that makes a staircase ramp. A comparator compares it with the input and the counter clock is gated off when the staircase reaches the input. The count then equals the input voltage in steps of 5/16 V. The counter is cleared every 5 ms to start the next conversion. The input is 3.1 V.',
    sim: sim(10e-3, 1e-3, 5e-6) }, L => {
    L.vdc('VI', 3, 4, 3.1, 'VIN'); L.supply(9, 4); L.vsq('VC', 15, 4, 'CLK', 16000);
    L.vpu('VR', 21, 4, 'NCLR', { v1: 5, v2: 0, delay: 0.1e-3, width: 0.2e-3, period: 5e-3, rise: 1e-8, fall: 1e-8 });
    L.gate('G1', 'and2', [26, 20], ['CLK', 'CMP', 'CK']);
    L.logic('U1', '161', [46, 28], { nclr: 'NCLR', clk: 'CK', a: 'GND', b: 'GND', c: 'GND', d: 'GND', enp: 'VCC', ent: 'VCC', nload: 'VCC', qa: 'Q0', qb: 'Q1', qc: 'Q2', qd: 'Q3', gnd: 'GND', vcc: 'VCC' });
    L.sym('U2', 'dac', [66, 28], 'r', { bits: 4, vref: 5, vhi: 5, tsettle: 1e-6 }, undefined, ['Q0', 'Q1', 'Q2', 'Q3', 'VDAC', 'GND']);
    cmp(L, 'U3', [28, 36], 'VIN', 'VDAC', 'CMP');
    for (let i = 0; i < 4; i++) L.ledh('D' + i, 74, 20 + i * 4, 'Q' + i, COL[i]);
    probes(L, 'VIN', 'VDAC', 'CMP', 'Q0', 'Q1', 'Q2', 'Q3');
  });

  def({ slug: 'weighted-resistor-dac', category: cat, name: 'Binary-weighted resistor DAC',
    description: 'Four resistors 10 k, 20 k, 40 k and 80 k carry the four counter bits into the summing node of an inverting op-amp, so each bit adds a current half the size of the bit above it. The output is −(5 V)(b3 + b2/2 + b1/4 + b0/8): a 16-step staircase going negative. Precision resistors limit this design beyond about 8 bits, which is why R-2R ladders replace it.',
    sim: sim(16e-3, 2e-3, 5e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 1000);
    L.sym('UC', 'counter4', [20, 22], 'r', {}, undefined, ['CLK', 'B0', 'B1', 'B2', 'B3']);
    [['B3', 10e3], ['B2', 20e3], ['B1', 40e3], ['B0', 80e3]].forEach(([b, r], i) => L.two('R' + i, 'res', [32, 14 + i * 5], 'r', 8, { r }, undefined, [b, 'SUM']));
    oa(L, 'U1', [56, 24], 'GND', 'SUM', 'VOUT');
    L.two('RF', 'res', [44, 8], 'r', 14, { r: 10000 }, undefined, ['SUM', 'VOUT']);
    probes(L, 'CLK', 'B3', 'B2', 'B1', 'B0', 'VOUT');
  });

  def({ slug: 'pwm-dac-rc-filter', category: cat, name: 'PWM DAC with RC filtering',
    description: 'A PWM block turns a control voltage into a 20 kHz square wave whose duty cycle equals that voltage (0 to 1 V = 0 to 100 %). Two cascaded RC low-pass stages average it into a DC output of 5 V × duty. The control steps through 0.2, 0.5 and 0.8 V so OUT settles to about 1, 2.5 and 4 V. More filtering means less ripple but a slower response.',
    sim: sim(30e-3, 4e-3, 4e-6) }, L => {
    L.vpl('VC', 3, 4, 'CTRL', [[0, 0.2], [10e-3, 0.2], [10.001e-3, 0.5], [20e-3, 0.5], [20.001e-3, 0.8], [30e-3, 0.8]]);
    L.sym('U1', 'pwmgen', [24, 16], 'r', { freq: 20000, vramp_lo: 0, vramp_hi: 1, vhi: 5 }, undefined, ['CTRL', 'PWM', 'GND']);
    L.two('R1', 'res', [34, 16], 'r', 6, { r: 4700 }, undefined, ['PWM', 'F1']);
    L.two('C1', 'cap', [40, 16], 'd', 4, { c: 100e-9 }, undefined, ['F1', 'GND']);
    L.two('R2', 'res', [46, 16], 'r', 6, { r: 4700 }, undefined, ['F1', 'OUT']);
    L.two('C2', 'cap', [52, 16], 'd', 4, { c: 100e-9 }, undefined, ['OUT', 'GND']);
    probes(L, 'CTRL', 'PWM', 'OUT');
  });

  def({ slug: 'dac-sine-generator-lut', category: cat, name: 'Sine generator from a counter, DAC and look-up table',
    description: 'A 4-bit counter steps a DAC through a 16-level staircase ramp. A look-up table maps that ramp voltage onto one period of a sine and an RC filter smooths the 16 steps. A 16 kHz clock gives a 1 kHz sine, the direct-digital-synthesis idea in miniature: change the table and you change the waveform.',
    sim: sim(5e-3, 1e-3, 3e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 16000);
    L.sym('UC', 'counter4', [20, 20], 'r', {}, undefined, ['CLK', 'Q0', 'Q1', 'Q2', 'Q3']);
    L.sym('U1', 'dac', [38, 20], 'r', { bits: 4, vref: 5, vhi: 5, tsettle: 1e-7 }, undefined, ['Q0', 'Q1', 'Q2', 'Q3', 'RAMP', 'GND']);
    const table = Array.from({ length: 33 }, (_, i) => [+(i * 5 / 32).toFixed(4), +(2.5 + 2.4 * Math.sin(2 * Math.PI * i / 32)).toFixed(4)]);
    L.sym('U2', 'lut', [56, 20], 'r', { table, interp: 'linear' }, undefined, ['RAMP', 'SINE', 'GND']);
    L.two('R1', 'res', [66, 20], 'r', 6, { r: 1000 }, undefined, ['SINE', 'OUT']);
    L.two('C1', 'cap', [72, 20], 'd', 4, { c: 22e-9 }, undefined, ['OUT', 'GND']);
    probes(L, 'CLK', 'RAMP', 'SINE', 'OUT');
  });

  def({ slug: 'sample-and-hold-block', category: cat, name: 'Sample and hold',
    description: 'A sample-and-hold follows the input while its control pin is high and freezes the last value while it is low, so a 500 Hz sine becomes a staircase that an ADC could digitise at leisure. The 5 kHz sample pulse is high for 20 % of the time. The output holds in between with a small droop.',
    sim: sim(4e-3, 5e-4, 2e-6) }, L => {
    L.vsn('VI', 3, 4, 'VIN', { amp: 2, freq: 500, offset: 2.5 }); L.vsq('VS', 9, 4, 'SAMPLE', 5000, { duty: 0.2 });
    L.sym('U1', 'sh', [28, 18], 'r', { tacq: 1e-6, droop: 100 }, undefined, ['VIN', 'SAMPLE', 'OUT', 'GND']);
    probes(L, 'VIN', 'SAMPLE', 'OUT');
  });

  def({ slug: 'sample-and-hold-switch-opamp', category: cat, name: 'Sample and hold from a switch, capacitor and buffer',
    description: 'The textbook circuit: a switch connects the input to a 1 nF hold capacitor while SAMPLE is high, and a voltage-follower op-amp reads the capacitor without loading it so the held voltage barely droops. When SAMPLE falls the capacitor keeps the value the input had at that moment.',
    sim: sim(4e-3, 5e-4, 2e-6) }, L => {
    L.vsn('VI', 3, 4, 'VIN', { amp: 2, freq: 500, offset: 2.5 }); L.vsq('VS', 9, 4, 'SAMPLE', 5000, { duty: 0.2 });
    L.sym('S1', 'vswitch', [26, 18], 'r', { von: 2.5, voff: 2.5, ron: 100, roff: 1e10 }, undefined, ['VIN', 'HOLD', 'SAMPLE', 'GND']);
    L.two('CH', 'cap', [38, 20], 'd', 4, { c: 1e-9 }, undefined, ['HOLD', 'GND']);
    oa(L, 'U1', [54, 18], 'HOLD', 'OUT', 'OUT');
    probes(L, 'VIN', 'SAMPLE', 'HOLD', 'OUT');
  });

  def({ slug: 'delta-modulator', category: cat, name: 'Delta modulator',
    description: 'A comparator checks whether the input is above the staircase approximation, a flip-flop samples that bit at 50 kHz and an op-amp integrator steps the approximation up or down by a fixed amount: the 1-bit stream D is the whole digital output. The approximation follows the sine as long as its slope stays below the step size over the sample time (slope overload otherwise).',
    sim: { dt: 4e-7, speed: 4e-4, vRange: 5, simulate: { stop: 2e-3, maxStep: 1e-6 } } }, L => {
    L.vsn('VI', 3, 4, 'VIN', { amp: 1, freq: 1000, offset: 2.5 }); L.vdc('VM', 9, 4, 2.5, 'VMID'); L.supply(15, 4); L.vsq('VC', 21, 4, 'CLK', 50000);
    cmp(L, 'U1', [28, 20], 'APPROX', 'VIN', 'CQ');
    L.sym('FF', 'dff', [44, 20], 'r', { tpd: 2e-8 }, undefined, ['CQ', 'CLK', 'D', undefined]);
    L.two('R1', 'res', [54, 22], 'r', 6, { r: 25000 }, undefined, ['D', 'INM']);
    oa(L, 'U2', [70, 22], 'VMID', 'INM', 'APPROX');
    L.two('C1', 'cap', [62, 10], 'r', 14, { c: 10e-9, ic: 0 }, undefined, ['INM', 'APPROX']);
    probes(L, 'VIN', 'D', 'APPROX');
  });

  def({ slug: 'adc-oversampling-moving-average', category: cat, name: 'ADC with oversampling and a moving-average filter',
    description: 'An 8-bit ADC samples a 200 Hz sine that carries a strong 7 kHz interferer at 40 kHz, a DAC reconstructs the samples and a digital moving-average filter block (FIR, 8 taps) averages eight consecutive samples. The 7 kHz component is attenuated to about a quarter and the 200 Hz signal passes: FILT is the clean signal, DACOUT the raw converted one.',
    sim: { dt: 2e-6, speed: 1e-3, vRange: 5, simulate: { stop: 10e-3, maxStep: 5e-6 } } }, L => {
    L.two('V1', 'vsin', [3, 4], 'd', 4, { amp: 1.5, freq: 200, offset: 2.5 }, undefined, ['SUM', 'MID']);
    L.two('V2', 'vsin', [9, 4], 'd', 4, { amp: 0.8, freq: 7000, offset: 0 }, undefined, ['MID', 'GND']);
    L.vsq('VC', 15, 4, 'CLK', 40000);
    L.sym('U1', 'adc', [32, 26], 'r', { bits: 8, fs: 0, vref: 5, vhi: 5, arch: 'sar' }, undefined, ['SUM', 'CLK', ...bus('D', 8), 'GND']);
    L.sym('U2', 'dac', [50, 26], 'r', { bits: 8, vref: 5, vhi: 5, tsettle: 1e-7 }, undefined, [...bus('D', 8), 'DACOUT', 'GND']);
    L.sym('U3', 'filter', [68, 26], 'r', { kind: 'fir', fs: 40000, coeffs: Array(8).fill(0.125) }, undefined, ['DACOUT', 'FILT', 'GND']);
    probes(L, 'SUM', 'DACOUT', 'FILT');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const word = (R, nets, t) => R.word(nets, t);
export const checks = {
  'flash-adc-3bit': R => R.each(1e-3, 8, (t, k) => { const w = word(R, ['B0', 'B1', 'B2'], t); return w === k ? undefined : `VIN ${R.v('VIN', t).toFixed(2)} V -> code ${w}, expected ${k}`; }),
  'sar-adc-4bit-ctrl': R => R.each(0.4e-3, 28, (t) => {
    const c = word(R, ['R0', 'R1', 'R2', 'R3'], t), v = R.v('VIN', t), want = v / (5 / 16);
    return Math.abs(c + 0.5 - want) < 1.8 ? undefined : `VIN ${v.toFixed(2)} V -> code ${c}`;
  }, { phase: 0.5, t0: 1.5e-3 }),
  'dual-slope-adc': R => [[8e-3, 0.5], [17e-3, 1.5], [26e-3, 2.4]].flatMap(([t, v]) => { const g = R.v('RESULT', t), want = v / 2.5 * 400 / 3 / 256 * 5; return Math.abs(g - want) < 0.12 ? [] : [`VIN ${v}: RESULT ${g.toFixed(3)} V, expected ${want.toFixed(3)}`]; }),
  'sigma-delta-modulator-discrete': R => { const bad = []; const m = R.win('AVG', 1e-3, 2e-3); if (m.max - m.min < 0.8) bad.push(`recovered amplitude only ${(m.max - m.min).toFixed(2)} V p-p`); const d = R.win('BITN', 0.5e-3, 2e-3); if (d.mean < 1.5 || d.mean > 3.5) bad.push(`bit density mean ${d.mean}`); return bad; },
  'ramp-adc-counter': R => { const w = word(R, ['Q0', 'Q1', 'Q2', 'Q3'], 4.5e-3); const want = Math.ceil(3.1 / (5 / 16)); return Math.abs(w - want) <= 1 ? [] : [`code ${w}, expected about ${want}`]; },
  'weighted-resistor-dac': R => R.each(1e-3, 16, (t) => { const w = word(R, ['B0', 'B1', 'B2', 'B3'], t); const want = -5 * ((w >> 3 & 1) + (w >> 2 & 1) / 2 + (w >> 1 & 1) / 4 + (w & 1) / 8); return Math.abs(R.v('VOUT', t) - want) < 0.15 ? undefined : `code ${w}: ${R.v('VOUT', t).toFixed(2)} V, expected ${want.toFixed(2)}`; }),
  'pwm-dac-rc-filter': R => [[9.5e-3, 1], [19.5e-3, 2.5], [29.5e-3, 4]].flatMap(([t, v]) => R.near('OUT', t, v, 0.2)),
  'dac-sine-generator-lut': R => { const m = R.win('OUT', 2e-3, 5e-3); const f = R.freq('OUT', 2e-3, 5e-3); return m.max - m.min > 3.5 && Math.abs(f - 1000) < 100 ? [] : [`sine p-p ${(m.max - m.min).toFixed(2)} V at ${f.toFixed(0)} Hz`]; },
  'sample-and-hold-block': R => { const bad = []; const f = R.edges('SAMPLE', 'fall'); for (const t of f.slice(1, 6)) { const a = R.v('OUT', t + 3e-5), b = R.v('OUT', t + 1.2e-4); if (Math.abs(a - b) > 0.06) bad.push(`droop ${Math.abs(a - b).toFixed(3)} V after fall ${t}`); } return bad.length ? bad : (R.win('OUT', 1e-3, 4e-3).max - R.win('OUT', 1e-3, 4e-3).min > 2 ? [] : ['output does not follow the input']); },
  'sample-and-hold-switch-opamp': R => { const bad = []; for (const t of R.edges('SAMPLE', 'fall').slice(1, 6)) { const a = R.v('OUT', t + 3e-5), b = R.v('OUT', t + 1.2e-4); if (Math.abs(a - b) > 0.06) bad.push(`droop ${Math.abs(a - b).toFixed(3)} V`); } return bad; },
  'adc-oversampling-moving-average': R => { const bad = []; for (let k = 0; k < 20; k++) { const t = 3e-3 + k * 0.2e-3; const want = 2.5 + 1.5 * Math.sin(2 * Math.PI * 200 * (t - 0.1e-3)); const e = Math.abs(R.v('FILT', t) - want); if (e > 0.45) bad.push(`FILT error ${e.toFixed(2)} V at t=${t}`); } return bad.slice(0, 3); },
  'delta-modulator': R => { const bad = []; for (let k = 0; k < 20; k++) { const t = 0.8e-3 + k * 0.06e-3; const e = Math.abs(R.v('VIN', t) - R.v('APPROX', t)); if (e > 0.5) bad.push(`error ${e.toFixed(2)} V at t=${t}`); } return bad.slice(0, 3); },
};
