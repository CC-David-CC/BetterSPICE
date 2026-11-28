import { withLay } from './_lay.mjs';
import { sweep, halfAdder, fullAdder, mux2 } from './_blocks.mjs';
import { hsch } from './_hier.mjs';
import { OPT, SQ, G, LEDH, FA, probes as hprobes } from './_hgates.mjs';

// Combinational logic, part 2 (selectors, decoders, converters, ALU). See 30-comb-logic.mjs for the conventions.
const F = 1000;
const COL = ['red', 'green', 'yellow', 'blue', 'orange', 'white', 'red', 'green'];
const ms = (n, f = F) => ({ dt: 5e-6, speed: 0.5 / f, vRange: 5, simulate: { stop: n * 0.5 / f, maxStep: 1e-5 } });
const P = 0.5 / F;

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Combinational logic';

  def({ slug: 'mux-2to1-gates', category: cat, name: '2-to-1 multiplexer from gates',
    description: 'AND gates gate each data input with the select line (one through an inverter) and an OR gate merges them: Y = D1 when S is high, D0 when S is low. D0 and D1 are fast square waves of different frequency, S switches every 4 ms, so the output visibly changes source.',
    sim: { dt: 2e-6, speed: 4e-4, vRange: 5, simulate: { stop: 8e-3, maxStep: 5e-6 } } }, L => {
    L.vsq('VD0', 3, 4, 'D0', 2000); L.vsq('VD1', 9, 4, 'D1', 700); L.vsq('VS', 15, 4, 'S', 125);
    mux2(L, 'M', 24, 16, 'D0', 'D1', 'S', 'Y');
    L.ledh('DY', 50, 18, 'Y', 'green');
    ['D0', 'D1', 'S', 'Y'].forEach(n => L.probe(n, n));
  });

  def({ slug: 'mux-4to1', category: cat, name: '4-to-1 multiplexer',
    description: 'Two select lines S1 S0 count through 3, 2, 1, 0 (square-wave sources start high, so the code counts down) and pick one of four data inputs, here the fixed pattern D0..D3 = 1, 0, 1, 1. Four AND gates decode the selects and an OR gate merges them, so Y reads out the data word D3 D2 D1 D0 = 1, 1, 0, 1 one bit after another.',
    sim: ms(8) }, L => {
    sweep(L, ['S0', 'S1'], F, 3, 4, 6);
    L.supply(15, 4);
    L.gate('N0', 'inv', [22, 14], ['S0', 'NS0']);
    L.gate('N1', 'inv', [22, 19], ['S1', 'NS1']);
    const D = ['VCC', 'GND', 'VCC', 'VCC'];
    const sel = [['NS1', 'NS0'], ['NS1', 'S0'], ['S1', 'NS0'], ['S1', 'S0']];
    sel.forEach((s, i) => L.gate('A' + i, 'and3', [38, 13 + i * 7], [D[i], s[0], s[1], 'T' + i]));
    L.gate('O', 'or4', [52, 22], ['T0', 'T1', 'T2', 'T3', 'Y']);
    L.ledh('DY', 58, 22, 'Y', 'green');
    ['S0', 'S1', 'T0', 'T1', 'T2', 'T3', 'Y'].forEach(n => L.probe(n, n));
  });

  def({ slug: 'mux-8to1-74hc151', category: cat, name: '8-to-1 multiplexer (74HC151)',
    description: 'The 74HC151 passes one of eight data inputs to Y, selected by A, B, C. The data word is fixed at D7..D0 = 1011 0010 and the select lines count 7, 6, ... 0 (square-wave sources start high, so the code counts down), so Y plays the word back from D7 to D0, 1011 0010, bit by bit, with W as the complement.',
    sim: ms(16) }, L => {
    sweep(L, ['A', 'B', 'C'], F, 3, 4, 6);
    L.supply(21, 4);
    const D = [0, 1, 0, 0, 1, 1, 0, 1]; // D0..D7
    const n = { a: 'A', b: 'B', c: 'C', ng: 'GND', y: 'Y', nw: 'W', vcc: 'VCC', gnd: 'GND' };
    D.forEach((v, i) => { n['d' + i] = v ? 'VCC' : 'GND'; });
    L.logic('U1', '151', [34, 30], n);
    L.ledh('D1', 42, 29, 'Y', 'green'); L.ledh('D2', 42, 33, 'W', 'red');
    ['A', 'B', 'C', 'Y', 'W'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'demux-1to4-gates', category: cat, name: '1-to-4 demultiplexer',
    description: 'The data input DIN is steered to one of four outputs chosen by S1 S0: each output is an AND of DIN and a decoded select. Only the addressed output carries the 2 kHz data bursts, the others stay low.',
    sim: { dt: 2e-6, speed: 4e-4, vRange: 5, simulate: { stop: 8e-3, maxStep: 5e-6 } } }, L => {
    L.vsq('VD', 3, 4, 'DIN', 2000); L.vsq('VS0', 9, 4, 'S0', 250); L.vsq('VS1', 15, 4, 'S1', 125);
    L.gate('N0', 'inv', [22, 14], ['S0', 'NS0']);
    L.gate('N1', 'inv', [22, 19], ['S1', 'NS1']);
    const sel = [['NS1', 'NS0'], ['NS1', 'S0'], ['S1', 'NS0'], ['S1', 'S0']];
    sel.forEach((s, i) => { L.gate('A' + i, 'and3', [38, 13 + i * 7], ['DIN', s[0], s[1], 'Y' + i]); L.ledh('D' + i, 44, 13 + i * 7, 'Y' + i, COL[i]); });
    ['DIN', 'S0', 'S1', 'Y0', 'Y1', 'Y2', 'Y3'].forEach(n => L.probe(n, n));
  });

  def({ slug: 'decoder-3to8-74hc138', category: cat, name: '3-to-8 decoder (74HC138)',
    description: 'A, B, C count 7 down to 0 (square-wave sources start high) and the 74HC138 pulls exactly one of its eight active-low outputs low. The LEDs sit between VCC and the outputs, so the one lit LED walks along the row from Y7 to Y0 as the input code counts down. Enable pins G1, nG2A, nG2B are tied active.',
    sim: ms(16) }, L => {
    sweep(L, ['A', 'B', 'C'], F, 3, 4, 6);
    L.supply(21, 4);
    const n = { a: 'A', b: 'B', c: 'C', ng2a: 'GND', ng2b: 'GND', g1: 'VCC', vcc: 'VCC', gnd: 'GND' };
    for (let i = 0; i < 8; i++) n['ny' + i] = 'Y' + i;
    L.logic('U1', '138', [34, 24], n);
    for (let i = 0; i < 8; i++) L.ledl('D' + i, 46, 14 + i * 4, 'Y' + i, COL[i]);
    ['A', 'B', 'C', 'Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'priority-encoder-4to2', category: cat, name: '4-to-2 priority encoder',
    description: 'Four request lines I0..I3 are encoded into a 2-bit number, and the highest active request wins: A1 = I3 + I2, A0 = I3 + I1 and not I2. V flags that any request is active. All 16 request patterns run in turn.',
    sim: ms(16) }, L => {
    sweep(L, ['I0', 'I1', 'I2', 'I3'], F, 3, 4, 6);
    L.gate('O1', 'or2', [24, 14], ['I3', 'I2', 'A1']);
    L.gate('N2', 'inv', [24, 20], ['I2', 'NI2']);
    L.gate('T', 'and2', [36, 22], ['I1', 'NI2', 'T']);
    L.gate('O0', 'or2', [48, 22], ['I3', 'T', 'A0']);
    L.gate('OV', 'or4', [36, 32], ['I0', 'I1', 'I2', 'I3', 'V']);
    L.ledh('D1', 56, 14, 'A1', 'green'); L.ledh('D0', 56, 22, 'A0', 'yellow'); L.ledh('DV', 56, 32, 'V', 'red');
    ['I0', 'I1', 'I2', 'I3', 'A1', 'A0', 'V'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'bcd-to-7segment-4511', category: cat, name: 'BCD counter to 7-segment display (4511)',
    description: 'A 4-bit counter feeds a CD4511 BCD-to-seven-segment decoder that drives a common-cathode display through 330 Ω resistors. The digit counts 0 to 9. For counts 10 to 15 the 4511 blanks the display.',
    sim: { dt: 5e-6, speed: 2e-3, vRange: 5, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, L => {
    L.vsq('VCLK', 3, 4, 'CLK', 1000);
    L.supply(9, 4);
    L.sym('UC', 'counter4', [18, 18], 'r', {}, undefined, ['CLK', 'Q0', 'Q1', 'Q2', 'Q3']);
    L.logic('U1', '4511', [38, 18], { a: 'Q0', b: 'Q1', c: 'Q2', d: 'Q3', nlt: 'VCC', nbl: 'VCC', le: 'GND', vdd: 'VCC', vss: 'GND',
      a_2: 'SA', b_2: 'SB', c_2: 'SC', d_2: 'SD', e: 'SE', f: 'SF', g: 'SG' });
    const seg = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    ['e', 'd', 'c', 'b', 'a', 'g', 'f'].forEach((s, i) => L.two('R' + s, 'res', [46, 12 + 2 * i], 'r', 3, { r: 330 }, undefined, ['S' + s.toUpperCase(), 'L' + s.toUpperCase()]));
    const n = { dp: 'GND', com: 'GND' };
    seg.forEach(s => { n[s] = 'L' + s.toUpperCase(); });
    L.sym('DS', 'seg7', [62, 18], 'r', {}, 'cc', n);
    ['CLK', 'Q0', 'Q1', 'Q2', 'Q3', 'SA', 'SG'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'parity-generator-checker', category: cat, name: 'Even parity generator and checker',
    description: 'An XOR tree makes the parity bit P of three data bits so that D0 D1 D2 P always holds an even number of ones. A second XOR tree on the receiving side raises FLAG if the count is odd. ERR flips data bit D1 in transit during the first half of the run (the 125 Hz square wave VERR starts high, as every vsquare source does, D0 D1 D2 also start at 111 and count down): the checker flags every word while ERR is high.',
    sim: ms(16) }, L => {
    sweep(L, ['D0', 'D1', 'D2', 'ERR'], F, 3, 4, 6);
    L.gate('X1', 'xor2', [24, 14], ['D0', 'D1', 'X1']);
    L.gate('X2', 'xor2', [36, 14], ['X1', 'D2', 'P']);
    L.gate('XE', 'xor2', [24, 22], ['D1', 'ERR', 'D1R']);
    L.gate('C1', 'xor2', [36, 24], ['D0', 'D1R', 'C1']);
    L.gate('C2', 'xor2', [48, 24], ['C1', 'D2', 'C2']);
    L.gate('C3', 'xor2', [60, 24], ['C2', 'P', 'FLAG']);
    L.ledh('D1', 44, 14, 'P', 'green'); L.ledh('D2', 66, 24, 'FLAG', 'red');
    ['D0', 'D1', 'D2', 'P', 'ERR', 'FLAG'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'majority-voter', category: cat, name: 'Majority (2-of-3 voter) circuit',
    description: 'Y is high when at least two of A, B, C are high: Y = AB + BC + AC, three AND gates into an OR gate. The voter masks any single wrong input, the principle of triple modular redundancy.',
    sim: ms(8) }, L => {
    sweep(L, ['A', 'B', 'C'], F, 3, 4, 6);
    L.gate('G1', 'and2', [24, 14], ['A', 'B', 'T1']);
    L.gate('G2', 'and2', [24, 20], ['B', 'C', 'T2']);
    L.gate('G3', 'and2', [24, 26], ['A', 'C', 'T3']);
    L.gate('O', 'or3', [38, 20], ['T1', 'T2', 'T3', 'Y']);
    L.ledh('D1', 44, 20, 'Y', 'green');
    ['A', 'B', 'C', 'Y'].forEach(k => L.probe(k, k));
  });

  const grayBlock = (L, x, y) => { // B3..B0 -> G3..G0
    L.gate('GB', 'buf', [x, y], ['B3', 'G3']);
    for (let i = 2; i >= 0; i--) L.gate('GX' + i, 'xor2', [x, y + (3 - i) * 5], ['B' + (i + 1), 'B' + i, 'G' + i]);
  };

  def({ slug: 'binary-to-gray', category: cat, name: 'Binary to Gray code converter',
    description: 'Each Gray bit is the XOR of two neighbouring binary bits (G3 = B3, G2 = B3 xor B2, ...). A counter runs through binary 0 to 15 and the LEDs show how only one Gray bit changes from one count to the next.',
    sim: { dt: 5e-6, speed: 1e-3, vRange: 5, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, L => {
    L.vsq('VCLK', 3, 4, 'CLK', F);
    L.sym('UC', 'counter4', [14, 18], 'r', {}, undefined, ['CLK', 'B0', 'B1', 'B2', 'B3']);
    grayBlock(L, 30, 12);
    for (let i = 0; i < 4; i++) L.ledh('DG' + i, 38, 12 + (3 - i) * 5, 'G' + i, 'green');
    ['CLK', 'B0', 'B1', 'B2', 'B3', 'G0', 'G1', 'G2', 'G3'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'gray-to-binary', category: cat, name: 'Gray code to binary converter',
    description: 'A counter and a binary-to-Gray stage generate Gray code. The converter on the right undoes it with a chain of XORs: R3 = G3, R2 = R3 xor G2, R1 = R2 xor G1, R0 = R1 xor G0. The recovered binary word R follows the original counter.',
    sim: { dt: 5e-6, speed: 1e-3, vRange: 5, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, L => {
    L.vsq('VCLK', 3, 4, 'CLK', F);
    L.sym('UC', 'counter4', [14, 18], 'r', {}, undefined, ['CLK', 'B0', 'B1', 'B2', 'B3']);
    grayBlock(L, 30, 12);
    L.gate('RB', 'buf', [48, 12], ['G3', 'R3']);
    for (let i = 2; i >= 0; i--) L.gate('RX' + i, 'xor2', [48, 12 + (3 - i) * 5], ['R' + (i + 1), 'G' + i, 'R' + i]);
    for (let i = 0; i < 4; i++) L.ledh('DR' + i, 56, 12 + (3 - i) * 5, 'R' + i, 'green');
    ['CLK', 'B0', 'B1', 'B2', 'B3', 'G0', 'G1', 'G2', 'G3', 'R0', 'R1', 'R2', 'R3'].forEach(k => L.probe(k, k));
  });

  def0({ slug: 'alu-slice-1bit', category: cat, name: '1-bit ALU slice (AND, OR, XOR, ADD)',
    description: 'One arithmetic-logic slice: AND, OR, XOR and a full adder all see A and B, and a 4-to-1 selector driven by S1 S0 passes one result to F (00 AND, 01 OR, 10 XOR, 11 ADD with carry-in). Five inputs sweep all 32 combinations. COUT only matters in ADD mode.',
    sim: ms(32, 2000) }, c => {
    // the four operations and the adder on one sheet, the selector with its output LED on another
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: true }, { 'Logic and adder': ['GA', 'GO', 'GX', /^F/, 'DC', 'RDC'], 'Selector': ['N0', 'N1', /^M\d/, 'OF', 'DF', 'RDF'] });
    ['A', 'B', 'CIN', 'S0', 'S1'].forEach((n, k) => SQ(S, 'V' + n, n, 2000 / 2 ** k, 0, k * 0.9));
    G(S, 'GA', 'and2', 1.8, -1.4, ['A', 'B', 'RA']); G(S, 'GO', 'or2', 1.8, -0.2, ['A', 'B', 'RO']); G(S, 'GX', 'xor2', 1.8, 1.0, ['A', 'B', 'RX']);
    FA(S, 'F', 1.8, 2.4, 'A', 'B', 'CIN', 'RS', 'COUT');
    LEDH(S, 'DC', 5.6, 2.8, 'COUT', 'red');
    G(S, 'N0', 'inv', 4.6, -1.4, ['S0', 'NS0']); G(S, 'N1', 'inv', 4.6, -0.2, ['S1', 'NS1']);
    const sel = [['RA', 'NS1', 'NS0'], ['RO', 'NS1', 'S0'], ['RX', 'S1', 'NS0'], ['RS', 'S1', 'S0']];
    sel.forEach((q, i) => G(S, 'M' + i, 'and3', 6.0, -1.4 + i * 1.2, [...q, 'Z' + i]));
    G(S, 'OF', 'or4', 7.6, 0.4, ['Z0', 'Z1', 'Z2', 'Z3', 'F']);
    LEDH(S, 'DF', 9.0, 0.4, 'F', 'green');
    hprobes(S, 'A', 'B', 'CIN', 'S0', 'S1', 'F', 'COUT');
  });

  def({ slug: 'tri-state-bus', category: cat, name: 'Tri-state shared bus',
    description: 'Two tri-state buffers drive one wire. The select line enables one buffer at a time (the other is switched to high impedance), so the shared bus carries D1 while SEL is low and D2 while SEL is high. Never enable both at once: they would fight.',
    sim: { dt: 2e-6, speed: 4e-4, vRange: 5, simulate: { stop: 8e-3, maxStep: 5e-6 } } }, L => {
    L.vsq('VD1', 3, 4, 'D1', 4000); L.vsq('VD2', 9, 4, 'D2', 1000); L.vsq('VS', 15, 4, 'SEL', 125);
    L.gate('N', 'inv', [24, 14], ['SEL', 'NSEL']);
    L.gate('B1', 'tri_buf', [38, 22], ['D1', 'SEL', 'BUS']);
    L.gate('B2', 'tri_buf', [38, 30], ['D2', 'NSEL', 'BUS']);
    L.two('RP', 'res', [50, 22], 'd', 4, { r: 100000 }, undefined, ['BUS', 'GND']);
    L.ledh('DB', 56, 26, 'BUS', 'green');
    ['D1', 'D2', 'SEL', 'BUS'].forEach(k => L.probe(k, k));
  });

  def({ slug: 'multiplier-2x2', category: cat, name: '2-bit by 2-bit multiplier',
    description: 'A1A0 times B1B0 gives a 4-bit product P3..P0. Four AND gates form the partial products and two half adders add them up, exactly like long multiplication on paper. All 16 operand pairs run in turn.',
    sim: ms(16) }, L => {
    sweep(L, ['A0', 'A1', 'B0', 'B1'], F, 3, 4, 6);
    L.gate('M00', 'and2', [24, 14], ['A0', 'B0', 'P0']);
    L.gate('M10', 'and2', [24, 20], ['A1', 'B0', 'PP10']);
    L.gate('M01', 'and2', [24, 26], ['A0', 'B1', 'PP01']);
    L.gate('M11', 'and2', [24, 32], ['A1', 'B1', 'PP11']);
    halfAdder(L, 'H1', 40, 22, 'PP10', 'PP01', 'P1', 'C1');
    halfAdder(L, 'H2', 56, 30, 'PP11', 'C1', 'P2', 'P3');
    for (let i = 0; i < 4; i++) L.ledh('D' + i, 66, 14 + i * 5, 'P' + i, COL[i]);
    ['A0', 'A1', 'B0', 'B1', 'P0', 'P1', 'P2', 'P3'].forEach(k => L.probe(k, k));
  });
}

const w = (R, nets, t) => R.word(nets, t);
export const checks = {
  'mux-2to1-gates': R => R.each(25e-6, 300, t => { const s = R.b('S', t), y = R.b('Y', t); return y === (s ? R.b('D1', t) : R.b('D0', t)) ? undefined : `S=${s} Y=${y}`; }, { phase: 0.5, t0: 1e-4 }),
  'mux-4to1': R => R.truth(P, 8, ['S0', 'S1'], ([s0, s1]) => ({ Y: [1, 0, 1, 1][s0 + 2 * s1] })),
  'mux-8to1-74hc151': R => R.truth(P, 16, ['A', 'B', 'C'], ([a, b, c]) => { const y = [0, 1, 0, 0, 1, 1, 0, 1][a + 2 * b + 4 * c]; return { Y: y, W: 1 - y }; }),
  'demux-1to4-gates': R => R.each(25e-6, 300, t => {
    const s = R.b('S0', t) + 2 * R.b('S1', t), d = R.b('DIN', t);
    for (let i = 0; i < 4; i++) if (R.b('Y' + i, t) !== (i === s ? d : 0)) return `S=${s} DIN=${d} Y${i} wrong`;
  }, { phase: 0.5, t0: 1e-4 }),
  'decoder-3to8-74hc138': R => R.truth(P, 16, ['A', 'B', 'C'], ([a, b, c]) => { const v = a + 2 * b + 4 * c, o = {}; for (let i = 0; i < 8; i++) o['Y' + i] = +(i !== v); return o; }),
  'priority-encoder-4to2': R => R.truth(P, 16, ['I0', 'I1', 'I2', 'I3'], ([i0, i1, i2, i3]) => { const top = i3 ? 3 : i2 ? 2 : i1 ? 1 : 0; return { A1: top >> 1, A0: top & 1, V: +(i0 | i1 | i2 | i3) }; }),
  'bcd-to-7segment-4511': R => R.each(1 / F, 16, t => {
    const n = w(R, ['Q0', 'Q1', 'Q2', 'Q3'], t), seg = ['SA', 'SB', 'SC', 'SD', 'SE', 'SF', 'SG'].map(k => R.b(k, t)).join('');
    const tab = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '0011111', '1110000', '1111111', '1110011'];
    const want = n < 10 ? tab[n] : '0000000'; return seg === want ? undefined : `digit ${n}: segments ${seg}, expected ${want}`;
  }),
  'parity-generator-checker': R => R.truth(P, 16, ['D0', 'D1', 'D2', 'ERR'], ([d0, d1, d2, e]) => ({ P: d0 ^ d1 ^ d2, FLAG: e })),
  'majority-voter': R => R.truth(P, 8, ['A', 'B', 'C'], ([a, b, c]) => ({ Y: +(a + b + c >= 2) })),
  'binary-to-gray': R => R.each(1 / F, 16, t => { const b = w(R, ['B0', 'B1', 'B2', 'B3'], t), g = w(R, ['G0', 'G1', 'G2', 'G3'], t); return g === (b ^ (b >> 1)) ? undefined : `B=${b} G=${g}`; }),
  'gray-to-binary': R => R.each(1 / F, 16, t => { const b = w(R, ['B0', 'B1', 'B2', 'B3'], t), r = w(R, ['R0', 'R1', 'R2', 'R3'], t); return r === b ? undefined : `B=${b} R=${r}`; }),
  'alu-slice-1bit': R => R.truth(0.5 / 2000, 32, ['A', 'B', 'CIN', 'S0', 'S1'], ([a, b, c, s0, s1]) => {
    const op = s0 + 2 * s1; const f = [a & b, a | b, a ^ b, (a + b + c) & 1][op]; return { F: f, ...(op === 3 ? { COUT: +(a + b + c > 1) } : {}) };
  }),
  'tri-state-bus': R => R.each(25e-6, 300, t => { const s = R.b('SEL', t), y = R.b('BUS', t); return y === (s ? R.b('D2', t) : R.b('D1', t)) ? undefined : `SEL=${s} BUS=${y}`; }, { phase: 0.5, t0: 1e-4 }),
  'multiplier-2x2': R => R.truth(P, 16, ['A0', 'A1', 'B0', 'B1'], ([a0, a1, b0, b1]) => { const p = (a0 + 2 * a1) * (b0 + 2 * b1); return { P0: p & 1, P1: (p >> 1) & 1, P2: (p >> 2) & 1, P3: (p >> 3) & 1 }; }),
};
