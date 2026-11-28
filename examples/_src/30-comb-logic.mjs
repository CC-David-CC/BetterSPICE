import { withLay, clocked } from './_lay.mjs';
import { sweep, halfAdder, fullAdder, mux2 } from './_blocks.mjs';
import { hsch } from './_hier.mjs';
import { OPT, COL as HCOL, SQ, SUP, G, LEDH, FA, probes as hprobes } from './_hgates.mjs';

// Combinational logic. Gate pins (rotation 'r'): 2-input in1 (-3,-1) in2 (-3,1) out (3,0); inv in (-3,0) out (3,0).
// Truth-table sweeps use square waves at f, f/2, f/4 ... so one pass through all input combinations takes 2^n / f.
// Sources sit in a row at the top (y = 4), the logic below (y >= 12); constants are the nets VCC / GND.
const F = 1000;
const COL = ['red', 'green', 'yellow', 'blue', 'orange', 'white', 'red', 'green'];
const ms = (n, f = F) => ({ dt: 5e-6, speed: 0.5 / f, vRange: 5, simulate: { stop: n * 0.5 / f, maxStep: 1e-5 } }); // n states of a truth-table sweep, one per second
const CLK = (L, x, y, f = F, net = 'CLK') => L.vsq('VCLK', x, y, net, f);

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Combinational logic';

  def({ slug: 'all-gates-truth-table', category: cat, name: 'All basic gates side by side',
    description: 'Two square waves (A at 1 kHz, B at 500 Hz) step through all four input combinations. AND, OR, NAND, NOR, XOR and XNOR each show their truth table on an LED: open the logic analyzer to compare the traces.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6);
    const kinds = ['and2', 'or2', 'nand2', 'nor2', 'xor2', 'xnor2'];
    kinds.forEach((k, i) => {
      const x = i < 3 ? 22 : 52, y = 12 + (i % 3) * 7;
      L.gate('U' + (i + 1), k, [x, y], ['A', 'B', 'Y' + (i + 1)]);
      L.ledh('D' + (i + 1), x + 6, y, 'Y' + (i + 1), COL[i]);
      L.probe(k.slice(0, -1).toUpperCase(), 'Y' + (i + 1));
    });
    L.probe('A', 'A').probe('B', 'B');
  });

  def({ slug: 'nand-universal', category: cat, name: 'NAND is universal: NOT, AND, OR from NAND gates',
    description: 'Any logic function can be built from NAND gates alone. A NAND with its inputs tied together is a NOT. A NAND followed by that NOT is an AND. Inverting both inputs of a NAND gives an OR. A and B step through all four combinations.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6);
    L.gate('U1', 'nand2', [20, 14], ['A', 'A', 'NOTA']);                       // NOT
    L.ledh('D1', 26, 14, 'NOTA', 'red');
    L.gate('U2', 'nand2', [20, 22], ['A', 'B', 'N2']);                         // AND = NOT(NAND)
    L.gate('U3', 'nand2', [32, 22], ['N2', 'N2', 'AND']);
    L.ledh('D2', 38, 22, 'AND', 'green');
    L.gate('U4', 'nand2', [20, 30], ['A', 'A', 'NA']);                         // OR = NAND(NOT A, NOT B)
    L.gate('U5', 'nand2', [20, 34], ['B', 'B', 'NB']);
    L.gate('U6', 'nand2', [32, 32], ['NA', 'NB', 'OR']);
    L.ledh('D3', 38, 32, 'OR', 'yellow');
    L.probe('A', 'A').probe('B', 'B').probe('NOT A', 'NOTA').probe('AND', 'AND').probe('OR', 'OR');
  });

  def({ slug: 'half-adder', category: cat, name: 'Half adder',
    description: 'An XOR gate gives the sum bit and an AND gate the carry: 1 + 1 = 10 in binary. A and B count through 00, 01, 10, 11 while the LEDs show SUM and CARRY.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6);
    halfAdder(L, 'H', 22, 12, 'A', 'B', 'SUM', 'CARRY');
    L.ledh('D1', 28, 12, 'SUM', 'green');
    L.ledh('D2', 28, 17, 'CARRY', 'red');
    L.probe('A', 'A').probe('B', 'B').probe('SUM', 'SUM').probe('CARRY', 'CARRY');
  });

  def({ slug: 'full-adder', category: cat, name: 'Full adder',
    description: 'Two half adders and an OR gate add A + B + carry-in. All eight input combinations run in turn. The sum and carry-out LEDs show the binary result, from 0 + 0 + 0 = 00 up to 1 + 1 + 1 = 11.',
    sim: ms(8) }, L => {
    sweep(L, ['A', 'B', 'CIN'], F, 3, 4, 6);
    fullAdder(L, 'F', 22, 14, 'A', 'B', 'CIN', 'SUM', 'COUT');
    L.ledh('D1', 52, 14, 'SUM', 'green');
    L.ledh('D2', 52, 19, 'COUT', 'red');
    L.probe('A', 'A').probe('B', 'B').probe('Cin', 'CIN').probe('SUM', 'SUM').probe('COUT', 'COUT');
  });

  def0({ slug: 'ripple-carry-adder-4bit', category: cat, name: '4-bit ripple-carry adder',
    description: 'Four full adders chained carry-to-carry add the constant A = 0110 (6) to a counter B that runs 0 to 15. S3..S0 and the carry out show 6 + B in binary. The carry has to ripple through every stage, which is why long adders are slow.',
    sim: { dt: 5e-6, speed: 1e-3, vRange: 5, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, c => {
    // four bit sheets (full adder + sum LED each); the clock, supply, counter and carry LED stay on the top sheet
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: true }, Object.fromEntries([0, 1, 2, 3].map(i => ['Bit ' + i, [new RegExp('^F' + i), 'D' + i, 'RD' + i]])));
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    S.p('UC', 'counter4', 1.6, 0.4, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    const A = [0, 'VCC', 'VCC', 0];
    for (let i = 0; i < 4; i++) { FA(S, 'F' + i, 3.4, -3.2 + i * 2.6, A[i], 'B' + i, i ? 'C' + i : 0, 'S' + i, 'C' + (i + 1)); LEDH(S, 'D' + i, 9.4, -3.0 + i * 2.6, 'S' + i, HCOL[i]); }
    LEDH(S, 'DC', 9.4, 7.6, 'C4', 'white');
    hprobes(S, 'B0', 'B1', 'B2', 'B3', 'S0', 'S1', 'S2', 'S3', 'C4');
  });

  def0({ slug: 'adder-subtractor-4bit', category: cat, name: '4-bit adder / subtractor',
    description: 'XOR gates in front of one adder input flip B when M = 1, and M also feeds the carry-in: that adds the two’s complement, so S = A - B. A is fixed at 0101 (5), B counts 0 to 15 twice. M is a square wave that starts high, so the first 16 ms are A - B and the next 16 ms A + B.',
    sim: { dt: 5e-6, speed: 2e-3, vRange: 5, simulate: { stop: 32e-3, maxStep: 1e-5 } } }, c => {
    // four bit sheets (XOR on B, full adder, sum LED); the clocks, supply and counter stay on the top sheet
    const S = hsch(c, { ...OPT, labels: ['VCC', 'M'], fit: true }, Object.fromEntries([0, 1, 2, 3].map(i => ['Bit ' + i, ['XB' + i, new RegExp('^F' + i), 'D' + i, 'RD' + i]])));
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SQ(S, 'VM', 'M', F / 32, 0, 0.9); SUP(S, 0, 1.8);
    S.p('UC', 'counter4', 1.6, 0.4, 'r', ['CLK', 'B0', 'B1', 'B2', 'B3']);
    const A = ['VCC', 0, 'VCC', 0];
    for (let i = 0; i < 4; i++) {
      G(S, 'XB' + i, 'xor2', 3.4, -3.2 + i * 2.6, ['B' + i, 'M', 'X' + i]);
      FA(S, 'F' + i, 4.8, -3.2 + i * 2.6, A[i], 'X' + i, i ? 'C' + i : 'M', 'S' + i, 'C' + (i + 1));
      LEDH(S, 'D' + i, 9.6, -3.0 + i * 2.6, 'S' + i, HCOL[i]);
    }
    LEDH(S, 'DC', 9.6, 7.6, 'C4', 'white');
    hprobes(S, 'M', 'B0', 'B1', 'B2', 'B3', 'S0', 'S1', 'S2', 'S3', 'C4');
  });

  def({ slug: 'comparator-2bit', category: cat, name: '2-bit magnitude comparator',
    description: 'Gates compare A1A0 with B1B0 and light one of three LEDs: A > B, A = B or A < B. Equality uses XNOR gates. A > B is decided at the most significant bit first and only looked at the next bit when the top bits are equal. All 16 input pairs run in turn.',
    sim: ms(16) }, L => {
    sweep(L, ['A0', 'A1', 'B0', 'B1'], F, 3, 4, 6);
    L.gate('N1', 'inv', [24, 14], ['B1', 'NB1']);
    L.gate('N0', 'inv', [24, 19], ['B0', 'NB0']);
    L.gate('G1', 'and2', [36, 25], ['A1', 'NB1', 'GA']);
    L.gate('X1', 'xnor2', [36, 31], ['A1', 'B1', 'E1']);
    L.gate('X0', 'xnor2', [36, 37], ['A0', 'B0', 'E0']);
    L.gate('G2', 'and3', [36, 44], ['E1', 'A0', 'NB0', 'GB']);
    L.gate('OG', 'or2', [50, 27], ['GA', 'GB', 'GT']);
    L.gate('EQ', 'and2', [50, 35], ['E1', 'E0', 'EQ']);
    L.gate('LT', 'nor2', [64, 31], ['GT', 'EQ', 'LT']);
    L.ledh('D1', 70, 22, 'GT', 'green'); L.ledh('D2', 70, 27, 'EQ', 'yellow'); L.ledh('D3', 70, 32, 'LT', 'red');
    ['A0', 'A1', 'B0', 'B1', 'GT', 'EQ', 'LT'].forEach(n => L.probe(n === 'GT' ? 'A>B' : n === 'EQ' ? 'A=B' : n === 'LT' ? 'A<B' : n, n));
  });

  def0({ slug: 'comparator-4bit', category: cat, name: '4-bit magnitude comparator (7485 style)',
    description: 'A counter supplies A (0 to 15) and B is fixed at 1001 (9). XNOR gates find equal bit pairs. A > B is the OR of "this bit wins and every higher bit is equal" terms, the way a 7485 works. A=B lights for one count, A>B for the six counts above it.',
    sim: { dt: 5e-6, speed: 1e-3, vRange: 5, simulate: { stop: 16e-3, maxStep: 1e-5 } } }, c => {
    // the bit comparisons in two sheets, the decision gates and LEDs in a third
    const S = hsch(c, { ...OPT, labels: ['VCC'], fit: true }, { 'Bits 0 and 1': [/^(NB|XE|GG)[01]$/], 'Bits 2 and 3': [/^(NB|XE|GG)[23]$/], 'Decision': ['T2', 'T1', 'T0', 'OG', 'EQ', 'LT', 'D1', 'D2', 'D3', 'RD1', 'RD2', 'RD3'] });
    SQ(S, 'VCLK', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    S.p('UC', 'counter4', 1.6, 0.4, 'r', ['CLK', 'A0', 'A1', 'A2', 'A3']);
    const B = ['VCC', 0, 0, 'VCC'];
    for (let i = 0; i < 4; i++) {
      G(S, 'NB' + i, 'inv', 3.4, -2.4 + i * 1.4, [B[i], 'NB' + i]);              // inverted B for A > B terms
      G(S, 'XE' + i, 'xnor2', 4.8, -2.4 + i * 1.4, ['A' + i, B[i], 'E' + i]);
      G(S, 'GG' + i, 'and2', 6.2, -2.4 + i * 1.4, ['A' + i, 'NB' + i, 'W' + i]);
    }
    G(S, 'T2', 'and2', 8.0, -2.4, ['E3', 'W2', 'Q2']);
    G(S, 'T1', 'and3', 8.0, -1.0, ['E3', 'E2', 'W1', 'Q1']);
    G(S, 'T0', 'and4', 8.0, 0.6, ['E3', 'E2', 'E1', 'W0', 'Q0']);
    G(S, 'OG', 'or4', 9.6, -1.0, ['W3', 'Q2', 'Q1', 'Q0', 'GT']);
    G(S, 'EQ', 'and4', 9.6, 0.8, ['E0', 'E1', 'E2', 'E3', 'EQ']);
    G(S, 'LT', 'nor2', 11.2, 0, ['GT', 'EQ', 'LT']);
    LEDH(S, 'D1', 12.6, -1.0, 'GT', 'green'); LEDH(S, 'D2', 12.6, 0, 'EQ', 'yellow'); LEDH(S, 'D3', 12.6, 1.0, 'LT', 'red');
    ['A0', 'A1', 'A2', 'A3'].forEach(n => S.v(n, n));
    S.v('A>B', 'GT').v('A=B', 'EQ').v('A<B', 'LT');
  });
}

export const checks = {
  'all-gates-truth-table': R => R.truth(0.5 / F, 4, ['A', 'B'], ([a, b]) => { return { Y1: a & b, Y2: a | b, Y3: 1 - (a & b), Y4: 1 - (a | b), Y5: a ^ b, Y6: 1 - (a ^ b) }; }),
  'nand-universal': R => R.truth(0.5 / F, 4, ['A', 'B'], ([a, b]) => { return { NOTA: 1 - a, AND: a & b, OR: a | b }; }),
  'half-adder': R => R.truth(0.5 / F, 4, ['A', 'B'], ([a, b]) => { return { SUM: a ^ b, CARRY: a & b }; }),
  'full-adder': R => R.truth(0.5 / F, 8, ['A', 'B', 'CIN'], ([a, b, c]) => { const t = a + b + c; return { SUM: t & 1, COUT: t >> 1 }; }),
  'ripple-carry-adder-4bit': R => R.each(1 / F, 16, t => { const b = R.word(['B0', 'B1', 'B2', 'B3'], t), s = R.word(['S0', 'S1', 'S2', 'S3', 'C4'], t); return s === 6 + b ? undefined : `B=${b} sum=${s}`; }),
  'adder-subtractor-4bit': R => R.each(1 / F, 32, t => {
    const b = R.word(['B0', 'B1', 'B2', 'B3'], t), m = R.b('M', t), s = R.word(['S0', 'S1', 'S2', 'S3'], t), c = R.b('C4', t);
    const want = m ? (5 - b) & 15 : (5 + b) & 15, wc = m ? (5 >= b ? 1 : 0) : (5 + b > 15 ? 1 : 0);
    return s === want && c === wc ? undefined : `M=${m} B=${b} S=${s} C=${c}, expected ${want}/${wc}`;
  }),
  'comparator-2bit': R => R.truth(0.5 / F, 16, ['A0', 'A1', 'B0', 'B1'], ([a0, a1, b0, b1]) => { const a = a0 + 2 * a1, b = b0 + 2 * b1; return { GT: +(a > b), EQ: +(a === b), LT: +(a < b) }; }),
  'comparator-4bit': R => R.each(1 / F, 16, t => { const a = R.word(['A0', 'A1', 'A2', 'A3'], t), got = [R.b('GT', t), R.b('EQ', t), R.b('LT', t)].join(''); const want = [+(a > 9), +(a === 9), +(a < 9)].join(''); return got === want ? undefined : `A=${a} gt/eq/lt=${got}, expected ${want}`; }),
};
