import { sch, OP } from './_an.mjs';
import { hsch } from './_hier.mjs';

// Discrete ADCs (agent AN, 2026-11-04): SAR from flip-flops and gates, flash, pipeline stages, single-slope, charge-balance V/F,
// tracking and sigma-delta with a counter. Comparators, op-amps, switches and logic only.
const cat = 'Discrete data converters';
const OPT = { W: 13, H: 12, gap: 6 };
const G = (S, id, kind, col, row, nets, p = {}) => S.p(id, 'gate', col, row, 'r', nets, p, kind);
const SWI = (S, id, a, b, cp, col, row, ron = 10) => S.p(id, 'vswitch', col, row, 'r', [a, b, cp, 0], { von: 2.5, voff: 2.0, ron, roff: 1e12 });
const CMP = (S, id, col, row, nets, p = { tpd: 1e-7 }) => S.p(id, 'comparator', col, row, 'r', nets, p);
const SQ = (S, id, net, f, col, row) => S.V(id, 'vsquare', net, 0, { vlo: 0, vhi: 5, freq: f }, col, row);
const SUP = (S, col = 0, row = 0) => S.DC('VDD5', 'VCC', 5, col, row);
const word = (R, nets, t) => R.word(nets, t);
const B8 = ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];
const stairs = (levels, dt, t0 = 0) => { const p = []; levels.forEach((v, k) => { const t = t0 + k * dt; p.push([t, v]); p.push([t + dt - 1e-7, v]); }); return p; };
/** R-2R ladder (voltage mode): bits bn(i) through 2R into N<i>; output node N<bits-1> */
const ladder = (S, o = {}) => {
  const { r = 100e3, bits = 8, col = 3, row = 0, bn = (i) => 'B' + i, node = 'N', rp = 'R' } = o;
  for (let i = 0; i < bits; i++) { S.R(rp + 'L' + i, bn(i), node + i, 2 * r, col + i * 0.7, row + (i % 2) * 1.6, 'h'); if (i) S.R(rp + 'S' + i, node + (i - 1), node + i, r, col + i * 0.7, row + 3.4 + (i % 2) * 1.2, 'h'); }
  S.R(rp + 'T', node + 0, 0, 2 * r, col - 0.8, row + 3, 'v');
};
const c4040 = (clk, rst) => [null, 'B5', 'B4', 'B6', 'B3', 'B2', 'B1', 0, 'B0', clk, rst, null, 'B7', null, null, 'VCC'];

export default function (def) {
  // ---------------------------------------------------------------------------------------------------- SAR
  def({ slug: 'sar-adc-4bit-flip-flops-and-gates', category: cat, name: '4-bit SAR ADC built from D flip-flops, gates, an R-2R DAC and a comparator',
    description: 'No controller chip: a four-stage shift register passes a single 1 down the line (the sequencer) and four more flip-flops hold the trial bits. In each clock the bit under test is kept if the comparator says the input is above the DAC voltage and cleared otherwise, and the next bit is set; four clocks give four bits. The R-2R ladder makes the trial voltage. Inputs of 3.1, 0.7, 4.8, 2.3, 3.9 and 1.6 V give codes 9, 2, 15, 7, 12 and 5.',
    sim: { dt: 5e-7, speed: 4e-4, vRange: 5, simulate: { stop: 4.8e-3, maxStep: 1e-6 } } }, c => {
    const S = hsch(c, { ...OPT, gap: 9, labels: ['VCC', 'CLK', 'START', 'NSTART', 'CMP', 'S3', 'S2', 'S1', 'S0', 'B0', 'B1', 'B2', 'B3', 'VIN'], fit: ['Trial bits'] }, { 'Sequencer': [/^SQ\d/, 'IS'], 'Trial bits': [/^[AHO]\d$/, /^BF\d/], 'DAC and comparator': [/^R[LST]\d?$/, 'U1'] });
    SQ(S, 'VCLK', 'CLK', 1e4, 0, 0); SUP(S, 0, 1.4);
    S.V('VST', 'vpulse', 'START', 0, { v1: 0, v2: 5, delay: 2e-5, width: 1e-4, period: 8e-4, rise: 1e-8, fall: 1e-8 }, 0, 2.8);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([3.1, 0.7, 4.8, 2.3, 3.9, 1.6], 8e-4) }, 0, 4.2);
    G(S, 'IS', 'inv', 1.8, 2.8, ['START', 'NSTART']);
    const seq = ['START', 'S3', 'S2', 'S1'];
    for (let k = 0; k < 4; k++) S.p('SQ' + k, 'dff', 2.0 + k * 1.2, -2.0, 'r', [seq[k], 'CLK', 'S' + (3 - k), 'NS' + (3 - k)], { tpd: 1e-8 });
    for (let i = 3; i >= 0; i--) {
      const row = -0.4 + (3 - i) * 1.5, up = i === 3 ? 'START' : 'S' + (i + 1);
      G(S, 'A' + i, 'and2', 2.0, row, ['S' + i, 'CMP', 'TA' + i]);
      G(S, 'H' + i, 'and3', 3.4, row, ['NS' + i, 'B' + i, 'NSTART', 'TH' + i]);
      G(S, 'O' + i, 'or3', 4.8, row, ['TA' + i, 'TH' + i, up, 'D' + i]);
      S.p('BF' + i, 'dff', 6.2, row, 'r', ['D' + i, 'CLK', 'B' + i, 'NB' + i], { tpd: 1e-8 });
    }
    ladder(S, { r: 10e3, bits: 4, col: 8.0, row: -1.2 });
    CMP(S, 'U1', 11.4, 1.0, ['VIN', 'N3', 'CMP', 'VCC', 0]);
    S.v('VIN', 'VIN').v('VDAC', 'N3').v('CMP', 'CMP').v('B3', 'B3').v('B2', 'B2').v('B1', 'B1').v('B0', 'B0').v('START', 'START');
    S.note('S3..S0 is the one-hot sequencer; D(i) = S(i) AND CMP, or B(i) held, or S(i+1) (set the next trial bit). START clears the register.',
      'Conversion of each input takes START plus 4 clocks (about 0.5 ms); the result B3..B0 is valid until the next START.');
  });

  def({ slug: 'sar-adc-8bit-controller-and-r2r-dac', category: cat, name: '8-bit SAR ADC: logic controller, discrete R-2R DAC and comparator',
    description: 'An 8-bit successive-approximation converter at 5 V full scale (19.5 mV per code): a clocked logic controller tries bit 7 first, the discrete R-2R ladder (100 k / 200 k) turns the trial code into a voltage, a comparator tells whether the input is above it, and the controller keeps or drops the bit; eight comparisons per conversion. The input steps 1.30, 3.72, 0.40 and 4.99 V and the result register shows codes 66, 190, 20 and 255.',
    sim: { dt: 2e-7, speed: 1.6e-4, vRange: 5, simulate: { stop: 8e-4, maxStep: 5e-7 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CMP', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', ...B8] });
    SUP(S, 0, 0); S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([1.3, 3.72, 0.4, 4.99], 2e-4) }, 0, 1.4);
    const code = `fn init(s) { s.n = 0; s.code = 0; s.res = 0; }
fn step(s, t, ain) {
  let c = ain[0] > 2.5;
  if s.n == 0 { s.code = 128; }
  else if s.n <= 8 {
    let bit = 128 >> (s.n - 1);
    if !c { s.code -= bit; }
    if s.n < 8 { s.code += bit >> 1; } else { s.res = s.code; }
  }
  s.n = (s.n + 1) % 10;
  for i in 0..8 { dout(i, ((s.code >> i) & 1) == 1); dout(8 + i, ((s.res >> i) & 1) == 1); }
}`;
    S.p('U2', 'ctrl', 2.0, 0.6, 'r', ['CMP', ...B8, 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 0], { inputs: 1, outputs: 16, fs: 200000, vhi: 5, vref: 5, code });
    ladder(S, { col: 5.0, row: -1.6 });
    CMP(S, 'U1', 11.4, 1.0, ['VIN', 'N7', 'CMP', 'VCC', 0]);
    S.v('VIN', 'VIN').v('VDAC', 'N7').v('CMP', 'CMP').v('R7', 'R7').v('R0', 'R0');
    S.note('Controller outputs: trial code B7..B0 (to the ladder) and result register R7..R0 (updated after the eighth comparison).',
      'A conversion takes 10 clocks of 200 kHz (50 us). The result for VIN = 1.30 V is floor(1.30 / 5 x 256) = 66.');
  });

  // ---------------------------------------------------------------------------------------------------- flash
  def({ slug: 'flash-adc-4bit-15-comparators-gate-encoder', category: cat, name: '4-bit flash ADC: 15 comparators and a thermometer-to-binary gate encoder',
    description: 'Sixteen equal resistors make fifteen references (k/16 of 5 V), fifteen comparators compare the input with all of them at once, and gates convert the thermometer code T1..T15 into four bits (B3 = T8, B2 = T4·NOT T8 + T12, and so on): one clock-free conversion, 2^N - 1 comparators. The input is a staircase through the middle of each of the 16 code bins and the output counts 0 to 15.',
    sim: { dt: 1e-5, speed: 8e-4, vRange: 5, simulate: { stop: 8.5e-3, maxStep: 2e-5 } } }, c => {
    // four slices of up to four comparators with their ladder resistors, and the encoder, as sheets
    const slice = (a, b) => [...Array.from({ length: b - a + 2 }, (_, i) => 'RL' + (a - 1 + i)), ...Array.from({ length: b - a + 1 }, (_, i) => 'C' + (a + i))];
    const S = hsch(c, { ...OPT, labels: ['VCC', 'VREF', 'B0', 'B1', 'B2', 'B3', ...Array.from({ length: 15 }, (_, i) => 'T' + (i + 1))],
      fit: ['Encoder, inverters and B3 to B1', 'Encoder, B0'],
      // ladder and comparators of one slice side by side, the highest tap on top
      place: (id, col, row, g) => { const m = /^(RL|C)(\d+)$/.exec(id); if (!m) return null; const k = +m[2]; return m[1] === 'C' ? [3.6, -k * 0.4] : [2.0, -k * 0.4 - 0.15]; } },
      { 'Ladder and comparators 1-4': slice(1, 4).filter(i => i !== 'RL4'), 'Ladder and comparators 5-8': slice(5, 8).filter(i => i !== 'RL8'), 'Ladder and comparators 9-12': slice(9, 12).filter(i => i !== 'RL12'), 'Ladder and comparators 13-15': slice(13, 15).filter(i => i !== 'RL15').concat(['RL15']), 'Encoder, inverters and B3 to B1': [/^N\d/, /^[XOY]\d/, 'BF'], 'Encoder, B0': [/^Z\d/, 'O0'] });
    SUP(S, 0, 0); S.DC('VR', 'VREF', 5, 0, 1.4);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs(Array.from({ length: 16 }, (_, k) => (k + 0.5) * 5 / 16), 5e-4) }, 0, 2.8);
    for (let k = 0; k < 16; k++) S.R('RL' + k, k === 15 ? 'VREF' : 'V' + (k + 1), k === 0 ? 0 : 'V' + k, 1000, 2.0, 5.4 - k * 0.7, 'v');
    for (let k = 1; k <= 15; k++) CMP(S, 'C' + k, 3.6, -3.6 + k * 1.1, ['VIN', 'V' + k, 'T' + k, 'VCC', 0]);
    for (let k = 2; k <= 14; k += 2) G(S, 'N' + k, 'inv', 6.2, -3.0 + k * 0.55, ['T' + k, 'NT' + k]);
    G(S, 'X2', 'and2', 7.8, -2.2, ['T4', 'NT8', 'P2']); G(S, 'O2', 'or2', 9.2, -2.2, ['P2', 'T12', 'B2']);
    G(S, 'Y1', 'and2', 7.8, -0.6, ['T2', 'NT4', 'P1A']); G(S, 'Y2', 'and2', 7.8, 0.6, ['T6', 'NT8', 'P1B']); G(S, 'Y3', 'and2', 7.8, 1.8, ['T10', 'NT12', 'P1C']); G(S, 'O1', 'or4', 9.2, 0.6, ['P1A', 'P1B', 'P1C', 'T14', 'B1']);
    const odd = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14]];
    odd.forEach(([a, b], i) => G(S, 'Z' + a, 'and2', 7.8, 3.4 + i * 1.2, ['T' + a, 'NT' + b, 'Q' + a]));
    G(S, 'O0', 'or8', 9.6, 6.0, ['Q1', 'Q3', 'Q5', 'Q7', 'Q9', 'Q11', 'Q13', 'T15', 'B0']);
    G(S, 'BF', 'buf', 9.2, -3.6, ['T8', 'B3']);
    S.v('VIN', 'VIN').v('B3', 'B3').v('B2', 'B2').v('B1', 'B1').v('B0', 'B0');
    S.note('The thermometer code T1..T15 turns on from the bottom as VIN rises. B3..B0 is the number of comparators that are on.');
  });

  def({ slug: 'flash-adc-2bit-three-comparators', category: cat, name: '2-bit flash ADC: three comparators and three gates',
    description: 'The smallest flash converter: three comparators against 1.25, 2.5 and 3.75 V (four 1 kΩ resistors from 5 V) give a 3-bit thermometer code, and B1 = T2, B0 = T1·NOT T2 + T3 turn it into two bits. Compare with the 4-bit version: every extra bit doubles the comparator count. The input steps through the middle of each of the four bins.',
    sim: { dt: 1e-5, speed: 4e-4, vRange: 5, simulate: { stop: 2.5e-3, maxStep: 2e-5 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'VREF'] });
    SUP(S, 0, 0); S.DC('VR', 'VREF', 5, 0, 1.4);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([0.625, 1.875, 3.125, 4.375], 5e-4) }, 0, 2.8);
    S.R('R3', 'VREF', 'V3', 1000, 2.0, -0.6, 'v'); S.R('R2', 'V3', 'V2', 1000, 2.0, 0.8, 'v'); S.R('R1', 'V2', 'V1', 1000, 2.0, 2.2, 'v'); S.R('R0', 'V1', 0, 1000, 2.0, 3.6, 'v');
    CMP(S, 'C3', 3.8, -1.0, ['VIN', 'V3', 'T3', 'VCC', 0]); CMP(S, 'C2', 3.8, 0.8, ['VIN', 'V2', 'T2', 'VCC', 0]); CMP(S, 'C1', 3.8, 2.6, ['VIN', 'V1', 'T1', 'VCC', 0]);
    G(S, 'N2', 'inv', 6.0, 1.2, ['T2', 'NT2']); G(S, 'A1', 'and2', 7.4, 1.8, ['T1', 'NT2', 'P']); G(S, 'O0', 'or2', 8.8, 1.8, ['P', 'T3', 'B0']); G(S, 'BF', 'buf', 7.4, 0.2, ['T2', 'B1']);
    S.v('VIN', 'VIN').v('B1', 'B1').v('B0', 'B0').v('T1', 'T1').v('T2', 'T2').v('T3', 'T3');
    S.note('Code 0..3 for VIN in 0-1.25, 1.25-2.5, 2.5-3.75, 3.75-5 V; the input sits at 0.625, 1.875, 3.125, 4.375 V in turn.');
  });

  // ---------------------------------------------------------------------------------------------------- pipeline
  def({ slug: 'pipeline-adc-three-1p5bit-stages', category: cat, name: 'Pipeline-style ADC: three 1.5-bit stages with residue amplifiers',
    description: 'Each stage has two comparators (thresholds at ±0.25 V of a 1 V reference), switches that choose -Vref, 0 (two series switches, closed when both comparators are low) or +Vref, and an op-amp that outputs the residue 2·Vin - d·Vref. The residue goes to the next stage, so each stage resolves one more bit with three decisions, and the word 4·d1 + 2·d2 + d3 (each d = -1, 0 or +1) approximates Vin to within Vref / 8. The input steps through eight values between -0.9 V and +0.9 V (sample-and-holds between stages are omitted: the input is DC).',
    sim: { dt: 1e-5, speed: 4e-4, vRange: 2, simulate: { stop: 4e-3, maxStep: 2e-5 } } }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'VEE', 'THP', 'THN', 'VRP', 'VRN'], topGrid: 4, fit: true }, Object.fromEntries([1, 2, 3].map(k => ['Stage ' + k, [new RegExp('^(CP|CN|SP|SN|ZA|ZB|RG|RH|UA)' + k + '$')]])));
    S.DC('VP', 'VCC', 5, 0, 0); S.V('VM', 'vdc', 0, 'VEE', { v: 5 }, 0, 1.4);
    S.DC('T1', 'THP', 0.25, 0, 2.8); S.V('T2', 'vdc', 0, 'THN', { v: 0.25 }, 0, 4.2); S.DC('RF1', 'VRP', 1, 0, 5.6); S.V('RF2', 'vdc', 0, 'VRN', { v: 1 }, 0, 7.0);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([-0.9, -0.55, -0.3, -0.1, 0.1, 0.3, 0.55, 0.9], 5e-4) }, 0, 8.4);
    for (let k = 1; k <= 3; k++) {
      const vin = k === 1 ? 'VIN' : 'RES' + (k - 1), col = 2.0 + (k - 1) * 4.6;
      S.p('CP' + k, 'comparator', col, -1.4, 'r', [vin, 'THP', 'DP' + k, 'VCC', 'VEE'], { tpd: 1e-7 });
      S.p('CN' + k, 'comparator', col, 1.4, 'r', ['THN', vin, 'DN' + k, 'VCC', 'VEE'], { tpd: 1e-7 });
      S.p('SP' + k, 'vswitch', col + 1.6, 3.4, 'r', ['VRP', 'X' + k, 'DP' + k, 'VEE'], { von: 2.5, voff: 2.0, ron: 10, roff: 1e12 });
      S.p('SN' + k, 'vswitch', col + 1.6, 5.0, 'r', ['VRN', 'X' + k, 'DN' + k, 'VEE'], { von: 2.5, voff: 2.0, ron: 10, roff: 1e12 });
      S.p('ZA' + k, 'vswitch', col - 0.2, 4.2, 'r', ['X' + k, 'MZ' + k, 'VCC', 'DP' + k], { von: 2.5, voff: 2.0, ron: 10, roff: 1e12 });
      S.p('ZB' + k, 'vswitch', col - 0.2, 5.4, 'r', ['MZ' + k, 0, 'VCC', 'DN' + k], { von: 2.5, voff: 2.0, ron: 10, roff: 1e12 });
      S.R('RG' + k, 'X' + k, 'G' + k, 10000, col + 0.2, 6.6); S.R('RH' + k, 'G' + k, 'RES' + k, 10000, col + 1.8, 8.0);
      S.p('UA' + k, 'opamp', col + 1.6, 6.4, 'r', [vin, 'G' + k, 'RES' + k], OP, '3pin');
    }
    S.v('VIN', 'VIN').v('RES1', 'RES1').v('RES2', 'RES2').v('RES3', 'RES3');
    ['DP1', 'DN1', 'DP2', 'DN2', 'DP3', 'DN3'].forEach(n => S.v(n, n));
    S.note('d = +1 when DP is high (VIN > +0.25 V), -1 when DN is high (VIN < -0.25 V), else 0. Residue RES = 2 x VIN - d x 1 V.',
      'Estimate = (4 d1 + 2 d2 + d3) / 8 volts: for VIN = 0.55 V, d1 = 1, RES1 = 0.1, d2 = 0, RES2 = 0.2, d3 = 0: estimate 0.5 V.');
  });

  // ---------------------------------------------------------------------------------------------------- slope / counting
  def({ slug: 'single-slope-adc-integrator-ramp-counter', category: cat, name: 'Single-slope ADC: op-amp integrator ramp, comparator and counter',
    description: 'A -1 V reference into 10 kΩ and 100 nF makes a linear ramp of exactly 1 V per millisecond; a comparator stops the clock gate when the ramp passes the input, so a CD4040 counter running at 20 kHz holds 20 counts per volt. The ramp and the counter restart every 6 ms. Inputs of 1.30, 3.70, 0.40 and 4.90 V give counts of 26, 74, 8 and 98, each within one count. Accuracy depends on R, C and the clock, which dual-slope converters cancel.',
    sim: { dt: 1e-6, speed: 1.2e-3, vRange: 6, simulate: { stop: 2.4e-2, maxStep: 2e-6 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK', 'CLR', ...B8] });
    SUP(S, 0, 0); S.DC('VR', 'VR', -1, 0, 1.4); SQ(S, 'VCLK', 'CLK', 2e4, 0, 2.8);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([1.3, 3.7, 0.4, 4.9], 6e-3) }, 0, 4.2);
    S.V('VCL', 'vpulse', 'CLR', 0, { v1: 0, v2: 5, delay: 0, width: 2e-4, period: 6e-3, rise: 1e-8, fall: 1e-8 }, 0, 5.6);
    S.R('R1', 'VR', 'N', 10000, 2.0, -1.4);
    S.p('U1', 'opamp', 3.6, -0.2, 'r', [0, 'N', 'RAMP'], OP, '3pin');
    S.C('C1', 'N', 'RAMP', 100e-9, 3.6, -2.4, 'h', { ic: 0 }); SWI(S, 'SR', 'N', 'RAMP', 'CLR', 3.6, -4.2);
    CMP(S, 'U2', 5.6, 0.6, ['RAMP', 'VIN', 'CMP', 'VCC', 0]);
    G(S, 'NC', 'inv', 7.2, 0.6, ['CMP', 'NCMP']); G(S, 'AG', 'and2', 8.4, 0.6, ['CLK', 'NCMP', 'CKG']);
    S.p('U3', 'logic', 9.8, 0.4, 'r', c4040('CKG', 'CLR'), {}, '4040');
    S.v('VIN', 'VIN').v('V ramp', 'RAMP').v('CMP', 'CMP').v('B0', 'B0').v('B1', 'B1').v('B2', 'B2').v('B3', 'B3').v('B4', 'B4').v('B5', 'B5').v('B6', 'B6').v('B7', 'B7');
    S.note('RAMP rises 1 V per ms after the 0.2 ms clear pulse. The counter counts 20 kHz clocks until RAMP passes VIN: N = 20 x VIN.');
  });

  def({ slug: 'charge-balance-voltage-to-frequency-converter', category: cat, name: 'Charge-balancing voltage-to-frequency converter (integrator, comparator and one-shot)',
    description: 'The input current Vin / 100 k charges an op-amp integrator; each time its output falls through zero a comparator fires a 74HC123 one-shot that pulls a fixed charge out of the integrator through a switch from -5 V. In balance Iin = f × Iref × tw, so the output frequency is exactly proportional to Vin: 9.5 kHz per volt with the 21 µs pulse of this one-shot (1, 2 and 3 V give 9.5, 19.0 and 28.6 kHz), a converter whose accuracy comes from the pulse width and reference alone. Counting the pulses gives an ADC.',
    sim: { dt: 2e-7, speed: 1e-3, vRange: 6, simulate: { stop: 1.5e-2, maxStep: 5e-7 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'TRIG', 'QM', 'VN5'] });
    SUP(S, 0, 0); S.V('VN', 'vdc', 0, 'VN5', { v: 5 }, 0, 1.4);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([1, 2, 3], 5e-3) }, 0, 2.8);
    S.R('R1', 'VIN', 'N', 100000, 2.0, -1.2);
    S.p('U1', 'opamp', 3.6, -0.2, 'r', [0, 'N', 'OUT'], OP, '3pin'); S.C('C1', 'N', 'OUT', 1e-9, 3.6, -2.4, 'h', { ic: 0 });
    CMP(S, 'U2', 5.6, 0.6, [0, 'OUT', 'TRIG', 'VCC', 0]);
    S.p('U3', 'logic', 8.0, 0.4, 'r', [0, 'TRIG', 'VCC', 'NQM', null, null, null, 0, 'VCC', 0, 0, null, 'QM', 'CX', 'RX', 'VCC'], {}, '123');
    S.R('RT', 'VCC', 'RX', 4400, 10.0, -1.4, 'v'); S.C('CT', 'RX', 'CX', 10e-9, 10.0, 0.6, 'v');
    S.p('S1', 'vswitch', 11.4, 0.6, 'r', ['VN5', 'M', 'QM', 0], { von: 3.5, voff: 3.0, ron: 10, roff: 1e12 }); S.R('R2', 'M', 'N', 100000, 11.4, -1.4);
    S.v('VIN', 'VIN').v('V out', 'OUT').v('TRIG', 'TRIG').v('QM', 'QM');
    S.note('Each pulse of QM (about 20 us) removes 50 uA x 20 us = 1 nC from the integrator. f = (Vin / 100k) / (50 uA x tw).',
      'Vin steps 1 V, 2 V, 3 V every 5 ms; the pulse rate follows 9.5 kHz, 19.0 kHz, 28.6 kHz.');
  });

  // ---------------------------------------------------------------------------------------------------- tracking
  def({ slug: 'tracking-adc-up-down-counter', category: cat, name: 'Tracking ADC: up / down counter, R-2R DAC and comparator following a sine',
    description: 'There is no search at all: the comparator drives an up/down counter, the counter drives the R-2R DAC and the DAC output is compared with the input again, so the code always steps one count toward the input every clock (500 kHz) and the DAC voltage chases the 500 Hz, 4 V peak-to-peak sine within two least significant bits. It is fast for slowly moving signals but cannot slew faster than one LSB per clock (9.8 V/ms here).',
    sim: { dt: 2e-7, speed: 4e-4, vRange: 5, simulate: { stop: 4e-3, maxStep: 5e-7 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CMP', ...B8] });
    SUP(S, 0, 0); S.V('VIN', 'vsin', 'VIN', 0, { amp: 2, freq: 500, offset: 2.5 }, 0, 1.4);
    const code = `fn init(s) { s.code = 128; }
fn step(s, t, ain) {
  let c = ain[0] > 2.5;
  if c { if s.code < 255 { s.code += 1; } } else { if s.code > 0 { s.code -= 1; } }
  for i in 0..8 { dout(i, ((s.code >> i) & 1) == 1); }
}`;
    S.p('U2', 'ctrl', 2.0, 0.6, 'r', ['CMP', ...B8, 0], { inputs: 1, outputs: 8, fs: 500000, vhi: 5, vref: 5, code });
    ladder(S, { col: 5.0, row: -1.6 });
    CMP(S, 'U1', 11.4, 1.0, ['VIN', 'N7', 'CMP', 'VCC', 0]);
    S.v('VIN', 'VIN').v('VDAC', 'N7').v('CMP', 'CMP').v('B7', 'B7').v('B0', 'B0');
    S.note('The counter code (B7..B0) is the conversion result at every moment. V DAC follows VIN with a one-count dither around it.');
  });

  // ---------------------------------------------------------------------------------------------------- sigma-delta
  def({ slug: 'sigma-delta-adc-counter-decimator', category: cat, name: 'First-order sigma-delta ADC with a counter as the decimation filter',
    description: 'An op-amp integrator, a comparator and a flip-flop clocked at 256 kHz turn the input into a 1-bit stream whose density of zeros is Vin / 5 V. A CD4040 counter, cleared every 256 clocks (1 ms), counts the zeros and so averages (decimates) the stream into an 8-bit word: 1.0, 2.5 and 4.0 V give about 51, 128 and 205. The count of a window is the digital output; the whole converter is one integrator, one comparator, one flip-flop and a counter.',
    sim: { dt: 2e-7, speed: 2.4e-3, vRange: 5, simulate: { stop: 1.2e-2, maxStep: 5e-7 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK', 'NCLK', 'RST', 'BIT', 'BITN', 'CKG', ...B8] });
    SUP(S, 0, 0); S.DC('VM', 'VMID', 2.5, 0, 1.4); SQ(S, 'VCLK', 'CLK', 256e3, 0, 2.8);
    S.V('VIN', 'vpwl', 'VIN', 0, { points: stairs([1.0, 2.5, 4.0], 4e-3) }, 0, 4.2);
    S.V('VRS', 'vpulse', 'RST', 0, { v1: 0, v2: 5, delay: 0, width: 2e-6, period: 1e-3, rise: 1e-8, fall: 1e-8 }, 0, 5.6);
    S.R('R1', 'VIN', 'INM', 10000, 2.0, -1.2); S.R('R2', 'BIT', 'INM', 10000, 2.0, 0.8);
    S.p('U1', 'opamp', 3.6, -0.2, 'r', ['VMID', 'INM', 'INT'], OP, '3pin'); S.C('C1', 'INM', 'INT', 1e-9, 3.6, -2.4, 'h', { ic: 0 });
    CMP(S, 'U2', 5.6, 0.6, ['INT', 'VMID', 'CQ', 'VCC', 0]);
    S.p('FF', 'dff', 7.6, 0.6, 'r', ['CQ', 'CLK', 'BIT', 'BITN'], { tpd: 3e-8 });
    G(S, 'NK', 'inv', 7.6, -1.6, ['CLK', 'NCLK']); G(S, 'AG', 'and2', 9.4, -0.6, ['NCLK', 'BITN', 'CKG']);
    S.p('U3', 'logic', 11.0, 0.4, 'r', c4040('CKG', 'RST'), {}, '4040');
    S.v('VIN', 'VIN').v('V int', 'INT').v('BIT', 'BIT').v('B7', 'B7').v('B6', 'B6').v('B0', 'B0');
    S.note('Zeros of the bit stream are counted (gated with the inverted clock to avoid glitches); RST clears the counter every 1 ms.',
      'Read B7..B0 at the end of each 1 ms window: about 256 x Vin / 5 V.');
  });
}

export const checks = {
  'sar-adc-4bit-flip-flops-and-gates': R => [3.1, 0.7, 4.8, 2.3, 3.9, 1.6].flatMap((v, k) => { const want = Math.floor(v / 5 * 16), got = word(R, ['B0', 'B1', 'B2', 'B3'], 8e-4 * k + 7e-4); R.logs.push(`Vin ${v} V: code ${got} (expected ${want})`); return got === want ? [] : [`Vin ${v}: code ${got}, expected ${want}`]; }),
  'sar-adc-8bit-controller-and-r2r-dac': R => [1.3, 3.72, 0.4, 4.99].flatMap((v, k) => { const want = Math.floor(v / 5 * 256), got = word(R, ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'], 2e-4 * k + 1.9e-4); R.logs.push(`Vin ${v} V: code ${got} (expected ${want})`); return got === want ? [] : [`Vin ${v}: code ${got}, expected ${want}`]; }),
  'flash-adc-4bit-15-comparators-gate-encoder': R => Array.from({ length: 16 }, (_, k) => { const got = word(R, ['B0', 'B1', 'B2', 'B3'], 5e-4 * k + 4.5e-4); R.logs.push(`bin ${k}: code ${got}`); return got === k ? [] : [`bin ${k}: code ${got}`]; }).flat(),
  'flash-adc-2bit-three-comparators': R => Array.from({ length: 4 }, (_, k) => { const got = word(R, ['B0', 'B1'], 5e-4 * k + 4.5e-4); return got === k ? [] : [`bin ${k}: code ${got}`]; }).flat(),
  'pipeline-adc-three-1p5bit-stages': R => {
    const vin = [-0.9, -0.55, -0.3, -0.1, 0.1, 0.3, 0.55, 0.9], bad = []; let worst = 0;
    vin.forEach((v, k) => { const t = 5e-4 * k + 4.5e-4; const d = [1, 2, 3].map(s => (R.b('DP' + s, t, 0) - R.b('DN' + s, t, 0))); const D = 4 * d[0] + 2 * d[1] + d[2], x = D / 8; const r1 = 2 * v - d[0], r2 = 2 * r1 - d[1];
      if (Math.abs(R.v('RES1', t) - r1) > 0.01 || Math.abs(R.v('RES2', t) - r2) > 0.02) bad.push(`Vin ${v}: residues ${R.v('RES1', t).toFixed(3)}, ${R.v('RES2', t).toFixed(3)}, expected ${r1.toFixed(3)}, ${r2.toFixed(3)}`);
      worst = Math.max(worst, Math.abs(v - x)); if (Math.abs(v - x) > 0.126) bad.push(`Vin ${v}: estimate ${x}`); R.logs.push(`Vin ${v} V: d = ${d.join(',')}, estimate ${x.toFixed(3)} V`); });
    R.logs.push(`worst conversion error ${worst.toFixed(3)} V (limit 0.125 V)`); return bad.slice(0, 4);
  },
  'single-slope-adc-integrator-ramp-counter': R => [1.3, 3.7, 0.4, 4.9].flatMap((v, k) => { const got = word(R, B8, 6e-3 * k + 5.6e-3), want = 20 * v; R.logs.push(`Vin ${v} V: count ${got} (ideal ${want})`); return Math.abs(got - want) <= 1.5 ? [] : [`Vin ${v}: count ${got}, expected ${want}`]; }),
  'charge-balance-voltage-to-frequency-converter': R => {
    const bad = [], rises = R.edges('QM', 'rise', 2.5); if (rises.length < 20) return [`only ${rises.length} pulses`]; const _x = 0, falls = R.edges('QM', 'fall', 2.5); const tws = []; for (const r of rises) { const f = falls.find(x => x > r); if (f !== undefined) tws.push(f - r); } const tw = tws.reduce((a, b) => a + b, 0) / tws.length; const fs = [];
    [1, 2, 3].forEach((v, k) => { const f = R.freq('QM', 5e-3 * k + 1e-3, 5e-3 * (k + 1) - 1e-5, 2.5), want = (v / 100e3) / (50e-6 * tw); fs.push(f); R.logs.push(`Vin ${v} V: ${(f / 1e3).toFixed(3)} kHz (formula ${(want / 1e3).toFixed(3)} kHz with tw = ${(tw * 1e6).toFixed(2)} us)`); if (Math.abs(f / want - 1) > 0.03) bad.push(`Vin ${v}: f ${f}, formula ${want}`); });
    if (Math.abs(fs[1] / fs[0] - 2) > 0.06 || Math.abs(fs[2] / fs[0] - 3) > 0.09) bad.push(`not proportional: ${fs.join(', ')}`); return bad;
  },
  'tracking-adc-up-down-counter': R => { let worst = 0; const T = R.time; for (let i = 0; i < T.length; i++) { if (T[i] < 3e-4) continue; const e = Math.abs(R.v('VDAC', T[i]) - R.v('VIN', T[i])); if (e > worst) worst = e; } R.logs.push(`worst |V DAC - VIN| after acquisition: ${(worst * 1e3).toFixed(1)} mV (LSB 19.5 mV)`); return worst < 0.045 ? [] : [`tracking error ${worst}`]; },
  'sigma-delta-adc-counter-decimator': R => [1.0, 2.5, 4.0].flatMap((v, k) => { const got = word(R, B8, 4e-3 * k + 3.99e-3), want = 255 * v / 5; R.logs.push(`Vin ${v} V: count ${got} (ideal ${want.toFixed(1)})`); return Math.abs(got - want) <= 3 ? [] : [`Vin ${v}: count ${got}, expected ${want.toFixed(1)}`]; }),
};
