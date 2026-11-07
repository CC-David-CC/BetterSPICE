import { sch, OP, D4148 } from './_an.mjs';
import { hsch } from './_hier.mjs';

// Discrete DACs (agent AN, 2026-11-04): ladders, strings, current steering, filtered PWM; logic from counters and gates.
const cat = 'Discrete data converters';
const OPT = { W: 13, H: 12, gap: 6 };
const G = (S, id, kind, col, row, nets, p = {}) => S.p(id, 'gate', col, row, 'r', nets, p, kind);
const SWI = (S, id, a, b, cp, col, row, ron = 10) => S.p(id, 'vswitch', col, row, 'r', [a, b, cp, 0], { von: 2.5, voff: 2.0, ron, roff: 1e12 });
const SQ = (S, id, net, f, col, row) => S.V(id, 'vsquare', net, 0, { vlo: 0, vhi: 5, freq: f }, col, row);
const SUP = (S, col = 0, row = 0) => S.DC('VDD5', 'VCC', 5, col, row);
const FOLLOW = (S, id, inp, out, col, row) => S.p(id, 'opamp', col, row, 'r', [inp, out, out], OP, '3pin');
const word = (R, nets, t) => R.word(nets, t);
/** 8-bit voltage-mode R-2R ladder: bits B0..B7 through 2R into nodes N0..N7, R between nodes, 2R termination at N0. Output node N7. */
const ladder = (S, o = {}) => {
  const { r = 100e3, bits = 8, col = 3, row = 0, msb2 = 1, pre = 'B', node = 'N', rp = 'R' } = o;
  const bn = (i) => (o.bitNets ? o.bitNets[i] : pre + i);
  for (let i = 0; i < bits; i++) {
    S.R(rp + 'L' + i, bn(i), node + i, 2 * r * (i === bits - 1 ? msb2 : 1), col + i * 0.7, row + (i % 2) * 1.6, 'h');
    if (i) S.R(rp + 'S' + i, node + (i - 1), node + i, r, col + i * 0.7, row + 3.4 + (i % 2) * 1.2, 'h');
  }
  S.R(rp + 'T', node + 0, 0, 2 * r, col - 0.8, row + 3, 'v');
};
/** Solves the ladder with 0 / 5 V drivers of output resistance rd (about 500 ohm for the CD4040, fitted to the engine's result): returns the voltage at the MSB node for `code`. */
const solveLadder = (code, bits, r, msb2 = 1, vh = 5, rd = 500) => {
  const n = bits, A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (let i = 0; i < n; i++) {
    const g = 1 / (2 * r * (i === n - 1 ? msb2 : 1) + rd); A[i][i] += g; A[i][n] += g * (((code >> i) & 1) ? vh : 0);
    if (i < n - 1) { A[i][i] += 1 / r; A[i][i + 1] -= 1 / r; A[i + 1][i + 1] += 1 / r; A[i + 1][i] -= 1 / r; }
  }
  A[0][0] += 1 / (2 * r);
  for (let c = 0; c < n; c++) { let p = c; for (let k = c + 1; k < n; k++) if (Math.abs(A[k][c]) > Math.abs(A[p][c])) p = k; [A[c], A[p]] = [A[p], A[c]]; for (let k = c + 1; k < n; k++) { const f = A[k][c] / A[c][c]; for (let j = c; j <= n; j++) A[k][j] -= f * A[c][j]; } }
  const x = new Array(n); for (let c = n - 1; c >= 0; c--) { let s = A[c][n]; for (let j = c + 1; j < n; j++) s -= A[c][j] * x[j]; x[c] = s / A[c][c]; }
  return x[n - 1];
};
/** 4040 pin list for 8 output bits B0..B7 (Q1..Q8), clock net clk, reset net rst */
const c4040 = (clk, rst) => [null, 'B5', 'B4', 'B6', 'B3', 'B2', 'B1', 0, 'B0', clk, rst, null, 'B7', null, null, 'VCC'];
const SIM8 = { dt: 1e-6, speed: 2.56e-3 / 12, vRange: 5, simulate: { stop: 2.6e-3, maxStep: 2e-6 } };

export default function (def) {
  def({ slug: 'r2r-dac-8bit-counter-ramp', category: cat, name: '8-bit R-2R ladder DAC driven by a counter, buffered output',
    description: 'Sixteen resistors of only two values (100 k and 200 k) turn the eight outputs of a CD4040 counter into 256 equally spaced voltages: every ladder node sees 2R to the left and 2R to the right, so each bit contributes half the weight of the one above it. A follower buffers the high-impedance ladder. The counter runs at 100 kHz, so the output is a 256-step staircase of 5/256 = 19.5 mV steps (as simulated, the step from 127 to 128 is 15.5 mV).',
    sim: SIM8 }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK', 'B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'] });
    SQ(S, 'VCLK', 'CLK', 1e5, 0, 0); SUP(S, 0, 1.4);
    S.p('U1', 'logic', 1.6, 0.6, 'r', c4040('CLK', 0), {}, '4040');
    ladder(S, { col: 3.4, row: -1.6 });
    FOLLOW(S, 'U2', 'N7', 'VOUT', 8.6, 0.8);
    S.v('VOUT', 'VOUT').v('B7', 'B7').v('B0', 'B0');
    S.note('R-2R ladder: R = 100 k, 2R = 200 k. VOUT = 5 V x code / 256, where code = B7..B0 from the counter.');
  });

  def({ slug: 'r2r-current-mode-dac-4bit-opamp', category: cat, name: '4-bit current-mode R-2R DAC with switches and a summing op-amp',
    description: 'The ladder is fed by a 3.2 V reference and its 2R legs are switched between ground and the virtual ground of an op-amp (both at 0 V), so the ladder voltages never move and no settling or glitch comes from the ladder itself. The leg currents are Vref/2R, /4R, /8R, /16R; the op-amp turns the sum into Vout = -3.2 V x code / 16: a 0.2 V step per count.',
    sim: { dt: 5e-6, speed: 8e-4, vRange: 5, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'CLK', 'VREF', 'Q0', 'Q1', 'Q2', 'Q3'], fit: true }, { 'R-2R ladder': ['RT', /^RL\d/, /^RS\d/, 'RTM'], 'Leg switches': [/^S[AB]\d/] });
    SQ(S, 'VCLK', 'CLK', 1000, 0, 0); SUP(S, 0, 1.4); S.DC('VR', 'VREF', 3.2, 0, 2.8);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'Q0', 'Q1', 'Q2', 'Q3']);
    for (let i = 0; i < 4; i++) G(S, 'IV' + i, 'inv', 3.2, -1.8 + i * 1.2, ['Q' + i, 'NQ' + i]);
    const r = 10e3;
    S.R('RT', 'N3', 'VREF', 1e-3, 5.0, -2.8);
    for (let i = 3; i >= 0; i--) {
      const row = -1.8 + (3 - i) * 1.4;
      S.R('RL' + i, 'N' + i, 'L' + i, 2 * r, 6.2, row, 'h');
      if (i) S.R('RS' + i, 'N' + i, 'N' + (i - 1), r, 5.4, row + 0.7, 'v');
      SWI(S, 'SA' + i, 'L' + i, 'VG', 'Q' + i, 7.8, row - 0.2); SWI(S, 'SB' + i, 'L' + i, 0, 'NQ' + i, 7.8, row + 0.7);
    }
    S.R('RTM', 'N0', 0, 2 * r, 4.4, 3.4, 'v');
    S.p('U1', 'opamp', 10.4, 0, 'r', [0, 'VG', 'VOUT'], OP, '3pin'); S.R('RF', 'VG', 'VOUT', r, 10.4, -2.2);
    S.v('VOUT', 'VOUT').v('Q3', 'Q3').v('Q0', 'Q0');
    S.note('Leg k carries Vref / (2R) / 2^(3-k) into the op-amp when bit k = 1 and into ground when 0. Vout = -Vref x code / 16.');
  });

  def({ slug: 'resistor-string-dac-3bit-decoder', category: cat, name: '3-bit resistor-string DAC with a decoder-selected switch tree',
    description: 'Eight equal resistors divide 5 V into eight steps and exactly one of eight analog switches connects the selected tap to the output; a 74HC138 decoder turns the 3-bit counter into the one-hot control. A string DAC is monotonic by construction (a higher code can never give a lower voltage) and needs only matched resistors; a follower buffers the tap. Output 0, 0.625, ... 4.375 V.',
    sim: { dt: 5e-6, speed: 6e-4, vRange: 5, simulate: { stop: 8e-3, maxStep: 1e-5 } } }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'CLK', 'VREF'], grid: { 'Resistor string': 4, 'Switch tree': 4 } }, { 'Resistor string': [/^RS\d/], 'Switch tree': [/^S\d/] });
    SQ(S, 'VCLK', 'CLK', 1000, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'C0', 'C1', 'C2', 'C3']);
    S.p('U1', 'logic', 3.4, 0.4, 'r', ['C0', 'C1', 'C2', 0, 0, 'VCC', 'Y7', 0, 'Y6', 'Y5', 'Y4', 'Y3', 'Y2', 'Y1', 'Y0', 'VCC'], {}, '138');
    for (let k = 0; k < 8; k++) S.R('RS' + k, k === 7 ? 'VREF' : 'T' + (k + 1), k === 0 ? 0 : 'T' + k, 10000, 5.6, -3.6 + (7 - k) * 0.9, 'v');
    S.DC('VR', 'VREF', 5, 0, 2.8);
    for (let k = 0; k < 8; k++) S.p('S' + k, 'vswitch', 7.2, -3.6 + k * 0.9, 'r', [k === 0 ? 0 : 'T' + k, 'TAP', 'VCC', 'Y' + k], { von: 2.5, voff: 2.0, ron: 10, roff: 1e12 });
    FOLLOW(S, 'U2', 'TAP', 'VOUT', 9.2, 0.4);
    S.v('VOUT', 'VOUT').v('V tap', 'TAP').v('C0', 'C0').v('C1', 'C1').v('C2', 'C2');
    S.note('The tap k is T0 = 0 V ... T7 = 4.375 V; switch k closes when decoder output Yk is low (control = VCC - Yk).');
  });

  def({ slug: 'pwm-dac-second-order-filter-ripple', category: cat, name: 'PWM DAC: first-order RC against a second-order Sallen-Key filter',
    description: 'A 20 kHz, 30 % duty PWM wave (0 or 5 V) is a digital 1.5 V in disguise. An RC low-pass at 1 kHz leaves visible ripple on it; a unity-gain Sallen-Key Butterworth stage with the same 1 kHz corner (C3 = C2 / 2 = 11.25 nF) takes the ripple down by an order of magnitude because it rolls off at 40 dB per decade, at the cost of a slightly longer settling time.',
    ac: ['VP', 100, 1e5], sim: { dt: 2e-6, speed: 4e-4, vRange: 5, simulate: { stop: 5e-3, maxStep: 4e-6 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['PWM'] });
    S.V('VP', 'vpulse', 'PWM', 0, { v1: 0, v2: 5, delay: 0, width: 15e-6, period: 50e-6, rise: 2e-8, fall: 2e-8 }, 0, 0);
    S.R('R1', 'PWM', 'RC', 15915, 1.6, -1.4); S.C('C1', 'RC', 0, 10e-9, 2.4, -0.4, 'v');
    S.R('R2', 'PWM', 'A', 10000, 1.6, 1.4); S.R('R3', 'A', 'B', 10000, 2.8, 1.4); S.C('C2', 'A', 'SK', 22.5e-9, 2.8, 0.2); S.C('C3', 'B', 0, 11.25e-9, 3.6, 2.8, 'v');
    FOLLOW(S, 'U1', 'B', 'SK', 4.6, 1.8);
    S.v('V pwm', 'PWM').v('V rc', 'RC').v('V sk', 'SK');
    S.note('Mean of both outputs = 5 V x 0.3 = 1.5 V. V rc shows the 20 kHz ripple, V sk almost none.');
  });

  def({ slug: 'current-steering-dac-4bit-binary-sources', category: cat, name: '4-bit current-steering DAC: binary-weighted current sources and switches',
    description: 'Current sources of 1, 2, 4 and 8 mA are steered by switches either into the output resistor or into an identical dump resistor, so the total current drawn from the sources never changes (the reason this architecture is the fastest and the cleanest for glitches). The output voltage is 0.1 V per count, the dump voltage is its complement, and their sum is a constant 1.5 V.',
    sim: { dt: 5e-6, speed: 8e-4, vRange: 2, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK', 'Q0', 'Q1', 'Q2', 'Q3'] });
    SQ(S, 'VCLK', 'CLK', 1000, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'Q0', 'Q1', 'Q2', 'Q3']);
    for (let i = 0; i < 4; i++) {
      G(S, 'IV' + i, 'inv', 3.2, -1.8 + i * 1.2, ['Q' + i, 'NQ' + i]);
      S.V('I' + i, 'idc', 'IS' + i, 0, { i: 1e-3 * 2 ** i }, 4.6, -1.6 + i * 1.4);
      SWI(S, 'SO' + i, 'IS' + i, 'OUT', 'Q' + i, 6.2, -1.8 + i * 1.4); SWI(S, 'SD' + i, 'IS' + i, 'DUMP', 'NQ' + i, 7.8, -1.8 + i * 1.4);
    }
    S.R('RO', 'OUT', 0, 100, 9.4, -0.4, 'v'); S.R('RD', 'DUMP', 0, 100, 10.2, -0.4, 'v');
    S.v('V out', 'OUT').v('V dump', 'DUMP').v('Q3', 'Q3').v('Q0', 'Q0');
    S.note('V out = 0.1 V x code and V dump = 1.5 V - V out: the source currents are only steered, never switched off.');
  });

  def({ slug: 'r2r-dac-8bit-msb-resistor-mismatch', category: cat, name: '8-bit R-2R DAC with a 0.5 % error in the MSB resistor (DNL at mid-scale)',
    description: 'The same ladder as the 8-bit counter DAC, but the 2R resistor of the most significant bit is 0.5 % too large (201 k instead of 200 k). The step at the major carry, from 127 (0111 1111) to 128 (1000 0000), shrinks from 19.5 mV to 3.1 mV: DNL = -0.84 LSB there (the 0.5 % alone would give -0.64 LSB; the CD4040 outputs have about 500 Ω each, which adds to the 2R legs but not to the ladder and accounts for the other -0.2 LSB), while the other steps stay within 0.1 LSB. With a 1 % error the step would be negative (DNL = -1.47 LSB, a non-monotonic DAC). Matching the MSB resistor is the whole difficulty of high-resolution ladders.',
    sim: SIM8 }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK', 'B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'] });
    SQ(S, 'VCLK', 'CLK', 1e5, 0, 0); SUP(S, 0, 1.4);
    S.p('U1', 'logic', 1.6, 0.6, 'r', c4040('CLK', 0), {}, '4040');
    ladder(S, { col: 3.4, row: -1.6, msb2: 1.005 });
    FOLLOW(S, 'U2', 'N7', 'VOUT', 8.6, 0.8);
    S.v('VOUT', 'VOUT').v('B7', 'B7').v('B0', 'B0');
    S.note('RL7 = 201 k instead of 200 k. Look at V out around the middle of the staircase: the 127 to 128 step is almost flat.');
  });

  def({ slug: 'dac-major-carry-glitch-skewed-msb', category: cat, name: 'DAC glitch at the major carry: a late MSB in a 4-bit R-2R DAC',
    description: 'When the code goes from 7 (0111) to 8 (1000) all four bits must change at once. If the MSB arrives 4.1 µs late (here an RC and a Schmitt buffer in its path), the DAC briefly sees 0000 and the output spikes from 2.2 V to 0 V and back before reaching 2.5 V. Current-steering and segmented DACs, and a deglitching sample-and-hold, exist to remove this glitch.',
    sim: { dt: 5e-7, speed: 1e-4, vRange: 5, simulate: { stop: 1.7e-3, maxStep: 1e-6 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK', 'B0', 'B1', 'B2', 'B3'] });
    SQ(S, 'VCLK', 'CLK', 1e4, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    S.R('RD', 'B3', 'DL', 10000, 3.2, -1.4); S.C('CD', 'DL', 0, 470e-12, 3.8, -0.2, 'v'); G(S, 'BD', 'buf_st', 4.6, -1.4, ['DL', 'B3D']);
    ladder(S, { col: 5.4, row: -1.2, bits: 4, r: 10e3, bitNets: ['B0', 'B1', 'B2', 'B3D'] });
    FOLLOW(S, 'U2', 'N3', 'VDAC', 9.6, 0.8);
    S.v('VDAC', 'VDAC').v('B3', 'B3').v('B3D', 'B3D');
    S.note('B3D is the MSB 3 us behind the other bits. At the 7 to 8 step V dac dips to about 0 V for those 3 us: the glitch.');
  });
}

/** DK: hand values. RC corner 1/(2 pi 15915 x 10 nF) = 1.000 kHz: -3.01 dB, 1/sqrt(1 + 20^2) = -26.0 dB at 20 kHz.
 *  Sallen-Key unity gain, R2 = R3 = 10 k, C2 = 22.5 nF, C3 = C2 / 2 = 11.25 nF: f0 = 1 / (2 pi R sqrt(C2 C3)) = 1.000 kHz, Q = sqrt(C2 / C3) / 2 = 0.707,
 *  so -3.01 dB at 1 kHz and 1/sqrt(1 + 20^4) = -52.0 dB at 20 kHz. */
export const acChecks = {
  'pwm-dac-second-order-filter-ripple': A => [...A.near('SK', 1000, -3.01, 0.15, 'Sallen-Key at 1 kHz'), ...A.near('SK', 20000, -52.04, 0.5, 'Sallen-Key at 20 kHz'), ...A.near('RC', 1000, -3.01, 0.15, 'RC at 1 kHz'), ...A.near('RC', 20000, -26.04, 0.3, 'RC at 20 kHz'), ...A.near('SK', 100, 0, 0.05, 'Sallen-Key pass band')],
};

export const checks = {
  'r2r-dac-8bit-counter-ramp': R => {
    const bad = []; let worst = 0, wc = 0;
    for (let k = 0; k < 256; k++) { const t = (k + 0.9) * 1e-5; const code = word(R, ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'], t); const v = R.v('VOUT', t), e = (v - 5 * code / 256) / (5 / 256); if (Math.abs(e) > Math.abs(worst)) { worst = e; wc = code; } if (Math.abs(e) > 0.5) bad.push(`code ${code}: ${v.toFixed(4)} V, error ${e.toFixed(2)} LSB`); const m = solveLadder(code, 8, 100e3, 1); if (Math.abs(v - m) > 0.0003) bad.push(`code ${code}: ${v.toFixed(5)} V, nodal solution ${m.toFixed(5)}`); }
    R.logs.push(`256 codes sampled, worst error ${worst.toFixed(3)} LSB at code ${wc}`); return bad.slice(0, 4);
  },
  'r2r-current-mode-dac-4bit-opamp': R => R.each(1e-3, 16, t => { const code = word(R, ['Q0', 'Q1', 'Q2', 'Q3'], t); const v = R.v('VOUT', t); return Math.abs(v + 0.2 * code) < 0.004 ? undefined : `code ${code}: ${v.toFixed(4)} V, expected ${(-0.2 * code).toFixed(2)}`; }),
  'resistor-string-dac-3bit-decoder': R => R.each(1e-3, 8, t => { const code = word(R, ['C0', 'C1', 'C2'], t); const v = R.v('VOUT', t); return Math.abs(v - 0.625 * code) < 0.01 ? undefined : `code ${code}: ${v.toFixed(4)} V, expected ${(0.625 * code).toFixed(3)}`; }),
  'pwm-dac-second-order-filter-ripple': R => {
    const a = R.win('RC', 3.5e-3, 5e-3), b = R.win('SK', 3.5e-3, 5e-3), rr = a.max - a.min, rs = b.max - b.min;
    R.logs.push(`ripple p-p: RC ${rr.toFixed(4)} V, Sallen-Key ${rs.toFixed(4)} V`);
    return [...(Math.abs(a.mean - 1.5) < 0.05 ? [] : [`RC mean ${a.mean}`]), ...(Math.abs(b.mean - 1.5) < 0.05 ? [] : [`SK mean ${b.mean}`]), ...(rs < rr / 8 ? [] : [`SK ripple ${rs} not 8 times below RC ripple ${rr}`])];
  },
  'current-steering-dac-4bit-binary-sources': R => R.each(1e-3, 16, t => { const code = word(R, ['Q0', 'Q1', 'Q2', 'Q3'], t); const v = R.v('OUT', t), d = R.v('DUMP', t); return Math.abs(v - 0.1 * code) < 0.003 && Math.abs(v + d - 1.5) < 0.003 ? undefined : `code ${code}: out ${v.toFixed(4)} dump ${d.toFixed(4)}`; }),
  'r2r-dac-8bit-msb-resistor-mismatch': R => {
    const bad = []; let dnl = null, worst = 0, wc = 0;
    for (let k = 0; k < 256; k++) { const t = (k + 0.9) * 1e-5; const code = word(R, ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'], t); const v = R.v('VOUT', t), want = solveLadder(code, 8, 100e3, 1.005); const e = v - want; if (Math.abs(e) > Math.abs(worst)) { worst = e; wc = code; } if (Math.abs(e) > 0.0003) bad.push(`code ${code}: ${v.toFixed(5)} V, nodal solution ${want.toFixed(5)} V`); if (code === 127) var v127 = v; if (code === 128) var v128 = v; }
    dnl = (v128 - v127) / (5 / 256) - 1; R.logs.push(`256 codes match the nodal solution (worst ${(worst * 1e3).toFixed(3)} mV at code ${wc}); DNL at 127 to 128 = ${dnl.toFixed(3)} LSB`);
    const dn0 = (solveLadder(128, 8, 100e3, 1.005) - solveLadder(127, 8, 100e3, 1.005)) / (5 / 256) - 1; R.logs.push(`nodal solution DNL ${dn0.toFixed(3)} LSB`); if (Math.abs(dnl - dn0) > 0.03) bad.push(`DNL at the major carry ${dnl.toFixed(3)} LSB, nodal solution ${dn0.toFixed(3)}`);
    return bad.slice(0, 4);
  },
  'dac-major-carry-glitch-skewed-msb': R => {
    const rises = R.edges('B3', 'rise', 2.5), bad = []; let n = 0;
    for (const t of rises) { if (t + 15e-6 > R.time[R.time.length - 1]) break; const w = R.win('VDAC', t, t + 8e-6); n++; if (!(w.min < 0.4)) bad.push(`no glitch at the 7 to 8 step at ${t}: min ${w.min.toFixed(3)} V`); const after = R.v('VDAC', t + 40e-6); if (Math.abs(after - 2.5) > 0.05) bad.push(`after the glitch ${after.toFixed(3)} V, expected 2.5`); }
    R.logs.push(`${n} major-carry transitions: glitch down to below 0.4 V each time`); if (!n) bad.push('no transitions'); return bad.slice(0, 4);
  },
};
