import { sch, OP } from './_an.mjs';
import { hsch } from './_hier.mjs';

// More gate-level circuits and two more converter circuits (agent AN, 2026-11-04).
const F = 1000, P = 0.5 / F;
const OPT = { W: 13, H: 12, gap: 6 };
const ms = (n, f = F) => ({ dt: 5e-6, speed: 0.5 / f, vRange: 5, simulate: { stop: n * 0.5 / f, maxStep: 1e-5 } });
const N = { vto: 1, kp: 0.02, lambda: 0.01 }, PP = { vto: -1, kp: 0.02, lambda: 0.01 };
const SQ = (S, id, net, f, col, row) => S.V(id, 'vsquare', net, 0, { vlo: 0, vhi: 5, freq: f }, col, row);
const SWEEP = (S, names, col = 0, row = 0) => names.forEach((n, k) => SQ(S, 'V' + n, n, F / 2 ** k, col, row + k * 0.9));
const SUP = (S, col = 0, row = 0) => S.DC('VDD5', 'VCC', 5, col, row);
const G = (S, id, kind, col, row, nets, p = {}) => S.p(id, 'gate', col, row, 'r', nets, p, kind);
const nm = (S, id, col, row, g, d, s) => S.p(id, 'nmos', col, row, 'r', [d, g, s], N);
const pm = (S, id, col, row, g, d, s) => S.p(id, 'pmos', col, row, 'mx', [d, g, s], PP);
const SWI = (S, id, a, b, cp, col, row, ron = 10) => S.p(id, 'vswitch', col, row, 'r', [a, b, cp, 0], { von: 2.5, voff: 2.0, ron, roff: 1e12 });
const fa = (S, p, col, row, a, b, ci, s, co) => {
  G(S, p + 'X1', 'xor2', col, row, [a, b, p + 'P']); G(S, p + 'A1', 'and2', col, row + 1, [a, b, p + 'G']);
  G(S, p + 'X2', 'xor2', col + 1.2, row, [p + 'P', ci, s]); G(S, p + 'A2', 'and2', col + 1.2, row + 1, [p + 'P', ci, p + 'H']);
  G(S, p + 'O', 'or2', col + 2.4, row + 0.5, [p + 'G', p + 'H', co]);
};
const ha = (S, p, col, row, a, b, s, co) => { G(S, p + 'X', 'xor2', col, row, [a, b, s]); G(S, p + 'A', 'and2', col, row + 1, [a, b, co]); };
const word = (R, nets, t) => R.word(nets, t);
const probes = (S, ...n) => { n.flat().forEach(k => S.v(k, k)); return S; };
// 7-segment truth table for BCD digits (a b c d e f g)
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };

export default function (def) {
  def({ slug: 'cmos-mirror-full-adder-28-transistors', category: 'Gate-level logic', name: 'CMOS mirror full adder, 28 transistors',
    description: 'The textbook CMOS full adder: a 10-transistor gate computes the inverted carry NOT(AB + Cin(A+B)), a 14-transistor gate computes the inverted sum NOT(ABCin + Cout\'(A+B+Cin)) using the inverted carry, and two inverters restore the polarity. The pull-up networks are identical in shape to the pull-down networks (the mirror), which keeps the layout compact. A, B and Cin step through all eight combinations.',
    sim: ms(8) }, c => {
    // the textbook structure as sheets: carry gate, sum gate, output inverters
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: true }, { 'Carry gate': [/^[PN]C\d/], 'Sum gate': [/^[PN]S\d/], 'Output inverters': [/^[PN]I\d/] });
    SWEEP(S, ['A', 'B', 'CIN'], 0, 0); SUP(S, 0, 3.2);
    // carry gate: CN = NOT(A B + CIN (A + B))
    pm(S, 'PC1', 2.0, -2.4, 'A', 'Y1', 'VCC'); pm(S, 'PC2', 2.0, -0.8, 'B', 'CN', 'Y1');
    pm(S, 'PC3', 3.4, -2.4, 'A', 'Y2', 'VCC'); pm(S, 'PC4', 4.4, -2.4, 'B', 'Y2', 'VCC'); pm(S, 'PC5', 3.8, -0.8, 'CIN', 'CN', 'Y2');
    nm(S, 'NC1', 2.0, 1.0, 'A', 'CN', 'X1'); nm(S, 'NC2', 2.0, 2.6, 'B', 'X1', 0);
    nm(S, 'NC3', 3.8, 1.0, 'CIN', 'CN', 'X2'); nm(S, 'NC4', 3.4, 2.6, 'A', 'X2', 0); nm(S, 'NC5', 4.4, 2.6, 'B', 'X2', 0);
    // sum gate: SN = NOT(A B CIN + CN (A + B + CIN))
    pm(S, 'PS1', 6.0, -3.6, 'A', 'Z1', 'VCC'); pm(S, 'PS2', 6.0, -2.2, 'B', 'Z2', 'Z1'); pm(S, 'PS3', 6.0, -0.8, 'CIN', 'SN', 'Z2');
    pm(S, 'PS4', 7.4, -3.6, 'A', 'Z3', 'VCC'); pm(S, 'PS5', 8.4, -3.6, 'B', 'Z3', 'VCC'); pm(S, 'PS6', 9.4, -3.6, 'CIN', 'Z3', 'VCC'); pm(S, 'PS7', 8.4, -1.6, 'CN', 'SN', 'Z3');
    nm(S, 'NS1', 6.0, 1.0, 'A', 'SN', 'W1'); nm(S, 'NS2', 6.0, 2.4, 'B', 'W1', 'W2'); nm(S, 'NS3', 6.0, 3.8, 'CIN', 'W2', 0);
    nm(S, 'NS4', 8.4, 1.0, 'CN', 'SN', 'W3'); nm(S, 'NS5', 7.4, 2.8, 'A', 'W3', 0); nm(S, 'NS6', 8.4, 2.8, 'B', 'W3', 0); nm(S, 'NS7', 9.4, 2.8, 'CIN', 'W3', 0);
    // output inverters
    pm(S, 'PI1', 11.0, -1.6, 'CN', 'COUT', 'VCC'); nm(S, 'NI1', 11.0, 0.2, 'CN', 'COUT', 0);
    pm(S, 'PI2', 12.4, -1.6, 'SN', 'SUM', 'VCC'); nm(S, 'NI2', 12.4, 0.2, 'SN', 'SUM', 0);
    probes(S, 'A', 'B', 'CIN', 'SUM', 'COUT');
    S.note('Carry gate: 5 + 5 transistors; sum gate: 7 + 7; two inverters: 4. Total 28. SUM = A xor B xor Cin, COUT = majority(A, B, Cin).');
  });

  def({ slug: 'alu-4bit-gates-and-multiplexers', category: 'Gate-level logic', name: '4-bit ALU: AND, OR, XOR and ADD with a multiplexer per bit',
    description: 'Each bit slice computes A and B, A or B, A xor B and the full-adder sum in parallel, and a 74HC151 multiplexer (eight-to-one, used as four-to-one) picks the result named by the two operation bits OP1 OP0: 00 AND, 01 OR, 10 XOR, 11 ADD. A is fixed at 1010. B counts 0 to 15 while the operation steps through all four, 64 combinations in all (16 ms per operation, 64 ms run).',
    sim: ms(128) }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC'] }, { 'Bit 0': [/^F0/, 'OR0', 'MX0'], 'Bit 1': [/^F1/, 'OR1', 'MX1'], 'Bit 2': [/^F2/, 'OR2', 'MX2'], 'Bit 3': [/^F3/, 'OR3', 'MX3'] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SQ(S, 'VO0', 'OP0', F / 32, 0, 0.9); SQ(S, 'VO1', 'OP1', F / 64, 0, 1.8); SUP(S, 0, 2.8);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    const a = [0, 1, 0, 1]; const A = (i) => (a[i] ? 'VCC' : 0);
    for (let i = 0; i < 4; i++) {
      fa(S, 'F' + i, 3.4, -3.2 + i * 2.6, A(i), 'B' + i, i ? 'K' + i : 0, 'SM' + i, 'K' + (i + 1));
      G(S, 'OR' + i, 'or2', 7.2, -3.2 + i * 2.6, [A(i), 'B' + i, 'ORR' + i]);
      S.p('MX' + i, 'logic', 9.0, -3.0 + i * 2.8, 'r', ['SM' + i, 'F' + i + 'P', 'ORR' + i, 'F' + i + 'G', 'Y' + i, 'NW' + i, 0, 0, 0, 'OP1', 'OP0', 0, 0, 0, 0, 'VCC'], {}, '151');
    }
    probes(S, 'B0', 'B1', 'B2', 'B3', 'OP0', 'OP1', 'Y0', 'Y1', 'Y2', 'Y3');
    S.note('151 inputs: D0 = A and B, D1 = A or B, D2 = A xor B, D3 = sum; select inputs A / B = OP0 / OP1, C = 0. Y3..Y0 is the result (carry out ignored).');
  });

  def({ slug: 'hamming-7-4-error-correcting-code-gates', category: 'Gate-level logic', name: 'Hamming (7,4) code: encoder, error injector and single-error corrector from XOR gates',
    description: 'Three parity bits protect four data bits so that any single flipped bit among the seven can be found and repaired: the syndrome (three XORs of the received bits) is the binary position of the error. A counter supplies the data (0 to 15), a second counter chooses which of the seven transmitted bits is flipped (or none). The decoded data equals the original in all 128 combinations and the error flag is high exactly when a bit was flipped.',
    sim: ms(256) }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'D1', 'D2', 'D3', 'D4', 'E0', 'E1', 'E2'], grid: { 'Error decoder': 3, 'Error flip': 4, 'Corrector': 3 }, topGrid: 3 }, { 'Parity encoder': [/^XP\d/], 'Error decoder': [/^NE\d/, /^EH\d/], 'Error flip': [/^XR\d/], 'Syndrome': [/^XS\d/, /^NS\d/], 'Corrector': [/^DS\d/, 'FL', /^XC\d/] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SQ(S, 'VCK2', 'CK2', F / 16, 0, 0.9); SUP(S, 0, 1.8);
    S.p('C1', 'counter4', 1.6, -0.2, 'r', ['CLK', 'D1', 'D2', 'D3', 'D4']); S.p('C2', 'counter4', 1.6, 1.8, 'r', ['CK2', 'E0', 'E1', 'E2', 'NC4']);
    const x = (id, a, b, o, col, row) => G(S, id, 'xor2', col, row, [a, b, o]);
    // encoder: p1 = d1^d2^d4, p2 = d1^d3^d4, p3 = d2^d3^d4
    x('XP1', 'D1', 'D2', 'U1', 3.4, -4.0); x('XP2', 'U1', 'D4', 'P1', 4.8, -4.0);
    x('XP3', 'D1', 'D3', 'U2', 3.4, -2.6); x('XP4', 'U2', 'D4', 'P2', 4.8, -2.6);
    x('XP5', 'D2', 'D3', 'U3', 3.4, -1.2); x('XP6', 'U3', 'D4', 'P3', 4.8, -1.2);
    const cw = ['P1', 'P2', 'D1', 'P3', 'D2', 'D3', 'D4']; // positions 1..7
    // error one-hot from E2 E1 E0
    ['E0', 'E1', 'E2'].forEach((e, k) => G(S, 'NE' + k, 'inv', 3.4, 0.4 + k * 1.2, [e, 'N' + e]));
    for (let k = 1; k <= 7; k++) { const lit = (b) => ((k >> b) & 1 ? 'E' + b : 'NE' + b); G(S, 'EH' + k, 'and3', 5.2, 0.4 + (k - 1) * 1.2, [lit(0), lit(1), lit(2), 'H' + k]); }
    for (let k = 1; k <= 7; k++) x('XR' + k, cw[k - 1], 'H' + k, 'R' + k, 7.0, -4.0 + (k - 1) * 1.4);
    // syndrome
    x('XS1', 'R1', 'R3', 'T1', 9.0, -4.0); x('XS2', 'T1', 'R5', 'T2', 10.4, -4.0); x('XS3', 'T2', 'R7', 'S1', 11.8, -4.0);
    x('XS4', 'R2', 'R3', 'T3', 9.0, -2.4); x('XS5', 'T3', 'R6', 'T4', 10.4, -2.4); x('XS6', 'T4', 'R7', 'S2', 11.8, -2.4);
    x('XS7', 'R4', 'R5', 'T5', 9.0, -0.8); x('XS8', 'T5', 'R6', 'T6', 10.4, -0.8); x('XS9', 'T6', 'R7', 'S3', 11.8, -0.8);
    ['S1', 'S2', 'S3'].forEach((s, k) => G(S, 'NS' + k, 'inv', 13.2, -4.0 + k * 1.2, [s, 'N' + s]));
    const dec = { 3: ['S1', 'S2', 'NS3'], 5: ['S1', 'NS2', 'S3'], 6: ['NS1', 'S2', 'S3'], 7: ['S1', 'S2', 'S3'] };
    for (const k of [3, 5, 6, 7]) G(S, 'DS' + k, 'and3', 14.6, -4.0 + [3, 5, 6, 7].indexOf(k) * 1.4, [...dec[k], 'Q' + k]);
    G(S, 'FL', 'or3', 14.6, 2.0, ['S1', 'S2', 'S3', 'FLAG']);
    x('XC1', 'R3', 'Q3', 'O1', 16.2, -4.0); x('XC2', 'R5', 'Q5', 'O2', 16.2, -2.6); x('XC3', 'R6', 'Q6', 'O3', 16.2, -1.2); x('XC4', 'R7', 'Q7', 'O4', 16.2, 0.2);
    probes(S, 'D1', 'D2', 'D3', 'D4', 'E0', 'E1', 'E2', 'O1', 'O2', 'O3', 'O4', 'FLAG');
    S.note('Code word (positions 1..7): P1 P2 D1 P3 D2 D3 D4. R = received bits, S3 S2 S1 = binary position of the flipped bit (0 = none).',
      'O1..O4 are the corrected data bits: equal to D1..D4 for every error position.');
  });

  def({ slug: 'multiplier-3x3-array-gates', category: 'Gate-level logic', name: '3 × 3 binary array multiplier from AND gates, half adders and full adders',
    description: 'Nine AND gates form the partial products ai·bj and a small array of half and full adders adds them column by column (weight 1, 2, 4, 8, 16, 32) into the six-bit product. Two counters present every pair of 3-bit numbers (64 combinations) and the output equals A × B each time. 7 × 7 gives 110001 (49).',
    sim: ms(64) }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'A0', 'A1', 'A2', 'B0', 'B1', 'B2'], grid: { 'Adder array': 6 }, fit: ['Adder array'] }, { 'Partial products': [/^PP\d\d/], 'Adder array': [/^[GH]\d/, 'BP0'] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SQ(S, 'VCK2', 'CK2', F / 8, 0, 0.9); SUP(S, 0, 1.8);
    S.p('C1', 'counter4', 1.6, -0.2, 'r', ['CLK', 'A0', 'A1', 'A2', 'NC1']); S.p('C2', 'counter4', 1.6, 1.8, 'r', ['CK2', 'B0', 'B1', 'B2', 'NC2']);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) G(S, 'PP' + i + j, 'and2', 3.4 + j * 1.6, -2.4 + i * 1.3, ['A' + i, 'B' + j, 'PP' + i + j]);
    G(S, 'BP0', 'buf', 9.0, -2.4, ['PP00', 'P0']);
    ha(S, 'H1', 9.0, -1.2, 'PP10', 'PP01', 'P1', 'CA');
    fa(S, 'G2', 9.0, 1.2, 'PP20', 'PP11', 'PP02', 'S2A', 'C2A'); ha(S, 'H2', 13.0, 1.2, 'S2A', 'CA', 'P2', 'C2B');
    fa(S, 'G3', 9.0, 3.8, 'PP21', 'PP12', 'C2A', 'S3A', 'C3A'); ha(S, 'H3', 13.0, 3.8, 'S3A', 'C2B', 'P3', 'C3B');
    fa(S, 'G4', 9.0, 6.4, 'PP22', 'C3A', 'C3B', 'P4', 'P5');
    probes(S, 'P0', 'P1', 'P2', 'P3', 'P4', 'P5');
    S.note('Column sums: P0 = a0b0; P1 = a1b0 + a0b1; P2 = a2b0 + a1b1 + a0b2 + carry; ... P5 is the last carry. P = A x B.');
  });

  def({ slug: 'bcd-to-7-segment-decoder-from-gates', category: 'Gate-level logic', name: 'BCD to 7-segment decoder from gates: minterm AND gates and an OR gate per segment',
    description: 'Ten four-input AND gates decode the digits 0 to 9 from the four BCD bits (and their inverses). Each of the segments a to g is the OR of the digits that light it (a NOR of the few digits that do not, when that is shorter). The codes 10 to 15 light nothing. A counter steps through all sixteen codes and every segment output agrees with the standard seven-segment table.',
    sim: ms(16) }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'X0', 'X1', 'X2', 'X3'], grid: { 'Digit decoder': 3, 'Segments a-d': 2, 'Segments e-g': 2 } }, { 'Digit decoder': [/^NX\d/, /^M\d/], 'Segments a-d': [/^S[a-d]$/, /^[TV][a-d]$/], 'Segments e-g': [/^S[e-g]$/, /^[TV][e-g]$/] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'X0', 'X1', 'X2', 'X3']);
    for (let k = 0; k < 4; k++) G(S, 'NX' + k, 'inv', 3.4, -2.0 + k * 1.2, ['X' + k, 'NX' + k]);
    for (let d = 0; d < 10; d++) G(S, 'M' + d, 'and4', 5.2, -3.6 + d * 1.3, [0, 1, 2, 3].map(b => ((d >> b) & 1 ? 'X' + b : 'NX' + b)).concat(['M' + d]));
    'abcdefg'.split('').forEach((s, k) => {
      const on = [], off = []; for (let d = 0; d < 10; d++) (SEG[d].includes(s) ? on : off).push('M' + d);
      if (on.length <= 8) G(S, 'S' + s, on.length === 1 ? 'buf' : on.length === 2 ? 'or2' : on.length === 3 ? 'or3' : on.length === 4 ? 'or4' : 'or8', 8.0, -3.6 + k * 2.4, [...on, ...(on.length > 4 && on.length < 8 ? Array(8 - on.length).fill(0) : []), 'SEG' + s]);
      else { // more than 8 digits light the segment: NOR of the digits that do not, and of the codes 10..15 (an OR of all minterms, inverted)
        G(S, 'T' + s, 'or8', 8.0, -3.6 + k * 2.4, [...on.slice(0, 8), 'U' + s]); G(S, 'V' + s, 'or2', 9.6, -3.6 + k * 2.4, ['U' + s, on[8], 'SEG' + s]);
      }
    });
    probes(S, 'X0', 'X1', 'X2', 'X3', 'SEGa', 'SEGb', 'SEGc', 'SEGd', 'SEGe', 'SEGf', 'SEGg');
    S.note('Segments (a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle) for digits 0 to 9 as on any 7-segment display.');
  });

  // ------------------------------------------------------------------------------------------------ converters
  def({ slug: 'thermometer-coded-dac-3bit-unary-current-cells', category: 'Discrete data converters', name: '3-bit thermometer-coded (unary) DAC: seven equal current cells and a binary-to-thermometer decoder',
    description: 'Instead of binary-weighted currents the converter has seven identical 1 mA cells. A few gates turn the 3-bit code into a thermometer code (code N turns on exactly N cells) and switches steer the cells into the output resistor. Every code adds one cell to the previous one, so the DAC is monotonic by construction and the big carry from 011 to 100 switches one cell, not three, which makes its glitches small. 0.1 V per count into 100 Ω.',
    sim: { dt: 5e-6, speed: 6e-4, vRange: 2, simulate: { stop: 8e-3, maxStep: 1e-5 } } }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC', 'CLK'], fit: ['Thermometer decoder'] }, { 'Thermometer decoder': [/^G\d/], 'Current cells 1-3': [/^(NT|I|SO|SD)[123]$/], 'Current cells 4-5': [/^(NT|I|SO|SD)[45]$/], 'Current cells 6-7': [/^(NT|I|SO|SD)[67]$/] });
    SQ(S, 'VCLK', 'CLK', 1000, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'Q0', 'Q1', 'Q2', 'NC3']);
    G(S, 'G1', 'or3', 3.4, -3.0, ['Q0', 'Q1', 'Q2', 'T1']); G(S, 'G2', 'or2', 3.4, -1.6, ['Q1', 'Q2', 'T2']);
    G(S, 'G3A', 'and2', 3.4, -0.2, ['Q1', 'Q0', 'U3']); G(S, 'G3', 'or2', 4.8, -0.2, ['U3', 'Q2', 'T3']);
    G(S, 'G4', 'buf', 3.4, 1.2, ['Q2', 'T4']);
    G(S, 'G5A', 'or2', 3.4, 2.6, ['Q1', 'Q0', 'U5']); G(S, 'G5', 'and2', 4.8, 2.6, ['U5', 'Q2', 'T5']);
    G(S, 'G6', 'and2', 3.4, 4.0, ['Q2', 'Q1', 'T6']); G(S, 'G7', 'and3', 3.4, 5.4, ['Q2', 'Q1', 'Q0', 'T7']);
    for (let k = 1; k <= 7; k++) {
      G(S, 'NT' + k, 'inv', 6.6, -3.0 + (k - 1) * 1.4, ['T' + k, 'NT' + k]);
      S.V('I' + k, 'idc', 'IS' + k, 0, { i: 1e-3 }, 8.0, -3.0 + (k - 1) * 1.4);
      SWI(S, 'SO' + k, 'IS' + k, 'OUT', 'T' + k, 9.6, -3.0 + (k - 1) * 1.4); SWI(S, 'SD' + k, 'IS' + k, 'DUMP', 'NT' + k, 11.2, -3.0 + (k - 1) * 1.4);
    }
    S.R('RO', 'OUT', 0, 100, 12.8, 0.2, 'v'); S.R('RD', 'DUMP', 0, 100, 13.6, 0.2, 'v');
    S.v('V out', 'OUT').v('V dump', 'DUMP'); probes(S, 'Q0', 'Q1', 'Q2', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7');
    S.note('Code N turns on T1..TN. V out = 0.1 V x N and V dump = 0.7 V - V out (total current constant).');
  });

  def({ slug: 'sample-and-hold-acquisition-time-error', category: 'Discrete data converters', name: 'Sample-and-hold: error against acquisition time (1 µs time constant)',
    description: 'A 1 kΩ switch and a 1 nF hold capacitor have a time constant of 1 µs. After the input jumps by 2 V the sample window stays open for 1, 2 or 5 µs and then the switch opens: the held value is short of the input by 2 V × e^(-t/τ): 0.736 V, 0.271 V and 0.013 V. This is why an ADC\'s sample-and-hold needs several time constants (about 8 for 12 bits) before it may hold.',
    sim: { dt: 2e-8, speed: 1e-7, vRange: 2.5, simulate: { stop: 1.8e-4, maxStep: 5e-8 } } }, c => {
    const S = sch(c, { ...OPT });
    const vin = [[0, 0]], sw = [[0, 0]], W = [1e-6, 2e-6, 5e-6];
    W.forEach((w, k) => { const t0 = 60e-6 * k; vin.push([t0 + 20e-6, 0], [t0 + 20.001e-6, 2], [t0 + 60e-6, 2], [t0 + 60.001e-6, 0]);
      sw.push([t0 + 1e-6, 0], [t0 + 1.001e-6, 5], [t0 + 16e-6, 5], [t0 + 16.001e-6, 0], [t0 + 20e-6, 0], [t0 + 20.001e-6, 5], [t0 + 20e-6 + w, 5], [t0 + 20e-6 + w + 1e-9, 0]); });
    vin.sort((a, b) => a[0] - b[0]); sw.sort((a, b) => a[0] - b[0]);
    S.V('V1', 'vpwl', 'VIN', 0, { points: vin }, 0, 0); S.V('VS', 'vpwl', 'SAMP', 0, { points: sw }, 0, 1.6);
    SWI(S, 'S1', 'VIN', 'H', 'SAMP', 2.0, -0.4, 1000); S.C('CH', 'H', 0, 1e-9, 3.2, 1.2, 'v', { ic: 0 });
    S.p('U1', 'opamp', 4.4, -0.4, 'r', ['H', 'OUT', 'OUT'], OP, '3pin');
    S.v('V in', 'VIN').v('V sample', 'SAMP').v('V out', 'OUT');
    S.note('Each 60 us test: acquire 0 V (16 us), then the input jumps to 2 V and the switch closes for 1, 2 or 5 us. V out is the held value.');
  });
}

const tt = (R, n, ins, fn) => R.truth(P, n, ins, fn);
const SEGN = 'abcdefg';
export const checks = {
  'cmos-mirror-full-adder-28-transistors': R => tt(R, 8, ['A', 'B', 'CIN'], ([a, b, c]) => { const t = a + b + c; return { SUM: t & 1, COUT: t >> 1 }; }),
  'alu-4bit-gates-and-multiplexers': R => { const seen = new Set(); const bad = R.each(1 / F, 64, t => { seen.add(R.b('OP0', t) + 2 * R.b('OP1', t) + 4 * word(R, ['B0', 'B1', 'B2', 'B3'], t)); const b = word(R, ['B0', 'B1', 'B2', 'B3'], t), op = R.b('OP0', t) + 2 * R.b('OP1', t), a = 10; const want = [a & b, a | b, a ^ b, (a + b) & 15][op], got = word(R, ['Y0', 'Y1', 'Y2', 'Y3'], t); return got === want ? undefined : `op ${op} B=${b}: ${got}, expected ${want}`; }); return [...bad, ...(seen.size === 64 ? [] : [`only ${seen.size} of the 64 operation x B combinations occur`])]; },
  'hamming-7-4-error-correcting-code-gates': R => R.each(1 / F, 128, t => { const d = word(R, ['D1', 'D2', 'D3', 'D4'], t), e = word(R, ['E0', 'E1', 'E2'], t), o = word(R, ['O1', 'O2', 'O3', 'O4'], t); if (o !== d) return `data ${d} error position ${e}: decoded ${o}`; return R.b('FLAG', t) === +(e !== 0) ? undefined : `flag ${R.b('FLAG', t)} for position ${e}`; }),
  'multiplier-3x3-array-gates': R => R.each(1 / F, 64, t => { const a = word(R, ['A0', 'A1', 'A2'], t), b = word(R, ['B0', 'B1', 'B2'], t), p = word(R, ['P0', 'P1', 'P2', 'P3', 'P4', 'P5'], t); return p === a * b ? undefined : `${a} x ${b} = ${p}, expected ${a * b}`; }),
  'bcd-to-7-segment-decoder-from-gates': R => R.each(1 / F, 16, t => { const x = word(R, ['X0', 'X1', 'X2', 'X3'], t); const segs = SEGN.split('').map(s => R.b('SEG' + s, t)); const want = SEGN.split('').map(s => (x <= 9 && SEG[x].includes(s) ? 1 : 0)); return segs.join('') === want.join('') ? undefined : `digit ${x}: ${segs.join('')}, expected ${want.join('')}`; }),
  'thermometer-coded-dac-3bit-unary-current-cells': R => R.each(1e-3, 8, t => { const code = word(R, ['Q0', 'Q1', 'Q2'], t); const th = [1, 2, 3, 4, 5, 6, 7].map(k => R.b('T' + k, t)); const n = th.reduce((a, b) => a + b, 0); const v = R.v('OUT', t), d = R.v('DUMP', t); return n === code && th.every((x, i) => x === +(i < code)) && Math.abs(v - 0.1 * code) < 0.003 && Math.abs(v + d - 0.7) < 0.003 ? undefined : `code ${code}: thermometer ${th.join('')}, out ${v.toFixed(4)} dump ${d.toFixed(4)}`; }),
  'sample-and-hold-acquisition-time-error': R => [1e-6, 2e-6, 5e-6].flatMap((w, k) => { const want = 2 - 2 * Math.exp(-w / 1e-6), got = R.v('OUT', 60e-6 * k + 55e-6); R.logs.push(`window ${w * 1e6} us: held ${got.toFixed(4)} V (formula ${want.toFixed(4)})`); return Math.abs(got - want) < 0.02 ? [] : [`window ${w}: ${got}, formula ${want}`]; }),
};
