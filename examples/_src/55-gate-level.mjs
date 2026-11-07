import { sch, NS, Q3904, D4148 } from './_an.mjs';
import { hsch } from './_hier.mjs';

// Gate-level logic (agent AN, 2026-11-04): gates from discrete transistors / diodes, and arithmetic / selection / storage
// blocks from gates. Inputs are square waves at F, F/2, F/4 ... (first input fastest) so the sweep visits every combination.
const cat = 'Gate-level logic';
const F = 1000;
const P = 0.5 / F;
const ms = (n, f = F) => ({ dt: 5e-6, speed: 0.5 / f, vRange: 5, simulate: { stop: n * 0.5 / f, maxStep: 1e-5 } });
const N = { vto: 1, kp: 0.02, lambda: 0.01 }, PP = { vto: -1, kp: 0.02, lambda: 0.01 };
const SQ = (S, id, net, f, col, row, o = {}) => S.V(id, 'vsquare', net, 0, { vlo: 0, vhi: 5, freq: f, ...o }, col, row);
const SWEEP = (S, names, col = 0, row = 0, o = {}) => names.forEach((n, k) => SQ(S, 'V' + n, n, F / 2 ** k, col, row + k * 0.9, o));
const SUP = (S, col = 0, row = 0) => S.DC('VDD5', 'VCC', 5, col, row);
const G = (S, id, kind, col, row, nets, p = {}) => S.p(id, 'gate', col, row, 'r', nets, p, kind);
const nm = (S, id, col, row, g, d, s, p = N) => S.p(id, 'nmos', col, row, 'r', [d, g, s], p);
const pm = (S, id, col, row, g, d, s, p = PP) => S.p(id, 'pmos', col, row, 'mx', [d, g, s], p);
const OPT = { W: 13, H: 12, gap: 6 };
const probes = (S, ...n) => { n.flat().forEach(k => S.v(k, k)); return S; };
const bit = (R, net, t) => R.b(net, t);
/** full adder from 5 gates: nets a, b, ci -> s, co; internal nets prefixed p */
const fa = (S, p, col, row, a, b, ci, s, co) => {
  G(S, p + 'X1', 'xor2', col, row, [a, b, p + 'P']); G(S, p + 'A1', 'and2', col, row + 1, [a, b, p + 'G']);
  G(S, p + 'X2', 'xor2', col + 1.2, row, [p + 'P', ci, s]); G(S, p + 'A2', 'and2', col + 1.2, row + 1, [p + 'P', ci, p + 'H']);
  G(S, p + 'O', 'or2', col + 2.4, row + 0.5, [p + 'G', p + 'H', co]);
};
const word = (R, nets, t) => R.word(nets, t);

export default function (def) {
  // ------------------------------------------------------------------ transistor and diode level gates
  def({ slug: 'diode-logic-and-or-gates', category: cat, name: 'Diode logic: AND and OR gates from diodes and resistors',
    description: 'The oldest logic: for AND the output is pulled to 5 V through a resistor and a diode to each input drags it down when that input is low; for OR a diode from each input pushes the output up and a resistor pulls it down. A and B step through all four combinations. The low level of the AND gate is a diode drop above 0 V and the high level of the OR gate a diode drop below 5 V, so a chain of such gates would lose its levels.',
    sim: ms(4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B'], 0, 0); SUP(S, 0, 2.2);
    S.R('R1', 'VCC', 'AND', 4700, 1.6, -0.6, 'v');
    S.D('D1', 'AND', 'A', D4148, 2.6, -0.2, 'h'); S.D('D2', 'AND', 'B', D4148, 2.6, 0.8, 'h');
    S.D('D3', 'A', 'OR', D4148, 2.6, 2.0, 'h'); S.D('D4', 'B', 'OR', D4148, 2.6, 3.0, 'h');
    S.R('R2', 'OR', 0, 4700, 4.0, 2.6, 'v');
    S.v('A', 'A').v('B', 'B').v('AND', 'AND').v('OR', 'OR');
    S.note('AND: output high only if both diodes are off (both inputs high). OR: output high if either diode conducts.',
      'Look at the levels: the AND output is low at about 0.6 V, the OR output high at about 4.3 V (one diode drop lost).');
  });

  def({ slug: 'ecl-or-nor-gate-differential-pair', category: cat, name: 'ECL OR / NOR gate: emitter-coupled current switch',
    description: 'Emitter-coupled logic never saturates its transistors: a 4 mA current source is steered either into the input transistors (when A or B is above the -1.3 V reference) or into the reference transistor, and emitter followers shift the levels. Inputs swing between -1.75 V and -0.9 V; NOR is the collector of the input pair and OR the collector of the reference side, both available at once.',
    sim: ms(4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VEE'] });
    SWEEP(S, ['A', 'B'], 0, 0, { vlo: -1.75, vhi: -0.9 });
    S.V('VREF', 'vdc', 'VBB', 0, { v: -1.3 }, 0, 2.4);
    S.V('VE', 'vdc', 0, 'VEE', { v: 5.2 }, 0, 4.2);
    S.R('RC1', 0, 'NC', 220, 1.8, -1.2, 'v'); S.R('RC2', 0, 'OC', 245, 3.6, -1.2, 'v');
    S.p('Q1', 'npn', 1.8, 0.4, 'r', ['NC', 'A', 'EM'], Q3904); S.p('Q2', 'npn', 1.8, 1.8, 'r', ['NC', 'B', 'EM'], Q3904); S.p('Q3', 'npn', 3.6, 0.9, 'r', ['OC', 'VBB', 'EM'], Q3904);
    S.R('RE', 'EM', 'VEE', 779, 2.8, 3.0, 'v');
    S.p('Q4', 'npn', 5.0, -0.4, 'r', [0, 'NC', 'NOR'], Q3904); S.R('R4', 'NOR', 'VEE', 510, 6.2, 0.4, 'v');
    S.p('Q5', 'npn', 5.0, 2.2, 'r', [0, 'OC', 'OR'], Q3904); S.R('R5', 'OR', 'VEE', 510, 6.2, 3.0, 'v');
    S.v('A', 'A').v('B', 'B').v('OR', 'OR').v('NOR', 'NOR');
    S.note('Logic 1 is about -0.9 V, logic 0 about -1.75 V (threshold -1.3 V). OR and NOR are complementary outputs of one gate.');
  });

  def({ slug: 'nmos-depletion-load-nand-nor-gates', category: cat, name: 'NMOS logic with depletion-mode load: NAND and NOR',
    description: 'Before CMOS, logic used only N-channel transistors: a depletion-mode device with its gate tied to its source is a nearly constant current source that pulls the output up, and enhancement transistors pull it down - in series for NAND, in parallel for NOR. The pull-down is ten times stronger than the load, so the low level is a few hundred millivolts, and the gate burns power whenever it is low.',
    sim: ms(4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B'], 0, 0); SUP(S, 0, 2.2);
    const L = { vto: -2, kp: 0.02, lambda: 0.01 }, E = { vto: 1, kp: 0.2, lambda: 0.01 };
    S.p('ML1', 'nmos', 1.6, -0.6, 'r', ['VCC', 'NAND', 'NAND'], L, 'dep');
    S.p('MA1', 'nmos', 1.6, 0.8, 'r', ['NAND', 'A', 'X1'], E); S.p('MB1', 'nmos', 1.6, 2.2, 'r', ['X1', 'B', 0], E);
    S.p('ML2', 'nmos', 3.4, -0.6, 'r', ['VCC', 'NOR', 'NOR'], L, 'dep');
    S.p('MA2', 'nmos', 3.4, 1.4, 'r', ['NOR', 'A', 0], E); S.p('MB2', 'nmos', 4.6, 1.4, 'r', ['NOR', 'B', 0], E);
    S.v('A', 'A').v('B', 'B').v('NAND', 'NAND').v('NOR', 'NOR');
    S.note('NAND: two pull-down transistors in series; NOR: in parallel. ML1 / ML2 are depletion loads (gate tied to source).');
  });

  def({ slug: 'pseudo-nmos-nor3-gate', category: cat, name: 'Pseudo-NMOS 3-input NOR: a grounded-gate PMOS load',
    description: 'Pseudo-NMOS logic keeps the compact pull-down network of NMOS logic but replaces the load by a PMOS whose gate is simply tied to ground, so it is always on. Three parallel N-channel transistors make a NOR3 with only four transistors instead of six, at the price of static current while the output is low and a low level above 0 V. A, B and C step through all eight combinations.',
    sim: ms(8) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B', 'C'], 0, 0); SUP(S, 0, 3.2);
    pm(S, 'MP', 1.6, -0.6, 0, 'NOR3', 'VCC', { vto: -1, kp: 0.006, lambda: 0.01 });
    nm(S, 'MA', 1.6, 1.4, 'A', 'NOR3', 0, { vto: 1, kp: 0.04, lambda: 0.01 }); nm(S, 'MB', 2.8, 1.4, 'B', 'NOR3', 0, { vto: 1, kp: 0.04, lambda: 0.01 }); nm(S, 'MC', 4.0, 1.4, 'C', 'NOR3', 0, { vto: 1, kp: 0.04, lambda: 0.01 });
    S.v('A', 'A').v('B', 'B').v('C', 'C').v('NOR3', 'NOR3');
    S.note('MP is always on (gate at ground) and is weak (kp 6 times smaller than each pull-down). The output is high only when A = B = C = 0.');
  });

  def({ slug: 'cmos-aoi21-gate', category: cat, name: 'CMOS AND-OR-INVERT gate (AOI21), six transistors',
    description: 'One complex CMOS gate computes Y = NOT(A·B + C): the pull-down network is A in series with B, in parallel with C; the pull-up network is the dual, A in parallel with B, in series with C. It replaces three simple gates (AND, OR, NOT) with six transistors and is how standard-cell libraries build adders. A, B and C step through all eight combinations.',
    sim: ms(8) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B', 'C'], 0, 0); SUP(S, 0, 3.2);
    pm(S, 'PA', 1.6, -1.6, 'A', 'P', 'VCC'); pm(S, 'PB', 2.8, -1.6, 'B', 'P', 'VCC'); pm(S, 'PC', 2.2, 0, 'C', 'Y', 'P');
    nm(S, 'NA', 1.6, 1.6, 'A', 'Y', 'Q'); nm(S, 'NB', 1.6, 3.0, 'B', 'Q', 0); nm(S, 'NC', 3.0, 2.3, 'C', 'Y', 0);
    S.C('CL', 'Y', 0, 10e-12, 4.2, 1.2, 'v');
    S.v('A', 'A').v('B', 'B').v('C', 'C').v('Y', 'Y');
    S.note('Y = NOT(A AND B OR C): low whenever C = 1 or both A and B are 1.');
  });

  def({ slug: 'cmos-mux-2to1-transmission-gates', category: cat, name: 'CMOS 2-to-1 multiplexer from two transmission gates',
    description: 'Two transmission gates (an N- and a P-channel transistor in parallel each) connect either A or B to the output: S = 0 enables the first, S = 1 the second, and an inverter makes the complementary select. Six transistors replace the four gates of the AND-OR version, and the full 0-5 V swing passes through. A, B and S step through all eight combinations.',
    sim: ms(8) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B', 'S'], 0, 0); SUP(S, 0, 3.2);
    pm(S, 'PI', 1.2, -1.6, 'S', 'NS', 'VCC'); nm(S, 'NI', 1.2, 0.2, 'S', 'NS', 0);
    S.p('TN1', 'nmos', 2.8, -1.4, 'r', ['A', 'NS', 'Y', 0], N, '4pin'); S.p('TP1', 'pmos', 2.8, 0.2, 'mx', ['Y', 'S', 'A', 'VCC'], PP, '4pin');
    S.p('TN2', 'nmos', 4.6, -1.4, 'r', ['B', 'S', 'Y', 0], N, '4pin'); S.p('TP2', 'pmos', 4.6, 0.2, 'mx', ['Y', 'NS', 'B', 'VCC'], PP, '4pin');
    S.R('RL', 'Y', 0, 100000, 6.0, 0.4, 'v');
    S.v('A', 'A').v('B', 'B').v('S', 'S').v('Y', 'Y');
    S.note('Y = A when S = 0 and B when S = 1. Each transmission gate passes both 0 V and 5 V without loss.');
  });

  def({ slug: 'cmos-domino-and-gate', category: cat, name: 'Dynamic (domino) CMOS AND gate with precharge and evaluate',
    description: 'In dynamic logic a clock does the pull-up: while CLK is low a PMOS precharges the internal node X to 5 V; when CLK rises the foot transistor lets A and B discharge it, but only if both are high. A static inverter turns X into Y = A·B. The inputs change only while the clock is low (the one condition domino logic needs), and Y is valid during each evaluate phase.',
    sim: { dt: 1e-6, speed: 5e-5, vRange: 5, simulate: { stop: 1e-3, maxStep: 2e-6 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC', 'CLK'] });
    const cyc = (k) => [[0, 0], [1, 0], [0, 1], [1, 1], [1, 1], [0, 0], [1, 1], [0, 1], [1, 0], [1, 1]][k % 10];
    const pts = (idx) => { const p = [[0, 0]]; for (let k = 0; k < 10; k++) { const t = 75e-6 + 100e-6 * (k - 1); const lv = idx ? cyc(k)[1] : cyc(k)[0] ; p.push([Math.max(t, 1e-6), 5 * (k === 0 ? 0 : lv)]); } return p; };
    // levels: cycle k (0..9) occupies [100k, 100k + 100] us; A / B for cycle k are set at 100(k-1) + 75 us (in the low phase before it)
    const wave = (idx) => { const p = [[0, 5 * cyc(0)[idx]]]; for (let k = 1; k < 10; k++) { const t = 100e-6 * (k - 1) + 75e-6; p.push([t, 5 * cyc(k - 1)[idx]], [t + 1e-7, 5 * cyc(k)[idx]]); } p.sort((a, b) => a[0] - b[0]); return p; };
    S.V('VA', 'vpwl', 'A', 0, { points: wave(0) }, 0, 0); S.V('VB', 'vpwl', 'B', 0, { points: wave(1) }, 0, 1.2);
    S.V('VK', 'vpulse', 'CLK', 0, { v1: 0, v2: 5, delay: 100e-6, width: 50e-6, period: 100e-6, rise: 1e-8, fall: 1e-8 }, 0, 2.4);
    SUP(S, 0, 3.6);
    pm(S, 'MP', 1.8, -1.2, 'CLK', 'X', 'VCC');
    nm(S, 'MA', 1.8, 0.4, 'A', 'X', 'Q1'); nm(S, 'MB', 1.8, 1.8, 'B', 'Q1', 'Q2'); nm(S, 'MF', 1.8, 3.2, 'CLK', 'Q2', 0);
    pm(S, 'PO', 3.6, -1.2, 'X', 'Y', 'VCC'); nm(S, 'NO', 3.6, 0.6, 'X', 'Y', 0);
    S.C('CX', 'X', 0, 20e-15, 3.0, 2.0, 'v'); S.C('CY', 'Y', 0, 50e-15, 5.0, 0.8, 'v');
    S.v('CLK', 'CLK').v('A', 'A').v('B', 'B').v('X', 'X').v('Y', 'Y');
    S.note('CLK low: precharge (X = 5 V). CLK high: evaluate - X falls only when A and B are both high, so Y = A AND B.',
      'A and B change in the middle of the precharge phase, never during evaluate.');
  });

  def({ slug: 'cmos-sr-latch-from-nor-transistors', category: cat, name: 'CMOS SR latch built from two transistor-level NOR gates',
    description: 'Each NOR gate is four transistors (two PMOS in series, two NMOS in parallel); cross-coupling the outputs into the other gate\'s input stores one bit. A pulse on S sets Q, a pulse on R resets it, and between pulses both inputs are low and the latch simply remembers.',
    sim: { dt: 5e-6, speed: 4e-4, vRange: 5, simulate: { stop: 6e-3, maxStep: 1e-5 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    const pw = (a, b) => ({ points: [[0, 0], [a, 0], [a + 1e-6, 5], [b, 5], [b + 1e-6, 0], [1, 0]] });
    S.V('VS', 'vpwl', 'S', 0, { points: [[0, 0], [0.5e-3, 0], [0.5e-3 + 1e-6, 5], [1.5e-3, 5], [1.5e-3 + 1e-6, 0], [4.0e-3, 0], [4.0e-3 + 1e-6, 5], [4.4e-3, 5], [4.4e-3 + 1e-6, 0], [1, 0]] }, 0, 0); S.V('VR', 'vpwl', 'R', 0, { points: [[0, 0], [2.5e-3, 0], [2.5e-3 + 1e-6, 5], [3.5e-3, 5], [3.5e-3 + 1e-6, 0], [4.6e-3, 0], [4.6e-3 + 1e-6, 5], [5.0e-3, 5], [5.0e-3 + 1e-6, 0], [1, 0]] }, 0, 1.2);
    SUP(S, 0, 2.6);
    pm(S, 'P1A', 1.6, -1.8, 'R', 'X1', 'VCC'); pm(S, 'P1B', 1.6, -0.4, 'QB', 'Q', 'X1'); nm(S, 'N1A', 1.6, 1.0, 'R', 'Q', 0); nm(S, 'N1B', 2.8, 1.0, 'QB', 'Q', 0);
    pm(S, 'P2A', 4.4, -1.8, 'S', 'X2', 'VCC'); pm(S, 'P2B', 4.4, -0.4, 'Q', 'QB', 'X2'); nm(S, 'N2A', 4.4, 1.0, 'S', 'QB', 0); nm(S, 'N2B', 5.6, 1.0, 'Q', 'QB', 0);
    S.v('S', 'S').v('R', 'R').v('Q', 'Q').v('QB', 'QB');
    S.note('S pulses at 0.5 ms and 4.0 ms (set), R at 2.5 ms and 4.6 ms (reset). Q holds its value between pulses; QB is always the opposite.');
  });

  // ------------------------------------------------------------------ gate-built blocks
  def({ slug: 'carry-lookahead-adder-4bit', category: cat, name: '4-bit carry-lookahead adder',
    description: 'A ripple-carry adder waits for the carry to crawl through every stage. Here each bit produces a propagate P = A xor B and a generate G = A·B, and two-level AND-OR gates compute all four carries directly from the inputs, so the sum is ready after about three gate delays whatever the width. A is fixed at 11, B counts 0 to 15 and the carry-in alternates; S and C4 equal A + B + Cin.',
    sim: ms(32) }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: ['Carry logic'] }, { 'Propagate and generate': [/^XP\d/, /^AG\d/], 'Carry logic': [/^T\d/, /^C\d/, 'PP'], 'Sum': [/^S\d/] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SQ(S, 'VCIN', 'CIN', F / 32, 0, 1.0); SUP(S, 0, 2.2);
    S.p('CNT', 'counter4', 1.6, 0.6, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    const a = [1, 1, 0, 1]; // A = 11 = 1011b, bit 0 first
    const A = (i) => (a[i] ? 'VCC' : 0);
    for (let i = 0; i < 4; i++) { G(S, 'XP' + i, 'xor2', 3.2, -2.2 + i * 1.2, [A(i), 'B' + i, 'P' + i]); G(S, 'AG' + i, 'and2', 4.6, -2.2 + i * 1.2, [A(i), 'B' + i, 'G' + i]); }
    G(S, 'T1', 'and2', 6.2, -2.4, ['P0', 'CIN', 'T1']); G(S, 'C1', 'or2', 7.4, -2.4, ['G0', 'T1', 'C1']);
    G(S, 'T2A', 'and2', 6.2, -1.2, ['P1', 'G0', 'T2A']); G(S, 'T2B', 'and3', 6.2, -0.2, ['P1', 'P0', 'CIN', 'T2B']); G(S, 'C2', 'or3', 7.8, -0.8, ['G1', 'T2A', 'T2B', 'C2']);
    G(S, 'T3A', 'and2', 6.2, 1.0, ['P2', 'G1', 'T3A']); G(S, 'T3B', 'and3', 6.2, 2.0, ['P2', 'P1', 'G0', 'T3B']); G(S, 'T3C', 'and4', 6.2, 3.0, ['P2', 'P1', 'P0', 'CIN', 'T3C']); G(S, 'C3', 'or4', 7.8, 2.0, ['G2', 'T3A', 'T3B', 'T3C', 'C3']);
    G(S, 'T4A', 'and2', 6.2, 4.4, ['P3', 'G2', 'T4A']); G(S, 'T4B', 'and3', 6.2, 5.4, ['P3', 'P2', 'G1', 'T4B']); G(S, 'T4C', 'and4', 6.2, 6.6, ['P3', 'P2', 'P1', 'G0', 'T4C']);
    G(S, 'T4D', 'and4', 6.2, 7.8, ['P3', 'P2', 'P1', 'P0', 'PP']); G(S, 'T4E', 'and2', 7.6, 7.8, ['PP', 'CIN', 'T4E']);
    G(S, 'C4A', 'or4', 9.2, 5.6, ['G3', 'T4A', 'T4B', 'T4C', 'U4']); G(S, 'C4B', 'or2', 10.6, 6.4, ['U4', 'T4E', 'C4']);
    G(S, 'S0', 'xor2', 9.2, -2.4, ['P0', 'CIN', 'S0']); G(S, 'S1', 'xor2', 9.2, -1.0, ['P1', 'C1', 'S1']); G(S, 'S2', 'xor2', 9.6, 1.0, ['P2', 'C2', 'S2']); G(S, 'S3', 'xor2', 9.6, 2.6, ['P3', 'C3', 'S3']);
    probes(S, 'B0', 'B1', 'B2', 'B3', 'CIN', 'S0', 'S1', 'S2', 'S3', 'C4');
    S.note('P = A xor B, G = A and B per bit; C1..C4 come straight from P, G and Cin in two gate levels (no rippling).');
  });

  def({ slug: 'bcd-adder-one-digit', category: cat, name: 'BCD adder for one decimal digit (binary adder plus +6 correction)',
    description: 'A binary adder cannot add decimal digits: 7 + 5 gives 1100, not 12. Whenever the 4-bit sum exceeds 9 (carry out, or bit 3 with bit 2 or bit 1) the circuit adds 6 (0110) with a second small adder and raises the decimal carry, so 7 + 5 comes out as carry 1, digit 2. The digit A = 7 is fixed, B steps 1 to 9 on a counter (a plain 4-bit counter with no reset: its first clock edge at t = 0 takes it from 0 to 1, and the 9 ms run stops before B = 10 to 15, which are not decimal digits).',
    sim: ms(18) }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: ['Binary adder', 'Decimal correction'] }, { 'Binary adder': [/^F[0-3]/], 'Decimal correction': ['D1', 'D2', 'DC', 'H1X', 'H1A', /^F4/, 'H3X', 'B0b'] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    const a = [1, 1, 1, 0]; const A = (i) => (a[i] ? 'VCC' : 0);
    fa(S, 'F0', 3.2, -2.4, A(0), 'B0', 0, 'Z0', 'K1'); fa(S, 'F1', 3.2, -0.6, A(1), 'B1', 'K1', 'Z1', 'K2');
    fa(S, 'F2', 3.2, 1.2, A(2), 'B2', 'K2', 'Z2', 'K3'); fa(S, 'F3', 3.2, 3.0, A(3), 'B3', 'K3', 'Z3', 'K');
    G(S, 'D1', 'and2', 7.0, 4.6, ['Z3', 'Z2', 'D1']); G(S, 'D2', 'and2', 7.0, 5.8, ['Z3', 'Z1', 'D2']); G(S, 'DC', 'or3', 8.4, 5.0, ['K', 'D1', 'D2', 'CY']);
    G(S, 'H1X', 'xor2', 9.8, -1.0, ['Z1', 'CY', 'S1']); G(S, 'H1A', 'and2', 9.8, 0.2, ['Z1', 'CY', 'E1']);
    fa(S, 'F4', 9.8, 1.6, 'Z2', 'CY', 'E1', 'S2', 'E2');
    G(S, 'H3X', 'xor2', 13.6, 2.6, ['Z3', 'E2', 'S3']);
    G(S, 'B0b', 'buf', 9.8, -2.4, ['Z0', 'S0']);
    probes(S, 'B0', 'B1', 'B2', 'B3', 'S0', 'S1', 'S2', 'S3', 'CY');
    S.note('Z = A + B in binary; CY = K or (Z3 and Z2) or (Z3 and Z1) flags a sum above 9; S = Z + 0110 when CY = 1.');
  });

  def({ slug: 'full-subtractor-gates', category: cat, name: 'Full subtractor from gates (difference and borrow)',
    description: 'A - B - Bin: the difference is the three-way XOR, and a borrow is needed when B (plus an incoming borrow) is larger than A: Bout = NOT(A)·B + NOT(A xor B)·Bin. All eight combinations of A, B and Bin run in turn, from 0 - 0 - 0 = 0 up to 1 - 1 - 1 = 1 with borrow.',
    sim: ms(8) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B', 'BIN'], 0, 0); SUP(S, 0, 3.2);
    G(S, 'X1', 'xor2', 1.8, 0, ['A', 'B', 'X']); G(S, 'X2', 'xor2', 3.2, 0, ['X', 'BIN', 'D']);
    G(S, 'N1', 'inv', 1.8, 1.4, ['A', 'NA']); G(S, 'A1', 'and2', 3.2, 1.4, ['NA', 'B', 'T1']);
    G(S, 'N2', 'inv', 1.8, 2.8, ['X', 'NX']); G(S, 'A2', 'and2', 3.2, 2.8, ['NX', 'BIN', 'T2']);
    G(S, 'O1', 'or2', 4.8, 2.1, ['T1', 'T2', 'BOUT']);
    probes(S, 'A', 'B', 'BIN', 'D', 'BOUT');
    S.note('D = A xor B xor Bin; Bout = NOT(A)·B + NOT(A xor B)·Bin. Compare with the full adder: only NOT(A) differs.');
  });

  def({ slug: 'decoder-2to4-nand-with-enable', category: cat, name: '2-to-4 line decoder with enable, active-low NAND outputs',
    description: 'Two address bits and an enable choose exactly one of four active-low outputs: Y0 = NAND(EN, NOT A, NOT B), and so on. With EN = 0 every output stays high. A, B and EN step through all eight combinations; it is the building block of memory chip-select logic and the 74HC139.',
    sim: ms(8) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B', 'EN'], 0, 0); SUP(S, 0, 3.2);
    G(S, 'NA', 'inv', 1.8, -0.8, ['A', 'NA']); G(S, 'NB', 'inv', 1.8, 0.8, ['B', 'NB']);
    G(S, 'G0', 'nand3', 3.4, -1.8, ['EN', 'NA', 'NB', 'Y0']); G(S, 'G1', 'nand3', 3.4, -0.3, ['EN', 'A', 'NB', 'Y1']);
    G(S, 'G2', 'nand3', 3.4, 1.2, ['EN', 'NA', 'B', 'Y2']); G(S, 'G3', 'nand3', 3.4, 2.7, ['EN', 'A', 'B', 'Y3']);
    probes(S, 'A', 'B', 'EN', 'Y0', 'Y1', 'Y2', 'Y3');
    S.note('Exactly one output is low while EN = 1: Y0 for AB = 00, Y1 for 01 (A = 1), Y2 for 10, Y3 for 11.');
  });

  def({ slug: 'priority-encoder-8to3-gates', category: cat, name: '8-to-3 priority encoder from gates',
    description: 'Eight request lines I0 to I7 become the 3-bit number of the highest active request; lower requests are ignored. Y2 = I4+I5+I6+I7, Y1 and Y0 follow the priority terms, V says whether any line is active. Two 4-bit counters drive all 256 input patterns, so every priority case is exercised.',
    sim: { dt: 2e-6, speed: 2.56e-3 / 10, vRange: 5, simulate: { stop: 256 * 1e-4 + 2e-4, maxStep: 4e-6 } } }, c => {
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: true }, { 'Inverters and Y2': [/^N\d/, 'Y2G'], 'Y1 logic': ['O23', 'A1', 'Y1G'], 'Y0 and valid': ['A5', 'A3', 'A1b', 'Y0G', 'VG'] });
    SQ(S, 'VCLK', 'CLK', 1e4, 0, 0); SQ(S, 'VCK2', 'CK2', 1e4 / 16, 0, 1.0); SUP(S, 0, 2.2);
    S.p('C1', 'counter4', 1.6, -0.2, 'r', ['CLK', 'I0', 'I1', 'I2', 'I3']); S.p('C2', 'counter4', 1.6, 1.8, 'r', ['CK2', 'I4', 'I5', 'I6', 'I7']);
    G(S, 'Y2G', 'or4', 3.4, -2.0, ['I4', 'I5', 'I6', 'I7', 'Y2']);
    G(S, 'N4', 'inv', 3.4, -0.6, ['I4', 'N4']); G(S, 'N5', 'inv', 3.4, 0.5, ['I5', 'N5']); G(S, 'N6', 'inv', 3.4, 1.6, ['I6', 'N6']);
    G(S, 'N2', 'inv', 3.4, 2.7, ['I2', 'N2']); G(S, 'N3', 'inv', 3.4, 3.8, ['I3', 'N3']);
    G(S, 'O23', 'or2', 5.0, 2.7, ['I2', 'I3', 'O23']); G(S, 'A1', 'and3', 6.6, 2.0, ['N4', 'N5', 'O23', 'T1']);
    G(S, 'Y1G', 'or3', 8.4, 0.6, ['I6', 'I7', 'T1', 'Y1']);
    G(S, 'A5', 'and2', 5.0, 0.0, ['N6', 'I5', 'T5']); G(S, 'A3', 'and3', 6.6, 3.6, ['N6', 'N4', 'I3', 'T3']);
    G(S, 'A1b', 'and4', 6.6, 5.2, ['N6', 'N4', 'N2', 'I1', 'T1b']);
    G(S, 'Y0G', 'or4', 8.4, 3.4, ['I7', 'T5', 'T3', 'T1b', 'Y0']);
    G(S, 'VG', 'or8', 5.0, 7.0, ['I0', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'V']);
    probes(S, 'I0', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'Y0', 'Y1', 'Y2', 'V');
    S.note('Y = index of the highest set input (0 to 7); V = 1 when any input is set. Both counters together visit all 256 patterns.');
  });

  def({ slug: 'barrel-shifter-4bit-multiplexers', category: cat, name: '4-bit barrel shifter from two stages of 2-to-1 multiplexers',
    description: 'A barrel shifter moves a word by any amount in one step: the first stage of four 2-to-1 multiplexers (one 74157) shifts left by 0 or 1 (control S0), the second by 0 or 2 (control S1), so shifts of 0 to 3 positions need only eight multiplexer cells and no clock. The data word is 1011; the shift amount counts 0, 1, 2, 3 and zeros fill in from the right.',
    sim: ms(4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SQ(S, 'VS0', 'S0', F, 0, 0); SQ(S, 'VS1', 'S1', F / 2, 0, 0.9); SUP(S, 0, 2.0);
    const d = [1, 1, 0, 1]; const D = (i) => (i < 0 ? 0 : d[i] ? 'VCC' : 0); // D = 1011b: d3 d2 d1 d0 = 1 0 1 1
    // 74157 pin order: S, 1A, 1B, 1Y, 2A, 2B, 2Y, GND, 3Y, 3B, 3A, 4Y, 4B, 4A, nG, VCC ; Y = S ? B : A
    S.p('U1', 'logic', 2.2, 0, 'r', ['S0', D(0), 0, 'M0', D(1), D(0), 'M1', 0, 'M2', D(1), D(2), 'M3', D(2), D(3), 0, 'VCC'], {}, '157');
    S.p('U2', 'logic', 4.4, 0, 'r', ['S1', 'M0', 0, 'Y0', 'M1', 0, 'Y1', 0, 'Y2', 'M0', 'M2', 'Y3', 'M1', 'M3', 0, 'VCC'], {}, '157');
    probes(S, 'S0', 'S1', 'M0', 'M1', 'M2', 'M3', 'Y0', 'Y1', 'Y2', 'Y3');
    S.note('Stage 1 shifts left by S0 (M = D << S0), stage 2 by 2 x S1: Y = (1011b << (S0 + 2 S1)) and 1111b, zeros in from the right.');
  });

  def({ slug: 'parity-tree-8bit-xor', category: cat, name: '8-bit parity generator: a balanced tree of seven XOR gates',
    description: 'The XOR of all bits is 1 when an odd number of them are 1. Pairs, then pairs of pairs, then the last two combine in a tree three gates deep (a chain of seven would be seven deep), so the parity output is a fast even-parity check for a byte. Two counters present all 256 bytes; the output matches the count of ones modulo 2 each time.',
    sim: { dt: 2e-6, speed: 2.56e-3 / 10, vRange: 5, simulate: { stop: 256 * 1e-4 + 2e-4, maxStep: 4e-6 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SQ(S, 'VCLK', 'CLK', 1e4, 0, 0); SQ(S, 'VCK2', 'CK2', 1e4 / 16, 0, 1.0); SUP(S, 0, 2.2);
    S.p('C1', 'counter4', 1.6, -0.2, 'r', ['CLK', 'D0', 'D1', 'D2', 'D3']); S.p('C2', 'counter4', 1.6, 1.8, 'r', ['CK2', 'D4', 'D5', 'D6', 'D7']);
    for (let k = 0; k < 4; k++) G(S, 'XA' + k, 'xor2', 3.4, -1.6 + k * 1.4, ['D' + 2 * k, 'D' + (2 * k + 1), 'PA' + k]);
    G(S, 'XB0', 'xor2', 5.0, -0.9, ['PA0', 'PA1', 'PB0']); G(S, 'XB1', 'xor2', 5.0, 1.9, ['PA2', 'PA3', 'PB1']);
    G(S, 'XC', 'xor2', 6.6, 0.5, ['PB0', 'PB1', 'PAR']);
    probes(S, 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'PAR');
    S.note('PAR = 1 for an odd number of ones in D0..D7. Tree depth 3 instead of 7 for a chain of XOR gates.');
  });

  def({ slug: 'equality-comparator-4bit-xnor', category: cat, name: '4-bit equality comparator: four XNOR gates and an AND',
    description: 'Each XNOR gate says whether one pair of bits matches; the AND of the four results is 1 only when the two words are identical. The word A is fixed at 1010 (10) and B counts from 0 to 15: EQ pulses high for exactly one count, when B = 10.',
    sim: ms(32) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    const a = [0, 1, 0, 1]; for (let i = 0; i < 4; i++) G(S, 'XN' + i, 'xnor2', 3.4, -1.8 + i * 1.4, [a[i] ? 'VCC' : 0, 'B' + i, 'E' + i]);
    G(S, 'AND', 'and4', 5.2, -0.2, ['E0', 'E1', 'E2', 'E3', 'EQ']);
    probes(S, 'B0', 'B1', 'B2', 'B3', 'EQ');
    S.note('A = 1010 is wired to the XNOR inputs (VCC / ground). EQ is high only in the 11th count (B = 10).');
  });

  def({ slug: 'excess-3-code-converter-gates', category: cat, name: 'BCD to excess-3 code converter from gates',
    description: 'Excess-3 is BCD plus three, a self-complementing code used in early decimal machines: the nines\' complement is a plain bit inversion. Four small expressions do the conversion: Y0 = NOT x0, Y1 = x1 xnor x0, Y2 = x2 xor (x1 + x0), Y3 = x3 + x2 (x1 + x0). A counter feeds the digits 0 to 9; each result is the input plus 3.',
    sim: ms(16) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    S.p('CNT', 'counter4', 1.6, 0.4, 'r', ['CLK', 'X0', 'X1', 'X2', 'X3']);
    G(S, 'N0', 'inv', 3.4, -1.8, ['X0', 'Y0']); G(S, 'XN', 'xnor2', 3.4, -0.4, ['X1', 'X0', 'Y1']);
    G(S, 'O1', 'or2', 3.4, 1.0, ['X1', 'X0', 'O']); G(S, 'XO', 'xor2', 5.0, 1.0, ['X2', 'O', 'Y2']);
    G(S, 'A1', 'and2', 5.0, 2.4, ['X2', 'O', 'T']); G(S, 'O2', 'or2', 6.6, 2.4, ['X3', 'T', 'Y3']);
    probes(S, 'X0', 'X1', 'X2', 'X3', 'Y0', 'Y1', 'Y2', 'Y3');
    S.note('Y = X + 3 for X = 0..9 (the counter runs on to 15, where the code is not defined).');
  });

  def({ slug: 'edge-triggered-d-flip-flop-six-nand', category: cat, name: 'Positive-edge D flip-flop from six NAND gates',
    description: 'The classic 7474 core: two cross-coupled NAND pairs and an output latch. While CLK is low the two inner nodes are held at 1 and 0 according to D; the rising edge of CLK lets one of them through and the output latch keeps the value, so Q takes the value D had at the edge and ignores D afterwards. D changes between the edges and the output only moves on rising edges.',
    sim: { dt: 5e-6, speed: 4e-4, vRange: 5, simulate: { stop: 8e-3, maxStep: 1e-5 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SQ(S, 'VCLK', 'CLK', 500, 0, 0, { vlo: 0, vhi: 5 });
    S.V('VD', 'vpwl', 'D', 0, { points: [[0, 0], [0.8e-3, 0], [0.8e-3 + 1e-6, 5], [2.9e-3, 5], [2.9e-3 + 1e-6, 0], [3.3e-3, 0], [3.3e-3 + 1e-6, 5], [3.5e-3, 5], [3.5e-3 + 1e-6, 0], [4.9e-3, 0], [4.9e-3 + 1e-6, 5], [1, 5]] }, 0, 1.2);
    SUP(S, 0, 2.6);
    G(S, 'N1', 'nand2', 2.0, -1.8, ['N4', 'N2', 'N1']); G(S, 'N2', 'nand2', 2.0, -0.4, ['N1', 'CLK', 'N2']);
    G(S, 'N3', 'nand3', 2.0, 1.2, ['N2', 'CLK', 'N4', 'N3']); G(S, 'N4', 'nand2', 2.0, 2.8, ['N3', 'D', 'N4']);
    G(S, 'N5', 'nand2', 4.0, -0.2, ['N2', 'QB', 'Q']); G(S, 'N6', 'nand2', 4.0, 1.6, ['Q', 'N3', 'QB']);
    probes(S, 'CLK', 'D', 'Q', 'QB');
    S.note('Rising edges at 0, 2, 4, 6 ms. D is 0, 1, 0, 1 at those edges, so Q goes 0, 1, 0, 1 and holds in between,',
      'even though D glitches high between the edges at 3.3 ms.');
  });

  def({ slug: 'full-adder-nine-nand-gates', category: cat, name: 'Full adder from nine NAND gates only',
    description: 'NAND is universal, and the most economical full adder uses just nine two-input NANDs: four make the XOR of A and B, four more make the sum with the carry-in, and the ninth merges the two intermediate terms into the carry-out. A, B and Cin run through all eight combinations; Sum and Cout give the binary result.',
    sim: ms(8) }, c => {
    const S = sch(c, { ...OPT, labels: ['VCC'] });
    SWEEP(S, ['A', 'B', 'CIN'], 0, 0); SUP(S, 0, 3.2);
    G(S, 'N1', 'nand2', 1.8, -1.0, ['A', 'B', 'W1']); G(S, 'N2', 'nand2', 3.2, -2.2, ['A', 'W1', 'W2']); G(S, 'N3', 'nand2', 3.2, 0.2, ['B', 'W1', 'W3']);
    G(S, 'N4', 'nand2', 4.6, -1.0, ['W2', 'W3', 'W4']);
    G(S, 'N5', 'nand2', 6.0, -1.0, ['W4', 'CIN', 'W5']); G(S, 'N6', 'nand2', 7.4, -2.2, ['W4', 'W5', 'W6']); G(S, 'N7', 'nand2', 7.4, 0.2, ['CIN', 'W5', 'W7']);
    G(S, 'N8', 'nand2', 8.8, -1.0, ['W6', 'W7', 'SUM']); G(S, 'N9', 'nand2', 7.4, 1.8, ['W1', 'W5', 'COUT']);
    probes(S, 'A', 'B', 'CIN', 'SUM', 'COUT');
    S.note('N1..N4 build A xor B; N5..N8 add Cin to it; N9 = NAND(W1, W5) is the carry: (A and B) or (Cin and (A xor B)).');
  });
}

const tt = (R, per, n, ins, fn, o) => R.truth(per, n, ins, fn, o);
export const checks = {
  'diode-logic-and-or-gates': R => tt(R, P, 4, ['A', 'B'], ([a, b]) => ({ AND: a & b, OR: a | b })),
  'ecl-or-nor-gate-differential-pair': R => tt(R, P, 4, ['A', 'B'], ([a, b]) => ({ OR: a | b, NOR: 1 - (a | b) }), { thr: -1.3 }),
  'nmos-depletion-load-nand-nor-gates': R => tt(R, P, 4, ['A', 'B'], ([a, b]) => ({ NAND: 1 - (a & b), NOR: 1 - (a | b) })),
  'pseudo-nmos-nor3-gate': R => tt(R, P, 8, ['A', 'B', 'C'], ([a, b, c]) => ({ NOR3: 1 - (a | b | c) })),
  'cmos-aoi21-gate': R => tt(R, P, 8, ['A', 'B', 'C'], ([a, b, c]) => ({ Y: 1 - ((a & b) | c) })),
  'cmos-mux-2to1-transmission-gates': R => tt(R, P, 8, ['A', 'B', 'S'], ([a, b, s]) => ({ Y: s ? b : a })),
  'cmos-domino-and-gate': R => { const bad = []; const A = [0, 1, 0, 1, 1, 0, 1, 0, 1, 1], B = [0, 0, 1, 1, 1, 0, 1, 1, 0, 1]; for (let k = 1; k < 10; k++) { const t = 100e-6 * k + 45e-6; const want = A[k] & B[k]; if (R.b('Y', t) !== want) bad.push(`cycle ${k}: Y = ${R.b('Y', t)}, A = ${A[k]} B = ${B[k]}`); if (R.v('X', 100e-6 * k + 95e-6) < 4.5) bad.push(`cycle ${k}: X not precharged`); } return bad; },
  'cmos-sr-latch-from-nor-transistors': R => [[0.9e-3, 1], [1.9e-3, 1], [2.9e-3, 0], [3.9e-3, 0], [4.3e-3, 1], [4.55e-3, 1], [4.9e-3, 0], [5.5e-3, 0]].flatMap(([t, q]) => R.b('Q', t) === q && R.b('QB', t) === 1 - q ? [] : [`t=${t}: Q = ${R.b('Q', t)} QB = ${R.b('QB', t)}, expected Q = ${q}`]),
  'carry-lookahead-adder-4bit': R => R.each(1 / F, 32, t => { const b = word(R, ['B0', 'B1', 'B2', 'B3'], t), ci = R.b('CIN', t), s = word(R, ['S0', 'S1', 'S2', 'S3', 'C4'], t); return s === 11 + b + ci ? undefined : `B=${b} Cin=${ci} sum=${s}, expected ${11 + b + ci}`; }),
  'bcd-adder-one-digit': R => R.each(1 / F, 9, (t, k) => { const b = word(R, ['B0', 'B1', 'B2', 'B3'], t); if (b !== k + 1) return `B = ${b} at step ${k}: the run must show B = 1 to 9`; if (b > 9) return undefined; const want = 7 + b; const got = R.b('CY', t) * 10 + word(R, ['S0', 'S1', 'S2', 'S3'], t); return got === want ? undefined : `B=${b} result ${got}, expected ${want}`; }, { phase: 0.5 }),
  'full-subtractor-gates': R => tt(R, P, 8, ['A', 'B', 'BIN'], ([a, b, bi]) => { const d = a - b - bi; return { D: d & 1, BOUT: d < 0 ? 1 : 0 }; }),
  'decoder-2to4-nand-with-enable': R => tt(R, P, 8, ['A', 'B', 'EN'], ([a, b, en]) => { const k = a + 2 * b; return { Y0: 1 - (en & (k === 0)), Y1: 1 - (en & (k === 1)), Y2: 1 - (en & (k === 2)), Y3: 1 - (en & (k === 3)) }; }),
  'priority-encoder-8to3-gates': R => R.each(1e-4, 256, t => { const I = [0, 1, 2, 3, 4, 5, 6, 7].map(i => R.b('I' + i, t)); let hi = -1; I.forEach((v, i) => { if (v) hi = i; }); const y = word(R, ['Y0', 'Y1', 'Y2'], t), v = R.b('V', t); return hi < 0 ? (v === 0 ? undefined : 'V set with no request') : (y === hi && v === 1 ? undefined : `I=${I.join('')} Y=${y} V=${v}, expected ${hi}`); }, { phase: 0.9 }),
  'barrel-shifter-4bit-multiplexers': R => R.each(P, 4, t => { const s = R.b('S0', t) + 2 * R.b('S1', t); const want = (11 << s) & 15; const got = word(R, ['Y0', 'Y1', 'Y2', 'Y3'], t); return got === want ? undefined : `shift ${s}: Y=${got}, expected ${want}`; }),
  'parity-tree-8bit-xor': R => R.each(1e-4, 256, t => { let n = 0; for (let i = 0; i < 8; i++) n += R.b('D' + i, t); return R.b('PAR', t) === (n & 1) ? undefined : `ones=${n} PAR=${R.b('PAR', t)}`; }),
  'equality-comparator-4bit-xnor': R => R.each(1 / F, 16, t => { const b = word(R, ['B0', 'B1', 'B2', 'B3'], t); return R.b('EQ', t) === +(b === 10) ? undefined : `B=${b} EQ=${R.b('EQ', t)}`; }),
  'excess-3-code-converter-gates': R => R.each(1 / F, 10, t => { const x = word(R, ['X0', 'X1', 'X2', 'X3'], t); if (x > 9) return undefined; const y = word(R, ['Y0', 'Y1', 'Y2', 'Y3'], t); return y === x + 3 ? undefined : `X=${x} Y=${y}, expected ${x + 3}`; }),
  'edge-triggered-d-flip-flop-six-nand': R => [...R.clocked('CLK', ['D'], (before) => ({ Q: before.D, QB: 1 - before.D }), { settle: 2e-5, setup: 5e-5 }), ...[[2.1e-3, 3.9e-3], [4.1e-3, 5.9e-3]].flatMap(([a, b]) => { const w = R.win('Q', a, b); return w.max - w.min < 0.5 ? [] : [`Q moved between edges ${a}..${b}`]; })],
  'full-adder-nine-nand-gates': R => tt(R, P, 8, ['A', 'B', 'CIN'], ([a, b, c]) => { const t = a + b + c; return { SUM: t & 1, COUT: t >> 1 }; }),
};
