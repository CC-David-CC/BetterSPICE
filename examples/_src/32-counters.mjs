import { withLay } from './_lay.mjs';
import { hsch } from './_hier.mjs';
import { OPT, SQ, SUP, G, LEDH, NAMED } from './_hgates.mjs';

// Counters and registers. dff pins (rotation 'r'): d (-3,-1) clk (-3,1) q (3,-1) qn (3,1).
// 74HC161 pins: left nclr clk a b c d enp nload ent at y -8 ... 8 (pitch 2), right qd qc qb qa rco.
const F = 1000;
const COL = ['red', 'yellow', 'green', 'blue', 'orange', 'white', 'red', 'green'];
const sim = (stop, speed, dt = 5e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const bus = (p, n) => Array.from({ length: n }, (_, i) => p + i);
const SUPPLY = (L) => L.supply(9, 4);

/** n flip-flops in a row from x0 (pitch dx) at y with LEDs below; spec(i) -> [d, clk, q, qn] nets. */
function ffRow(L, n, x0, y, dx, spec, ledNets, ledY = y + 7) {
  for (let i = 0; i < n; i++) {
    L.sym('F' + i, 'dff', [x0 + i * dx, y], 'r', {}, undefined, spec(i));
    if (ledNets) L.led('D' + i, x0 + i * dx + 2, ledY, ledNets[i], COL[i % COL.length]);
  }
}

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Counters and registers';

  def({ slug: 'ripple-counter-4bit-up', category: cat, name: '4-bit ripple up counter',
    description: 'Four D flip-flops each divide by two (inverted output fed back to D). The inverted output of each stage clocks the next, so the stages ripple: Q0 toggles every clock, Q1 every second clock and so on, and the LEDs count 0 to 15 in binary.',
    sim: sim(16e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    ffRow(L, 4, 22, 16, 14, i => ['N' + i, i ? 'N' + (i - 1) : 'CLK', 'Q' + i, 'N' + i], bus('Q', 4));
    probes(L, 'CLK', bus('Q', 4));
  });

  def({ slug: 'ripple-counter-4bit-down', category: cat, name: '4-bit ripple down counter',
    description: 'The same four toggling flip-flops, but each stage is clocked by the true output Q of the previous one instead of the inverted output: the count goes down from 15 to 0 and wraps. Swapping Q and Q-bar is all it takes to change the counting direction.',
    sim: sim(16e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    ffRow(L, 4, 22, 16, 14, i => ['N' + i, i ? 'Q' + (i - 1) : 'CLK', 'Q' + i, 'N' + i], bus('Q', 4));
    probes(L, 'CLK', bus('Q', 4));
  });

  def({ slug: 'sync-counter-3bit', category: cat, name: '3-bit synchronous counter',
    description: 'All flip-flops share the clock, so every output changes at the same moment and decoding the count never shows ripple glitches. Each stage toggles when all lower bits are 1: D0 = Q0′, D1 = Q1 ⊕ Q0, D2 = Q2 ⊕ (Q1·Q0).',
    sim: sim(8e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    L.gate('X1', 'xor2', [18, 20], ['Q1', 'Q0', 'D1']);
    L.gate('A1', 'and2', [18, 28], ['Q1', 'Q0', 'C']);
    L.gate('X2', 'xor2', [30, 28], ['Q2', 'C', 'D2']);
    L.sym('F0', 'dff', [44, 12], 'r', {}, undefined, ['N0', 'CLK', 'Q0', 'N0']);
    L.sym('F1', 'dff', [44, 21], 'r', {}, undefined, ['D1', 'CLK', 'Q1', undefined]);
    L.sym('F2', 'dff', [44, 30], 'r', {}, undefined, ['D2', 'CLK', 'Q2', undefined]);
    for (let i = 0; i < 3; i++) L.ledh('D' + i, 52, 11 + i * 9, 'Q' + i, COL[i]);
    probes(L, 'CLK', bus('Q', 3));
  });

  def({ slug: 'sync-up-down-counter', category: cat, name: 'Synchronous up/down counter',
    description: 'A direction input steers the toggle logic of a 3-bit synchronous counter: T1 = Q0 ⊕ DOWN and T2 = T1 · (Q1 ⊕ DOWN). With DOWN low it counts up, with DOWN high it counts down. DOWN flips every 8 clocks so you see one full up count and one full down count.',
    sim: sim(32e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F); L.vpu('VDN', 15, 4, 'DOWN', { v1: 0, v2: 5, delay: 8.3e-3, width: 8e-3, period: 16e-3, rise: 1e-8, fall: 1e-8 });
    L.gate('XA', 'xor2', [20, 20], ['Q0', 'DOWN', 'T1']);
    L.gate('XB', 'xor2', [20, 27], ['Q1', 'DOWN', 'U1']);
    L.gate('AA', 'and2', [32, 27], ['T1', 'U1', 'T2']);
    L.gate('X1', 'xor2', [32, 20], ['Q1', 'T1', 'D1']);
    L.gate('X2', 'xor2', [44, 27], ['Q2', 'T2', 'D2']);
    L.sym('F0', 'dff', [58, 12], 'r', {}, undefined, ['N0', 'CLK', 'Q0', 'N0']);
    L.sym('F1', 'dff', [58, 21], 'r', {}, undefined, ['D1', 'CLK', 'Q1', undefined]);
    L.sym('F2', 'dff', [58, 30], 'r', {}, undefined, ['D2', 'CLK', 'Q2', undefined]);
    for (let i = 0; i < 3; i++) L.ledh('D' + i, 66, 11 + i * 9, 'Q' + i, COL[i]);
    probes(L, 'CLK', 'DOWN', bus('Q', 3));
  });

  def({ slug: 'bcd-decade-counter-74hc161', category: cat, name: 'BCD decade counter (74HC161)',
    description: 'A 74HC161 binary counter becomes a decade counter by loading 0000 on the clock edge that follows count 9: nLOAD = NAND(Q3, Q0) detects 9. The outputs run 0 to 9 and repeat; counts 10 to 15 never appear.',
    sim: sim(20e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F); SUPPLY(L);
    L.logic('U1', '161', [32, 24], { nclr: 'VCC', clk: 'CLK', a: 'GND', b: 'GND', c: 'GND', d: 'GND', enp: 'VCC', ent: 'VCC', nload: 'NLD', qa: 'Q0', qb: 'Q1', qc: 'Q2', qd: 'Q3', rco: 'RCO', gnd: 'GND', vcc: 'VCC' });
    L.gate('N1', 'nand2', [16, 40], ['Q3', 'Q0', 'NLD']);
    for (let i = 0; i < 4; i++) L.ledh('D' + i, 42, 20 + i * 4, 'Q' + i, COL[i]);
    probes(L, 'CLK', bus('Q', 4), 'RCO');
  });

  def({ slug: 'divide-by-n-preset-counter', category: cat, name: 'Programmable divide-by-N counter',
    description: 'The carry output RCO of a 74HC161 reloads the counter with a preset value on the next clock. Preset 6 (0110) makes it count 6 to 15, ten states, so RCO pulses once every ten clocks: the input frequency divided by 10. Change the A..D tie-offs for another ratio N = 16 - preset.',
    sim: sim(30e-3, 3e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F); SUPPLY(L);
    L.logic('U1', '161', [32, 24], { nclr: 'VCC', clk: 'CLK', a: 'GND', b: 'VCC', c: 'VCC', d: 'GND', enp: 'VCC', ent: 'VCC', nload: 'NLD', qa: 'Q0', qb: 'Q1', qc: 'Q2', qd: 'Q3', rco: 'RCO', gnd: 'GND', vcc: 'VCC' });
    L.gate('N1', 'inv', [16, 40], ['RCO', 'NLD']);
    for (let i = 0; i < 4; i++) L.ledh('D' + i, 42, 20 + i * 4, 'Q' + i, COL[i]);
    L.ledh('DR', 42, 36, 'RCO', 'white');
    probes(L, 'CLK', bus('Q', 4), 'RCO');
  });

  def({ slug: 'gray-code-counter-3bit', category: cat, name: '3-bit Gray code counter',
    description: 'A synchronous counter whose output sequence 000, 001, 011, 010, 110, 111, 101, 100 changes exactly one bit per step, so a decoder or shaft encoder never sees a wrong intermediate value. Next-state logic: D0 = XNOR(Q1, Q2), D1 = Q0·Q2′ + Q1·Q0′, D2 = Q1·Q0′ + Q2·Q0.',
    sim: sim(16e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    L.gate('X0', 'xnor2', [20, 14], ['Q1', 'Q2', 'D0']);
    L.gate('N2', 'inv', [18, 22], ['Q2', 'NQ2']);
    L.gate('N0', 'inv', [18, 27], ['Q0', 'NQ0']);
    L.gate('A1', 'and2', [30, 23], ['Q0', 'NQ2', 'P1']);
    L.gate('A2', 'and2', [30, 29], ['Q1', 'NQ0', 'P2']);
    L.gate('A3', 'and2', [30, 35], ['Q2', 'Q0', 'P3']);
    L.gate('O1', 'or2', [42, 26], ['P1', 'P2', 'D1']);
    L.gate('O2', 'or2', [42, 33], ['P2', 'P3', 'D2']);
    L.sym('F0', 'dff', [58, 14], 'r', {}, undefined, ['D0', 'CLK', 'Q0', undefined]);
    L.sym('F1', 'dff', [58, 26], 'r', {}, undefined, ['D1', 'CLK', 'Q1', undefined]);
    L.sym('F2', 'dff', [58, 38], 'r', {}, undefined, ['D2', 'CLK', 'Q2', undefined]);
    for (let i = 0; i < 3; i++) L.ledh('D' + i, 66, 13 + i * 12, 'Q' + i, COL[i]);
    probes(L, 'CLK', bus('Q', 3));
  });

  def({ slug: 'johnson-counter-4stage', category: cat, name: 'Johnson (twisted ring) counter, 4 stages',
    description: 'A shift register whose last inverted output feeds the first input: 0000, 0001, 0011, 0111, 1111, 1110, 1100, 1000 and back, so four flip-flops make a mod-8 counter with only one bit changing per step.',
    sim: sim(16e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    ffRow(L, 4, 22, 16, 14, i => [i ? 'Q' + (i - 1) : 'N3', 'CLK', 'Q' + i, i === 3 ? 'N3' : undefined], bus('Q', 4));
    probes(L, 'CLK', bus('Q', 4));
  });

  def0({ slug: 'johnson-counter-decoded', category: cat, name: 'Johnson counter with decoded outputs',
    description: 'Each of the eight Johnson states is recognised by a two-input AND of adjacent bits, so eight LEDs light one at a time in a clean, glitch-free chaser: a "walking" LED sequence from just four flip-flops and eight AND gates.',
    sim: sim(16e-3, 1e-3) }, c => {
    // the four flip-flops, then the eight decoding gates with their LEDs in two sheets
    const S = hsch(c, { ...OPT, labels: [], fit: true }, { 'Flip-flops': [/^F\d$/], 'Decoder 0 to 3': [/^(G|D|RD)[0-3]$/], 'Decoder 4 to 7': [/^(G|D|RD)[4-7]$/] });
    SQ(S, 'VC', 'CLK', F, 0, 0);
    for (let i = 0; i < 4; i++) S.p('F' + i, 'dff', 2 + i * 1.4, 0, 'r', [i ? 'Q' + (i - 1) : 'N3', 'CLK', 'Q' + i, 'N' + i], {});
    // decode: state0 = N0 N3, state1 = Q0 N1, state2 = Q1 N2, state3 = Q2 N3, state4 = Q0 Q3, state5 = N0 Q1, state6 = N1 Q2, state7 = N2 Q3
    const dec = [['N0', 'N3'], ['Q0', 'N1'], ['Q1', 'N2'], ['Q2', 'N3'], ['Q0', 'Q3'], ['N0', 'Q1'], ['N1', 'Q2'], ['N2', 'Q3']];
    dec.forEach((d, i) => { G(S, 'G' + i, 'and2', 2 + (i % 4) * 2.2, 1.6 + Math.floor(i / 4) * 1.2, [d[0], d[1], 'S' + i]); LEDH(S, 'D' + i, 2.6 + (i % 4) * 2.2, 1.6 + Math.floor(i / 4) * 1.2, 'S' + i, COL[i % 8]); });
    ['CLK', 'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'].forEach(k => S.v(k, k));
  });

  def({ slug: 'ring-counter-self-start', category: cat, name: 'Self-starting ring counter',
    description: 'A one-hot ring counter circulates a single 1 through four flip-flops. Feeding D0 from NOR(Q0, Q1, Q2) instead of Q3 makes it self-correcting: from 0000 or any illegal pattern it falls into the single-1 sequence within a few clocks.',
    sim: sim(12e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    L.gate('G1', 'nor3', [16, 28], ['Q0', 'Q1', 'Q2', 'D0']);
    ffRow(L, 4, 38, 16, 14, i => [i ? 'Q' + (i - 1) : 'D0', 'CLK', 'Q' + i, undefined], bus('Q', 4));
    probes(L, 'CLK', bus('Q', 4));
  });

  def({ slug: 'shift-register-74hc164', category: cat, name: 'Serial-in parallel-out shift register 74HC164',
    description: 'A 74HC164 shifts the serial input one place to the right on every clock edge. A three-clock-wide pulse train on A walks through QA..QH, so the LEDs show a bar of three lit LEDs marching along the row. B is tied high so A alone gates the input.',
    sim: sim(24e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    L.vpu('VA', 9, 4, 'SER', { v1: 0, v2: 5, delay: 1.2e-3, width: 3e-3, period: 12e-3, rise: 1e-8, fall: 1e-8 });
    L.supply(21, 4);
    const n = { a: 'SER', b: 'VCC', clk: 'CLK', nclr: 'VCC', gnd: 'GND', vcc: 'VCC' };
    'abcdefgh'.split('').forEach((c, i) => { n['q' + c] = 'Q' + i; });
    L.logic('U1', '164', [34, 24], n);
    for (let i = 0; i < 8; i++) L.ledh('D' + i, 42, 15 + i * 4, 'Q' + i, COL[i]);
    probes(L, 'CLK', 'SER', bus('Q', 8));
  });

  def({ slug: 'shift-register-74hc165', category: cat, name: 'Parallel-in serial-out shift register 74HC165',
    description: 'Eight data bits A..H (here 10110010) are loaded in parallel while SH/nLD is low, then shifted out on QH, most significant bit first, one per clock. A low pulse on SH/nLD every 12 clocks reloads the word, so the same byte is sent over and over.',
    sim: sim(24e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    L.vpu('VL', 9, 4, 'NLD', { v1: 5, v2: 0, delay: 0.7e-3, width: 0.6e-3, period: 12e-3, rise: 1e-8, fall: 1e-8 });
    L.supply(21, 4);
    const d = [1, 0, 1, 1, 0, 0, 1, 0]; // H..A: A = LSB side; word 10110010 with A the first bit sent last? A..H = bits shown below
    const n = { sh_nld: 'NLD', clk: 'CLK', clk_inh: 'GND', ser: 'GND', gnd: 'GND', vcc: 'VCC', qh: 'QH', nqh: 'NQH' };
    'abcdefgh'.split('').forEach((c, i) => { n[c] = d[7 - i] ? 'VCC' : 'GND'; }); // A = bit 0 (right-most digit of 10110010)
    L.logic('U1', '165', [34, 28], n);
    L.ledh('D1', 42, 28, 'QH', 'green');
    probes(L, 'CLK', 'NLD', 'QH');
  });

  def({ slug: 'lfsr-4bit', category: cat, name: '4-bit LFSR pseudo-random generator',
    description: 'A linear-feedback shift register: four flip-flops shift right and XNOR(Q3, Q2) is fed back into the first. It steps through 15 different states in a fixed pseudo-random order before repeating, a cheap noise or code generator. XNOR feedback makes the all-zero state legal, so it starts from reset.',
    sim: sim(32e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F);
    L.gate('G1', 'xnor2', [16, 28], ['Q3', 'Q2', 'FB']);
    ffRow(L, 4, 34, 16, 14, i => [i ? 'Q' + (i - 1) : 'FB', 'CLK', 'Q' + i, undefined], bus('Q', 4));
    probes(L, 'CLK', bus('Q', 4), 'FB');
  });

  def({ slug: 'lfsr-8bit-74hc164', category: cat, name: '8-bit maximal-length LFSR noise source',
    description: 'A 74HC164 shift register with XNOR feedback from taps 8, 6, 5 and 4 (polynomial x^8 + x^6 + x^5 + x^4 + 1) cycles through all 255 non-lock-up states before repeating. The serial output QH is a pseudo-random bit stream with a flat spectrum, the digital noise source used in test equipment and spread-spectrum links.',
    sim: sim(260e-3 / 10, 2e-3, 2.5e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 10 * F); SUPPLY(L);
    L.gate('X1', 'xor2', [20, 26], ['Q7', 'Q5', 'T1']);
    L.gate('X2', 'xor2', [20, 33], ['T1', 'Q4', 'T2']);
    L.gate('X3', 'xnor2', [32, 30], ['T2', 'Q3', 'FB']);
    const n = { a: 'FB', b: 'FB', clk: 'CLK', nclr: 'VCC', gnd: 'GND', vcc: 'VCC' };
    'abcdefgh'.split('').forEach((c, i) => { n['q' + c] = 'Q' + i; });
    L.logic('U1', '164', [50, 28], n);
    for (let i = 0; i < 8; i++) L.ledh('D' + i, 58, 19 + i * 4, 'Q' + i, COL[i]);
    probes(L, 'CLK', 'FB', bus('Q', 8));
  });

  def({ slug: 'counter-4040-divider-chain', category: cat, name: '12-stage ripple counter CD4040 divider chain',
    description: 'The CD4040 divides its clock by 2 at Q1, by 4 at Q2, up to 4096 at Q12. A 4 kHz clock gives 2 kHz, 1 kHz, 500 Hz, 250 Hz ... on the successive outputs; the LEDs on Q3 to Q8 blink at 500 Hz down to 15.6 Hz. Reset (RST) is held low.',
    sim: sim(64e-3, 4e-3, 1e-5) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 4000); SUPPLY(L);
    const n = { clk: 'CLK', rst: 'GND', vss: 'GND', vdd: 'VCC' };
    for (let i = 1; i <= 12; i++) n['q' + i] = 'Q' + i;
    L.logic('U1', '4040', [34, 28], n);
    [3, 4, 5, 6, 7, 8].forEach((q, i) => L.ledh('D' + q, 42, 17 + i * 4, 'Q' + q, COL[i]));
    probes(L, 'CLK', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6');
  });

  def({ slug: 'shift-register-74hc595-leds', category: cat, name: '8-LED display driver with 74HC595',
    description: 'A 74HC595 shifts serial data in on SRCLK and copies it to the output latch on RCLK, so the LEDs only update once per byte and never show the data while it is shifting. SER carries one 1 in every four bits; RCLK strobes every eight clocks.',
    sim: sim(48e-3, 3e-3) }, L => {
    L.vsq('VC', 3, 4, 'SRCLK', F);
    L.vpu('VD', 9, 4, 'SER', { v1: 0, v2: 5, delay: 0.1e-3, width: 1e-3, period: 4e-3, rise: 1e-8, fall: 1e-8 });
    L.vpu('VR', 15, 4, 'RCLK', { v1: 0, v2: 5, delay: 0.9e-3, width: 0.3e-3, period: 8e-3, rise: 1e-8, fall: 1e-8 });
    L.supply(21, 4);
    const n = { ser: 'SER', srclk: 'SRCLK', rclk: 'RCLK', nsrclr: 'VCC', noe: 'GND', gnd: 'GND', vcc: 'VCC', "qh'": 'QS' };
    'abcdefgh'.split('').forEach((c, i) => { n['q' + c] = 'Q' + i; });
    L.logic('U1', '595', [36, 28], n);
    for (let i = 0; i < 8; i++) L.ledh('D' + i, 44, 19 + i * 4, 'Q' + i, COL[i]);
    probes(L, 'SRCLK', 'SER', 'RCLK', bus('Q', 8));
  });

  def({ slug: 'frequency-counter-gated', category: cat, name: 'Frequency counter with gate time',
    description: 'A gate pulse G of 1 ms lets the unknown signal reach the 74HC161 counter, which is cleared just before each window. When G falls, an octal register captures the count: Q1..Q4 hold the number of SIG edges that arrived in the window (7.4 kHz gives 7 or 8 counts), the principle of every frequency counter.',
    sim: sim(10e-3, 1e-3, 5e-6) }, L => {
    L.vsq('VSIG', 3, 4, 'SIG', 7400);
    L.vpu('VG', 9, 4, 'G', { v1: 0, v2: 5, delay: 0.5e-3, width: 1e-3, period: 4e-3, rise: 1e-8, fall: 1e-8 });
    L.vpu('VK', 15, 4, 'NCLR', { v1: 5, v2: 0, delay: 0.1e-3, width: 0.2e-3, period: 4e-3, rise: 1e-8, fall: 1e-8 });
    L.supply(21, 4);
    L.gate('GA', 'and2', [20, 18], ['SIG', 'G', 'CK']);
    L.gate('GN', 'inv', [20, 26], ['G', 'NG']);
    L.logic('U1', '161', [38, 30], { nclr: 'NCLR', clk: 'CK', a: 'GND', b: 'GND', c: 'GND', d: 'GND', enp: 'VCC', ent: 'VCC', nload: 'VCC', qa: 'C0', qb: 'C1', qc: 'C2', qd: 'C3', gnd: 'GND', vcc: 'VCC' });
    const n = { noe: 'GND', clk: 'NG', gnd: 'GND', vcc: 'VCC', d1: 'C0', d2: 'C1', d3: 'C2', d4: 'C3', d5: 'GND', d6: 'GND', d7: 'GND', d8: 'GND' };
    for (let i = 1; i <= 8; i++) n['q' + i] = 'R' + i;
    L.logic('U2', '574', [62, 34], n);
    for (let i = 1; i <= 4; i++) L.ledh('D' + i, 70, 25 + (i - 1) * 4, 'R' + i, COL[i - 1]);
    probes(L, 'SIG', 'G', 'CK', 'C0', 'C1', 'C2', 'C3', 'R1', 'R2', 'R3', 'R4');
  });

  def({ slug: 'clock-divider-chain-74hc74', category: cat, name: 'Clock divider chain from two 74HC74',
    description: 'Four D flip-flops (two 74HC74 packages) each wired as divide-by-two give f/2, f/4, f/8 and f/16 from a 16 kHz clock. LEDs on every stage and probes for the logic analyzer show the frequencies halving along the chain.',
    sim: sim(5e-3, 2.5e-4, 2e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 16000); SUPPLY(L);
    L.logic('U1', '74', [34, 24], { '1nclr': 'VCC', '1d': 'QN1', '1clk': 'CLK', '1npre': 'VCC', '1q': 'Q1', '1nq': 'QN1', gnd: 'GND', vcc: 'VCC',
      '2nq': 'QN2', '2q': 'Q2', '2npre': 'VCC', '2clk': 'QN1', '2d': 'QN2', '2nclr': 'VCC' });
    L.logic('U2', '74', [62, 24], { '1nclr': 'VCC', '1d': 'QN3', '1clk': 'QN2', '1npre': 'VCC', '1q': 'Q3', '1nq': 'QN3', gnd: 'GND', vcc: 'VCC',
      '2nq': 'QN4', '2q': 'Q4', '2npre': 'VCC', '2clk': 'QN3', '2d': 'QN4', '2nclr': 'VCC' });
    for (let i = 1; i <= 4; i++) L.ledh('D' + i, 72, 14 + (i - 1) * 4, 'Q' + i, COL[i - 1]);
    probes(L, 'CLK', 'Q1', 'Q3', 'Q4');
  });

  def({ slug: 'digital-pwm-generator-counter', category: cat, name: 'Digital PWM generator from a counter',
    description: 'A free-running 4-bit counter sets an SR latch when it wraps to 0 and a four-XNOR equality detector resets it when the count reaches the duty value N = 5. The output PWM is therefore high for 5 of every 16 clocks (31 % duty). Change the tie-offs on N for another duty cycle.',
    sim: sim(5e-3, 5e-4, 2e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 16 * F); L.supply(9, 4);
    L.sym('UC', 'counter4', [22, 24], 'r', {}, undefined, ['CLK', 'C0', 'C1', 'C2', 'C3']);
    const N = ['VCC', 'GND', 'VCC', 'GND'];
    for (let i = 0; i < 4; i++) L.gate('E' + i, 'xnor2', [38, 14 + i * 6], ['C' + i, N[i], 'M' + i]);
    L.gate('EQ', 'and4', [52, 20], ['M0', 'M1', 'M2', 'M3', 'HIT']);
    L.gate('ZR', 'nor4', [38, 40], ['C0', 'C1', 'C2', 'C3', 'ZERO']);
    L.gate('SR1', 'nor2', [66, 36], ['HIT', 'PWMN', 'PWM'], { tpd: 8e-9 });
    L.gate('SR2', 'nor2', [66, 42], ['ZERO', 'PWM', 'PWMN'], { tpd: 1.2e-8 });
    L.ledh('D1', 72, 36, 'PWM', 'green');
    probes(L, 'CLK', 'C3', 'HIT', 'ZERO', 'PWM');
  });

  def({ slug: 'serial-adder', category: cat, name: 'Serial adder',
    description: 'One full adder and a carry flip-flop add two numbers a bit at a time, least significant bit first. A = 0101 (5) and B = 0011 (3) arrive as serial streams, the sum bits shift into a 74HC164 register and after four clocks it holds 1000 (8). The carry flip-flop remembers the carry between bit times.',
    sim: sim(12e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F); SUPPLY(L);
    const stream = (bits) => { const pts = [[0, bits[0] * 5]]; bits.forEach((b, i) => { if (i) { pts.push([i * 1e-3 - 1e-8, bits[i - 1] * 5], [i * 1e-3, b * 5]); } }); pts.push([bits.length * 1e-3, bits[bits.length - 1] * 5], [bits.length * 1e-3 + 1e-8, 0], [0.012, 0]); return pts; };
    // bits change on the falling clock edge: the sources are shifted by half a clock
    const sh = (pts) => pts.map(([t, v]) => [t + 0.5e-3, v]);
    L.vpl('VA', 15, 4, 'A', [[0, 0], ...sh(stream([1, 0, 1, 0, 0, 0, 0, 0]))].filter((p, i, a) => i === 0 || p[0] > a[i - 1][0]));
    L.vpl('VB', 21, 4, 'B', [[0, 0], ...sh(stream([1, 1, 0, 0, 0, 0, 0, 0]))].filter((p, i, a) => i === 0 || p[0] > a[i - 1][0]));
    // full adder with carry flip-flop
    L.gate('X1', 'xor2', [24, 18], ['A', 'B', 'P']);
    L.gate('X2', 'xor2', [36, 18], ['P', 'CQ', 'SUM']);
    L.gate('A1', 'and2', [24, 25], ['A', 'B', 'G1']);
    L.gate('A2', 'and2', [36, 25], ['P', 'CQ', 'G2']);
    L.gate('O1', 'or2', [48, 22], ['G1', 'G2', 'CD']);
    L.sym('FC', 'dff', [60, 22], 'r', {}, undefined, ['CD', 'CLK', 'CQ', undefined]);
    const n = { a: 'SUM', b: 'SUM', clk: 'CLK', nclr: 'VCC', gnd: 'GND', vcc: 'VCC' };
    'abcdefgh'.split('').forEach((c, i) => { n['q' + c] = 'R' + i; });
    L.logic('U1', '164', [48, 44], n);
    for (let i = 0; i < 4; i++) L.ledh('D' + i, 56, 36 + i * 4, 'R' + i, COL[i]);
    probes(L, 'CLK', 'A', 'B', 'SUM', 'CQ', bus('R', 4));
  });

  def({ slug: 'shift-register-delay-line', category: cat, name: 'Shift register as an 8-clock delay line',
    description: 'A 74HC164 delays a serial bit stream by one clock per stage: the QH output is the input pattern 8 clocks later. A short pulse pattern IN appears again on QH after exactly 8 clock periods, a digital delay line used for timing alignment and echo effects.',
    sim: sim(30e-3, 2e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', F); SUPPLY(L);
    L.vpl('VI', 15, 4, 'IN', [[0, 0], [2.4e-3, 0], [2.41e-3, 5], [3.4e-3, 5], [3.41e-3, 0], [5.4e-3, 0], [5.41e-3, 5], [6.4e-3, 5], [6.41e-3, 0], [30e-3, 0]]);
    const n = { a: 'IN', b: 'VCC', clk: 'CLK', nclr: 'VCC', gnd: 'GND', vcc: 'VCC' };
    'abcdefg'.split('').forEach((c, i) => { n['q' + c] = 'Q' + i; });
    n.qh = 'OUT';
    L.logic('U1', '164', [34, 24], n);
    L.ledh('D1', 42, 31, 'OUT', 'green');
    probes(L, 'CLK', 'IN', 'OUT');
  });

  def0({ slug: 'digital-stopwatch-seconds', category: cat, name: 'Two-digit counter 00 to 59 on 7-segment displays',
    description: 'Two cascaded 74HC161 counters: the units digit counts 0 to 9 (reset on 10), its carry clocks the tens digit that counts 0 to 5 (reset on 6), so the display runs 00 to 59 like the seconds of a clock. Two CD4511 decoders drive the two seven-segment digits. (Run at 1 kHz here, so 60 counts take 60 ms.)',
    sim: sim(70e-3, 4e-3, 1e-5) }, c => {
    // each digit as two sheets: the counter with its reset gate, and the decoder with the resistors and the display
    const S = hsch(c, { ...OPT, labels: ['VCC', ...'UT'.split('').flatMap(d => [...'ABCDEFG'].flatMap(g => [d + g, d + 'L' + g]))], fit: true }, { 'Units counter': ['UU', 'NU', 'IT'], 'Units display': ['DU', /^RU/, 'SU'], 'Tens counter': ['UT', 'NT'], 'Tens display': ['DT', /^RT/, 'ST'] });
    SQ(S, 'VC', 'CLK', F, 0, 0); SUP(S, 0, 1.4);
    // units: 161 with sync load of 0 at count 9; tens clocked by units Q3 falling edge
    NAMED(S, 'UU', 'logic', '161', 2.4, 0, { nclr: 'VCC', clk: 'CLK', a: 'GND', b: 'GND', c: 'GND', d: 'GND', enp: 'VCC', ent: 'VCC', nload: 'NLU', qa: 'U0', qb: 'U1', qc: 'U2', qd: 'U3', gnd: 'GND', vcc: 'VCC' });
    G(S, 'NU', 'nand2', 0.8, 2.6, ['U3', 'U0', 'NLU']);
    G(S, 'IT', 'inv', 0.8, 3.8, ['U3', 'TCK']);
    NAMED(S, 'UT', 'logic', '161', 2.4, 0, { nclr: 'NCT', clk: 'TCK', a: 'GND', b: 'GND', c: 'GND', d: 'GND', enp: 'VCC', ent: 'VCC', nload: 'VCC', qa: 'T0', qb: 'T1', qc: 'T2', qd: 'T3', gnd: 'GND', vcc: 'VCC' });
    G(S, 'NT', 'nand2', 0.8, 2.6, ['T2', 'T1', 'NCT']);
    const dec = (id, col, row, q, s) => NAMED(S, id, 'logic', '4511', col, row, { a: q[0], b: q[1], c: q[2], d: q[3], nlt: 'VCC', nbl: 'VCC', le: 'GND', vdd: 'VCC', vss: 'GND',
      a_2: s + 'A', b_2: s + 'B', c_2: s + 'C', d_2: s + 'D', e: s + 'E', f: s + 'F', g: s + 'G' });
    dec('DU', 5.0, 0, ['U0', 'U1', 'U2', 'U3'], 'U');
    dec('DT', 5.0, 0, ['T0', 'T1', 'T2', 'T3'], 'T');
    const seg = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    for (const [s, id] of [['U', 'SU'], ['T', 'ST']]) {
      ['e', 'd', 'c', 'b', 'a', 'g', 'f'].forEach((g, i) => S.R('R' + s + g, s + g.toUpperCase(), s + 'L' + g.toUpperCase(), 330, 7.0, -1.2 + 0.4 * i));
      const n = { dp: 'GND', com: 'GND' };
      seg.forEach(g => { n[g] = s + 'L' + g.toUpperCase(); });
      NAMED(S, id, 'seg7', 'cc', 9.2, 0, n);
    }
    ['CLK', 'U0', 'U1', 'U2', 'U3', 'T0', 'T1', 'T2', 'T3'].forEach(k => S.v(k, k));
  });
}

// ---------------------------------------------------------------------------------------------------------------
const word = (R, nets, t) => R.word(nets, t);
const seqCheck = (R, nets, nextOf, period = 1 / F, n = 16, skip = 1) => R.each(period, n, (t, k) => {
  if (k < skip) return;
  const a = word(R, nets, t - period), b = word(R, nets, t); const w = nextOf(a); return b === w ? undefined : `state ${a} -> ${b}, expected ${w}`;
}, { phase: 0.9, t0: 0 });
const Q = (n) => bus('Q', n);
export const checks = {
  'ripple-counter-4bit-up': R => seqCheck(R, Q(4), a => (a + 1) & 15),
  'ripple-counter-4bit-down': R => seqCheck(R, Q(4), a => (a + 15) & 15),
  'sync-counter-3bit': R => seqCheck(R, Q(3), a => (a + 1) & 7, 1 / F, 8),
  'sync-up-down-counter': R => R.clocked('CLK', ['Q0', 'Q1', 'Q2', 'DOWN'], (b, k) => { if (k < 2) return; const a = b.Q0 + 2 * b.Q1 + 4 * b.Q2, w = b.DOWN ? (a + 7) & 7 : (a + 1) & 7; return { Q0: w & 1, Q1: (w >> 1) & 1, Q2: w >> 2 }; }, { settle: 2e-4 }),
  'bcd-decade-counter-74hc161': R => seqCheck(R, Q(4), a => (a === 9 ? 0 : a + 1), 1 / F, 20),
  'divide-by-n-preset-counter': R => seqCheck(R, Q(4), a => (a === 15 ? 6 : a + 1), 1 / F, 30, 1).concat(R.freq('RCO') > 90 && R.freq('RCO') < 110 ? [] : [`RCO frequency ${R.freq('RCO').toFixed(1)} Hz, expected 100 Hz`]),
  'gray-code-counter-3bit': R => {
    const g = [0, 1, 3, 2, 6, 7, 5, 4]; const bad = [];
    let idx = -1;
    for (let k = 1; k < 16; k++) { const w = word(R, Q(3), (k + 0.9) * 1e-3); const i = g.indexOf(w); if (idx >= 0 && i !== (idx + 1) % 8) bad.push(`step ${k}: ${w} does not follow the Gray sequence`); idx = i; }
    return bad.slice(0, 4);
  },
  'johnson-counter-4stage': R => seqCheck(R, Q(4), a => ((a << 1) & 15) | (a & 8 ? 0 : 1), 1 / F, 16, 1),
  'johnson-counter-decoded': R => R.each(1 / F, 16, (t) => { const on = bus('S', 8).filter(n => R.b(n, t)).length; return on === 1 ? undefined : `${on} decoded outputs high`; }, { phase: 0.9 }),
  'ring-counter-self-start': R => R.each(1 / F, 10, (t, k) => {
    if (k < 4) return; const a = word(R, Q(4), t - 1 / F), b = word(R, Q(4), t); const pop = (x) => x.toString(2).replace(/0/g, '').length;
    return pop(b) === 1 && b === (((a << 1) | (a >> 3)) & 15) ? undefined : `ring ${a} -> ${b}`;
  }),
  'shift-register-74hc164': R => R.clocked('CLK', ['SER', ...Q(7)], (b, k) => k < 8 ? undefined : (() => { const o = { Q0: b.SER }; for (let i = 1; i < 8; i++) o['Q' + i] = b['Q' + (i - 1)]; return o; })(), { settle: 5e-6 }),
  'shift-register-74hc165': R => {
    const edges = R.edges('CLK'); const bad = []; let seen = 0;
    for (const t of edges) { if (t < 2e-3) continue; const ld = R.edges('NLD', 'fall').find(x => x < t && t - x < 12e-3); if (ld === undefined) continue; const k = Math.round((t - ld) / 1e-3); if (k < 1 || k > 8) continue; /* bit k after load: word 10110010, A = LSB = bit 0, QH = H = first out */ const bits = [1, 0, 1, 1, 0, 0, 1, 0]; const want = bits[k - 1 + 0]; const got = R.b('QH', t + 5e-4); seen++; if (k <= 7 && got !== bits[k]) bad.push(`bit ${k} after load: QH=${got}, expected ${bits[k]}`); }
    return seen ? bad.slice(0, 5) : ['no shifted bits checked'];
  },
  'lfsr-4bit': R => {
    const seen = new Set(), bad = [];
    for (let k = 0; k < 15; k++) { const w = word(R, Q(4), (k + 0.9) * 1e-3); if (seen.has(w)) bad.push(`state ${w} repeats before 15 clocks`); seen.add(w); }
    if (seen.has(15)) bad.push('reached the lock-up state 1111');
    return bad.concat(word(R, Q(4), 16.9e-3) === word(R, Q(4), 1.9e-3) ? [] : ['sequence does not repeat after 15 clocks']);
  },
  'lfsr-8bit-74hc164': R => {
    const seen = new Set(), bad = []; const p = 1e-4;
    for (let k = 1; k < 255; k++) { const w = word(R, Q(8), (k + 0.9) * p); if (seen.has(w)) { bad.push(`state ${w} repeats after ${k} clocks`); break; } seen.add(w); }
    return bad;
  },
  'counter-4040-divider-chain': R => ['Q1', 'Q2', 'Q3', 'Q4'].flatMap((n, i) => { const f = R.freq(n, 1e-3), w = 4000 / 2 ** (i + 1); return Math.abs(f - w) / w < 0.06 ? [] : [`${n}: ${f.toFixed(0)} Hz, expected ${w}`]; }),
  'shift-register-74hc595-leds': R => {
    const rc = R.edges('RCLK', 'rise'); const bad = [];
    for (let i = 0; i + 1 < rc.length; i++) for (const q of Q(8)) { const w = R.win(q, rc[i] + 1e-6, rc[i + 1] - 1e-6); if (w.max - w.min > 1) bad.push(`${q} changed between RCLK edges ${i}-${i + 1}`); }
    const any = rc.some(t => Q(8).some(q => R.b(q, t + 1e-5)));
    return bad.concat(any ? [] : ['outputs never lit']).slice(0, 4);
  },
  'frequency-counter-gated': R => {
    const gate = R.edges('G', 'rise'), fall = R.edges('G', 'fall'), bad = []; let n = 0;
    for (let i = 0; i < gate.length; i++) { const sig = R.edges('SIG', 'rise').filter(t => t > gate[i] && t < (fall.find(x => x > gate[i]) ?? Infinity)).length; const t = (fall.find(x => x > gate[i]) ?? NaN) + 5e-5; if (!(t < 1e9)) continue; n++; const got = word(R, ['R1', 'R2', 'R3', 'R4'], t); if (Math.abs(got - sig) > 1) bad.push(`gate ${i}: latched ${got}, counted ${sig}`); }
    return n ? bad : ['no gate windows'];
  },
  'clock-divider-chain-74hc74': R => ['Q1', 'Q2', 'Q3', 'Q4'].flatMap((n, i) => { const f = R.freq(n, 0.2e-3), w = 16000 / 2 ** (i + 1); return Math.abs(f - w) / w < 0.08 ? [] : [`${n}: ${f.toFixed(0)} Hz, expected ${w}`]; }),
  'digital-pwm-generator-counter': R => { const w = R.win('PWM', 1e-3, 5e-3); const duty = (w.mean - w.min) / (w.max - w.min); return Math.abs(duty - 5 / 16) < 0.04 ? [] : [`duty ${(duty * 100).toFixed(1)} %, expected 31 %`]; },
  'serial-adder': R => { for (let k = 2; k < 11; k++) if (word(R, bus('R', 4), (k + 0.9) * 1e-3) === 1) return []; return ['the shift register never held the sum 1000 (R0 = 1 only)']; },
  'shift-register-delay-line': R => {
    const a = R.edges('IN', 'rise'), b = R.edges('OUT', 'rise'); if (a.length < 2 || b.length < 2) return ['pulses missing'];
    return a.slice(0, 2).flatMap((t, i) => { const d = b[i] - t; return Math.abs(d - 8e-3) < 0.8e-3 ? [] : [`pulse ${i}: delay ${(d * 1e3).toFixed(2)} ms, expected 8 ms`]; });
  },
  'digital-stopwatch-seconds': R => R.each(1 / F, 62, (t, k) => {
    if (k < 1) return; const dec = (x) => word(R, ['T0', 'T1', 'T2', 'T3'], x) * 10 + word(R, ['U0', 'U1', 'U2', 'U3'], x);
    const a = dec(t - 1 / F), b = dec(t); return b === (a + 1) % 60 ? undefined : `count ${a} -> ${b}`;
  }, { phase: 0.9 }),
};
