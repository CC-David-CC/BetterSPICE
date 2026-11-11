import { withLay } from './_lay.mjs';

// Latches and flip-flops. dff pins (rotation 'r'): d (-3,-1) clk (-3,1) q (3,-1) qn (3,1). Sources in a row at y = 4,
// logic from y = 12. The clock of a flip-flop example is a vsquare; data inputs are squares of unrelated frequency.
const COL = ['red', 'green', 'yellow', 'blue', 'orange', 'white', 'red', 'green'];
const sim = (stop, speed, dt = 2e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Latches and flip-flops';

  def({ slug: 'sr-latch-nor', category: cat, name: 'SR latch from two NOR gates',
    description: 'Two cross-coupled NOR gates remember one bit. A pulse on S sets Q high, a pulse on R resets it, and with both inputs low the latch holds its state. S = R = 1 is the forbidden input (both outputs low), left out of this run.',
    sim: sim(8e-3, 1e-3, 5e-6) }, L => {
    L.vpl('VR', 3, 4, 'R', [[0, 5], [4e-4, 5], [4.01e-4, 0], [5e-3, 0], [5.01e-3, 5], [6e-3, 5], [6.01e-3, 0], [8e-3, 0]]);
    L.vpl('VS', 9, 4, 'S', [[0, 0], [1e-3, 0], [1.01e-3, 5], [2e-3, 5], [2.01e-3, 0], [8e-3, 0]]);
    L.gate('U1', 'nor2', [24, 14], ['R', 'QN', 'Q']);
    L.gate('U2', 'nor2', [24, 20], ['S', 'Q', 'QN']);
    L.ledh('D1', 30, 14, 'Q', 'green'); L.ledh('D2', 30, 20, 'QN', 'red');
    probes(L, 'S', 'R', 'Q', 'QN');
  });

  def({ slug: 'gated-d-latch', category: cat, name: 'Gated D latch from NAND gates',
    description: 'While EN is high the latch is transparent and Q follows D; when EN goes low it holds the last value, however D wiggles. Four NAND gates and an inverter: the first pair steers D into the cross-coupled output pair.',
    sim: sim(6e-3, 5e-4) }, L => {
    L.vsq('VD', 3, 4, 'D', 1700); L.vsq('VE', 9, 4, 'EN', 500, { duty: 0.3 });
    L.gate('NI', 'inv', [22, 12], ['D', 'ND']);
    L.gate('N1', 'nand2', [34, 18], ['D', 'EN', 'S1']);
    L.gate('N2', 'nand2', [34, 24], ['ND', 'EN', 'R1']);
    L.gate('N3', 'nand2', [48, 18], ['S1', 'QN', 'Q'], { tpd: 8e-9 });
    L.gate('N4', 'nand2', [48, 24], ['R1', 'Q', 'QN'], { tpd: 1.2e-8 });
    L.ledh('D1', 54, 18, 'Q', 'green'); L.ledh('D2', 54, 24, 'QN', 'red');
    probes(L, 'D', 'EN', 'Q', 'QN');
  });

  def({ slug: 'master-slave-d-flip-flop', category: cat, name: 'Master-slave D flip-flop from gates',
    description: 'Two gated D latches on opposite clock phases make an edge-triggered flip-flop: the master follows D while CLK is low, the slave copies the master while CLK is high, so Q only changes on the rising clock edge and shows the value D had just before it.',
    sim: sim(6e-3, 5e-4) }, L => {
    L.vsq('VD', 3, 4, 'D', 1300); L.vsq('VC', 9, 4, 'CLK', 500);
    L.gate('IC', 'inv', [22, 12], ['CLK', 'NCLK']);
    L.gate('ID', 'inv', [22, 17], ['D', 'ND']);
    L.gate('M1', 'nand2', [34, 22], ['D', 'NCLK', 'MS']);
    L.gate('M2', 'nand2', [34, 28], ['ND', 'NCLK', 'MR']);
    L.gate('M3', 'nand2', [46, 22], ['MS', 'MN', 'M'], { tpd: 8e-9 });
    L.gate('M4', 'nand2', [46, 28], ['MR', 'M', 'MN'], { tpd: 1.2e-8 });
    L.gate('S1', 'nand2', [58, 22], ['M', 'CLK', 'SS']);
    L.gate('S2', 'nand2', [58, 28], ['MN', 'CLK', 'SR']);
    L.gate('S3', 'nand2', [70, 22], ['SS', 'QN', 'Q'], { tpd: 8e-9 });
    L.gate('S4', 'nand2', [70, 28], ['SR', 'Q', 'QN'], { tpd: 1.2e-8 });
    L.ledh('D1', 76, 22, 'Q', 'green'); L.ledh('D2', 76, 28, 'QN', 'red');
    probes(L, 'D', 'CLK', 'M', 'Q');
  });

  def({ slug: 'dff-74hc74', category: cat, name: 'D flip-flop 74HC74 with preset and clear',
    description: 'A 74HC74 dual D flip-flop. FF1 captures D on each rising clock edge and is forced low by a pulse on nCLR. FF2 has D tied low and a pulse on nPRE sets it high asynchronously, then the next clock edge returns it to 0. Asynchronous inputs override the clock.',
    sim: sim(6e-3, 5e-4) }, L => {
    L.vsq('VD', 3, 4, 'D', 730); L.vsq('VC', 9, 4, 'CLK', 1000);
    L.vpl('VCL', 15, 4, 'NCLR', [[0, 5], [2.6e-3, 5], [2.61e-3, 0], [3.3e-3, 0], [3.31e-3, 5], [6e-3, 5]]);
    L.vpl('VPR', 21, 4, 'NPRE', [[0, 5], [4.6e-3, 5], [4.61e-3, 0], [4.9e-3, 0], [4.91e-3, 5], [6e-3, 5]]);
    L.supply(27, 4);
    L.logic('U1', '74', [42, 24], { '1nclr': 'NCLR', '1d': 'D', '1clk': 'CLK', '1npre': 'VCC', '1q': 'Q1', '1nq': 'QN1', gnd: 'GND', vcc: 'VCC',
      '2nq': 'QN2', '2q': 'Q2', '2npre': 'NPRE', '2clk': 'CLK', '2d': 'GND', '2nclr': 'VCC' });
    L.ledh('D1', 50, 21, 'Q1', 'green'); L.ledh('D2', 50, 27, 'Q2', 'yellow');
    probes(L, 'D', 'CLK', 'NCLR', 'NPRE', 'Q1', 'Q2');
  });

  def({ slug: 'jk-flip-flop', category: cat, name: 'JK flip-flop from a D flip-flop and gates',
    description: 'D = J·Q′ + K′·Q turns a D flip-flop into a JK: J=K=0 holds, J=1 K=0 sets, J=0 K=1 resets, J=K=1 toggles. J and K are slow square waves that step through all four combinations while the clock runs.',
    sim: sim(8e-3, 1e-3) }, L => {
    L.vsq('VJ', 3, 4, 'J', 250); L.vsq('VK', 9, 4, 'K', 125); L.vsq('VC', 15, 4, 'CLK', 2000);
    L.gate('NK', 'inv', [22, 12], ['K', 'NK']);
    L.gate('A1', 'and2', [34, 17], ['J', 'QN', 'T1']);
    L.gate('A2', 'and2', [34, 23], ['NK', 'Q', 'T2']);
    L.gate('O1', 'or2', [46, 20], ['T1', 'T2', 'D']);
    L.sym('FF', 'dff', [60, 20], 'r', {}, undefined, ['D', 'CLK', 'Q', 'QN']);
    L.ledh('D1', 66, 19, 'Q', 'green');
    probes(L, 'J', 'K', 'CLK', 'Q');
  });

  def({ slug: 'jk-ripple-counter', category: cat, name: 'JK flip-flop ripple counter with clear',
    description: 'Four JK flip-flops with J and K tied high toggle on every clock edge they get. Each one is clocked by the inverted output of the one before, so Q3 Q2 Q1 Q0 count up in binary from 0 to 15 and wrap to 0. A short pulse on CLR, wired to the asynchronous reset of every stage, clears the count at once without waiting for a clock edge.',
    sim: sim(10e-3, 2e-3, 2e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 4000);
    L.vpl('VR', 9, 4, 'CLR', [[0, 0], [6.03e-3, 0], [6.031e-3, 5], [6.09e-3, 5], [6.091e-3, 0], [10e-3, 0]]);
    L.supply(15, 4);
    // pins J CLK K S R Q QN: S (asynchronous set) is left open, it reads low
    L.sym('F0', 'jkff', [26, 18], 'r', {}, undefined, ['VCC', 'CLK', 'VCC', undefined, 'CLR', 'Q0', 'N0']);
    L.sym('F1', 'jkff', [40, 18], 'r', {}, undefined, ['VCC', 'N0', 'VCC', undefined, 'CLR', 'Q1', 'N1']);
    L.sym('F2', 'jkff', [54, 18], 'r', {}, undefined, ['VCC', 'N1', 'VCC', undefined, 'CLR', 'Q2', 'N2']);
    L.sym('F3', 'jkff', [68, 18], 'r', {}, undefined, ['VCC', 'N2', 'VCC', undefined, 'CLR', 'Q3', 'N3']);
    L.ledh('D0', 32, 30, 'Q0', 'green'); L.ledh('D1', 46, 30, 'Q1', 'green'); L.ledh('D2', 60, 30, 'Q2', 'green'); L.ledh('D3', 74, 30, 'Q3', 'green');
    probes(L, 'CLK', 'CLR', 'Q0', 'Q1', 'Q2', 'Q3');
  });

  def({ slug: 't-flip-flop-enable', category: cat, name: 'T flip-flop with enable',
    description: 'An XOR gate feeds Q back to D: while T is high the flip-flop toggles on every clock edge (a divide-by-two), while T is low it holds. T is a slow square wave so you see bursts of toggling separated by held states.',
    sim: sim(8e-3, 1e-3) }, L => {
    L.vsq('VT', 3, 4, 'T', 125, { duty: 0.6 }); L.vsq('VC', 9, 4, 'CLK', 2000);
    L.gate('X1', 'xor2', [24, 14], ['Q', 'T', 'D']);
    L.sym('FF', 'dff', [38, 14], 'r', {}, undefined, ['D', 'CLK', 'Q', 'QN']);
    L.ledh('D1', 44, 13, 'Q', 'green');
    probes(L, 'T', 'CLK', 'Q');
  });

  def({ slug: 'divide-by-3-counter', category: cat, name: 'Divide-by-3 counter',
    description: 'Two flip-flops with feedback form a three-state cycle 00, 01, 10: D0 = NOR(Q0, Q1) and D1 = Q0. Q1 is high for one clock in three, so a 3 kHz clock gives a 1 kHz output. Any divide-by-N is the same idea with a different feedback.',
    sim: sim(6e-3, 1e-3) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 3000);
    L.gate('G1', 'nor2', [20, 14], ['Q0', 'Q1', 'D0']);
    L.sym('F0', 'dff', [34, 14], 'r', {}, undefined, ['D0', 'CLK', 'Q0', 'QN0']);
    L.sym('F1', 'dff', [34, 24], 'r', {}, undefined, ['Q0', 'CLK', 'Q1', 'QN1']);
    L.ledh('D0', 40, 13, 'Q0', 'green'); L.ledh('D1', 40, 23, 'Q1', 'red');
    probes(L, 'CLK', 'Q0', 'Q1');
  });

  def({ slug: 'synchronizer-two-flip-flops', category: cat, name: 'Two-flip-flop synchroniser',
    description: 'An asynchronous input changes at arbitrary moments relative to the clock. Two flip-flops in series give the first one a full clock period to settle if it goes metastable, so the second output SYNC changes only on a clock edge, one to two cycles after ASYNC.',
    sim: sim(10e-3, 1e-3) }, L => {
    L.vsq('VA', 3, 4, 'ASYNC', 270, { duty: 0.37 }); L.vsq('VC', 9, 4, 'CLK', 1000);
    L.sym('F1', 'dff', [26, 16], 'r', {}, undefined, ['ASYNC', 'CLK', 'S1', undefined]);
    L.sym('F2', 'dff', [42, 16], 'r', {}, undefined, ['S1', 'CLK', 'SYNC', undefined]);
    L.ledh('D1', 48, 15, 'SYNC', 'green');
    probes(L, 'ASYNC', 'CLK', 'S1', 'SYNC');
  });

  def({ slug: 'monostable-74hc123', category: cat, name: 'One-shot with 74HC123',
    description: 'The retriggerable monostable 74HC123 turns each rising edge on B into an output pulse of about 0.45·R·C = 1 ms (22 kΩ and 100 nF on the REXT/CEXT pins), independent of the trigger width. Q is high for the pulse, nQ low.',
    sim: sim(10e-3, 2e-3, 5e-6) }, L => {
    L.vpu('VT', 3, 4, 'TRIG', { v1: 0, v2: 5, delay: 1e-3, width: 100e-6, period: 4e-3, rise: 1e-8, fall: 1e-8 });
    L.supply(9, 4);
    L.logic('U1', '123', [28, 24], { '1na': 'GND', '1b': 'TRIG', '1nclr': 'VCC', '1nq': 'NQ', '1q': 'Q', '1cext': 'CX', '1rext': 'RX', gnd: 'GND', vcc: 'VCC',
      '2na': 'VCC', '2b': 'GND', '2nclr': 'GND' });
    L.two('R1', 'res', [40, 12], 'd', 4, { r: 22000 }, undefined, ['VCC', 'RX']);
    L.two('C1', 'cap', [46, 12], 'd', 4, { c: 100e-9 }, undefined, ['RX', 'CX']);
    L.ledh('D1', 40, 24, 'Q', 'green');
    probes(L, 'TRIG', 'Q', 'RX');
  });

  def({ slug: 'octal-register-74hc574', category: cat, name: 'Octal D register 74HC574',
    description: 'On every rising edge of CLK the 74HC574 copies its eight inputs to the outputs and holds them. D1..D4 come from a fast free-running counter and D5..D8 are fixed at 0101: the outputs Q change only once per clock, a snapshot of the counter.',
    sim: sim(6e-3, 5e-4, 4e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 1000); L.vsq('VF', 9, 4, 'FAST', 8300);
    L.supply(15, 4);
    L.sym('UC', 'counter4', [26, 14], 'r', {}, undefined, ['FAST', 'D1', 'D2', 'D3', 'D4']);
    const n = { noe: 'GND', clk: 'CLK', gnd: 'GND', vcc: 'VCC', d1: 'D1', d2: 'D2', d3: 'D3', d4: 'D4', d5: 'GND', d6: 'VCC', d7: 'GND', d8: 'VCC' };
    for (let i = 1; i <= 8; i++) n['q' + i] = 'Q' + i;
    L.logic('U1', '574', [48, 26], n);
    for (let i = 1; i <= 8; i++) L.ledh('D' + (i + 4), 56, 17 + (i - 1) * 4, 'Q' + i, COL[(i - 1) % 8]);
    probes(L, 'CLK', 'D1', 'D2', 'Q1', 'Q2', 'Q3', 'Q4');
  });

  def({ slug: 'octal-latch-74hc573', category: cat, name: 'Octal transparent latch 74HC573',
    description: 'While LE is high the 74HC573 is transparent and Q1..Q4 follow the fast counter on D1..D4; when LE falls the outputs freeze. The outputs therefore update in bursts during each LE pulse and stay constant in between.',
    sim: sim(6e-3, 5e-4, 4e-6) }, L => {
    L.vsq('VL', 3, 4, 'LE', 1000, { duty: 0.3 }); L.vsq('VF', 9, 4, 'FAST', 8300);
    L.supply(15, 4);
    L.sym('UC', 'counter4', [26, 14], 'r', {}, undefined, ['FAST', 'D1', 'D2', 'D3', 'D4']);
    const n = { noe: 'GND', le: 'LE', gnd: 'GND', vcc: 'VCC', d1: 'D1', d2: 'D2', d3: 'D3', d4: 'D4', d5: 'GND', d6: 'VCC', d7: 'GND', d8: 'VCC' };
    for (let i = 1; i <= 8; i++) n['q' + i] = 'Q' + i;
    L.logic('U1', '573', [48, 26], n);
    for (let i = 1; i <= 8; i++) L.ledh('D' + (i + 4), 56, 17 + (i - 1) * 4, 'Q' + i, COL[(i - 1) % 8]);
    probes(L, 'LE', 'D1', 'D2', 'Q1', 'Q2', 'Q3', 'Q4');
  });

  def({ slug: 'toggle-button-debounced', category: cat, name: 'Push-on push-off button with debounce',
    description: 'A push button bounces for a couple of milliseconds, which would clock a toggle flip-flop several times. An RC filter and a Schmitt-trigger inverter clean the contact up, and a flip-flop with its inverted output fed back turns each press into a change of the lamp: press once on, press again off. The BTN source replays two presses with contact bounce.',
    sim: sim(0.12, 0.02, 2e-5) }, L => {
    const press = (t0, hold) => [[t0, 0], [t0 + 1e-4, 5], [t0 + 6e-4, 5], [t0 + 7e-4, 0], [t0 + 1.4e-3, 0], [t0 + 1.5e-3, 5], [t0 + 2.1e-3, 5], [t0 + 2.2e-3, 0], [t0 + 2.6e-3, 0], [t0 + 2.7e-3, 5],
      [t0 + hold, 5], [t0 + hold + 1e-4, 0], [t0 + hold + 5e-4, 0], [t0 + hold + 6e-4, 5], [t0 + hold + 1.0e-3, 5], [t0 + hold + 1.1e-3, 0]];
    L.vpl('VB', 3, 4, 'BTN', [[0, 0], ...press(10e-3, 30e-3), ...press(60e-3, 30e-3), [0.12, 0]]);
    L.two('R1', 'res', [14, 12], 'r', 4, { r: 10000 }, undefined, ['BTN', 'RC']);
    L.two('C1', 'cap', [18, 12], 'd', 4, { c: 470e-9 }, undefined, ['RC', 'GND']);
    L.gate('SI', 'inv_st', [28, 12], ['RC', 'NB']);
    L.gate('SJ', 'inv', [38, 12], ['NB', 'CK']);
    L.sym('FF', 'dff', [52, 14], 'r', {}, undefined, ['QN', 'CK', 'Q', 'QN']);
    L.led('DL', 60, 8, 'Q', 'yellow', 330);
    probes(L, 'BTN', 'RC', 'CK', 'Q');
  });

  def({ slug: 'clock-gating-glitch-free', category: cat, name: 'Glitch-free clock gating with a latch',
    description: 'Switching a clock off with a plain AND gate chops the clock into a runt pulse whenever EN changes while CLK is high (GCLK_BAD). Passing EN through a latch that is transparent only while CLK is low (GCLK_OK) keeps every gated pulse whole.',
    sim: sim(1e-3, 1e-4, 1e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 10000); L.vsq('VE', 9, 4, 'EN', 1550);
    L.gate('GB', 'and2', [24, 14], ['CLK', 'EN', 'GCLK_BAD']);
    L.gate('NC', 'inv', [22, 24], ['CLK', 'NCLK']);
    L.gate('ND', 'inv', [34, 24], ['EN', 'NEN']);
    L.gate('N1', 'nand2', [46, 30], ['EN', 'NCLK', 'S1']);
    L.gate('N2', 'nand2', [46, 36], ['NEN', 'NCLK', 'R1']);
    L.gate('N3', 'nand2', [58, 30], ['S1', 'LQN', 'LQ'], { tpd: 8e-9 });
    L.gate('N4', 'nand2', [58, 36], ['R1', 'LQ', 'LQN'], { tpd: 1.2e-8 });
    L.gate('GO', 'and2', [72, 30], ['CLK', 'LQ', 'GCLK_OK']);
    probes(L, 'CLK', 'EN', 'LQ', 'GCLK_BAD', 'GCLK_OK');
  });

  def({ slug: 'ripple-counter-decode-glitch', category: cat, name: 'Ripple counter decode glitches',
    description: 'In a ripple counter the bits change one after another, so the counter passes through wrong intermediate states and a decoder on its outputs glitches. The decode of count 0 (all outputs low) spikes at the 1 to 2 transition of the ripple counter (DEC_RIPPLE), because Q0 falls before Q1 rises; the same decode on a synchronous counter (DEC_SYNC) stays clean.',
    sim: sim(1.6e-4, 2e-6, 2e-8) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 62500);
    // ripple: each stage clocked by QN of the previous one, 100 ns delay per stage
    L.sym('R0', 'dff', [22, 16], 'r', { tpd: 1e-7 }, undefined, ['RN0', 'CLK', 'RQ0', 'RN0']);
    L.sym('R1', 'dff', [36, 16], 'r', { tpd: 1e-7 }, undefined, ['RN1', 'RN0', 'RQ1', 'RN1']);
    L.sym('R2', 'dff', [50, 16], 'r', { tpd: 1e-7 }, undefined, ['RN2', 'RN1', 'RQ2', 'RN2']);
    L.gate('GR', 'and3', [64, 16], ['RN0', 'RN1', 'RN2', 'DEC_RIPPLE']);
    // synchronous: shared clock
    L.sym('S0', 'dff', [22, 32], 'r', { tpd: 1e-7 }, undefined, ['SN0', 'CLK', 'SQ0', 'SN0']);
    L.gate('SX', 'xor2', [36, 32], ['SQ0', 'SQ1', 'SD1']);
    L.sym('S1', 'dff', [48, 32], 'r', { tpd: 1e-7 }, undefined, ['SD1', 'CLK', 'SQ1', 'SN1']);
    L.gate('SA', 'and2', [36, 40], ['SQ0', 'SQ1', 'SC']);
    L.sym('S2', 'dff', [48, 40], 'r', { tpd: 1e-7 }, undefined, ['SD2', 'CLK', 'SQ2', 'SN2']);
    L.gate('SX2', 'xor2', [36, 46], ['SC', 'SQ2', 'SD2']);
    L.gate('GS', 'and3', [64, 36], ['SN0', 'SN1', 'SN2', 'DEC_SYNC']);
    probes(L, 'CLK', 'RQ0', 'RQ1', 'RQ2', 'DEC_RIPPLE', 'DEC_SYNC');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'sr-latch-nor': R => [...R.near('Q', 0.3e-3, 0, 0.5), ...R.near('Q', 3e-3, 5, 1), ...R.near('Q', 4.5e-3, 5, 1), ...R.near('Q', 7e-3, 0, 0.5), ...R.near('QN', 3e-3, 0, 0.5), ...R.near('QN', 7e-3, 5, 1)],
  'gated-d-latch': R => R.latch('EN', 'D', 'Q'),
  'master-slave-d-flip-flop': R => R.clocked('CLK', ['D'], b => ({ Q: b.D }), { settle: 2e-4, skip: 1, setup: 1e-6 }),
  'dff-74hc74': R => { const ed = R.edges('CLK'); return [
    ...R.clocked('CLK', ['D'], (b, k) => k > 0 && (ed[k] < 2.5e-3 || ed[k] > 3.4e-3) ? { Q1: b.D } : undefined, { settle: 1e-5 }),
    ...R.near('Q1', 3.0e-3, 0, 0.5, 'Q1 during nCLR'), ...R.near('Q2', 4.8e-3, 5, 1, 'Q2 during nPRE'), ...R.near('Q2', 5.9e-3, 0, 0.5, 'Q2 after the next clock')]; },
  'jk-flip-flop': R => R.clocked('CLK', ['J', 'K', 'Q'], (b, k) => k < 3 ? undefined : { Q: b.J & (1 - b.Q) | (1 - b.K) & b.Q }, { settle: 1e-5 }),
  'jk-ripple-counter': R => {
    const n = b => b.Q0 + 2 * b.Q1 + 4 * b.Q2 + 8 * b.Q3;
    const bits = c => ({ Q0: c & 1, Q1: c >> 1 & 1, Q2: c >> 2 & 1, Q3: c >> 3 & 1 });
    const ed = R.edges('CLK');
    const msgs = R.clocked('CLK', ['Q0', 'Q1', 'Q2', 'Q3'], b => bits((n(b) + 1) % 16), { settle: 2e-5 });
    if (ed.filter(t => t < 6e-3).length < 17) msgs.push('the count does not reach the wrap from 15 to 0 before the clear');
    for (const q of ['Q0', 'Q1', 'Q2', 'Q3']) msgs.push(...R.near(q, 6.08e-3, 0, 0.5, q + ' during CLR'));
    return msgs;
  },
  't-flip-flop-enable': R => R.clocked('CLK', ['T', 'Q'], (b, k) => k < 3 ? undefined : { Q: b.Q ^ b.T }, { settle: 1e-5 }),
  'divide-by-3-counter': R => R.clocked('CLK', ['Q0', 'Q1'], (b, k) => k < 1 ? undefined : { Q0: +(!b.Q0 && !b.Q1), Q1: b.Q0 }, { settle: 5e-6 }),
  'synchronizer-two-flip-flops': R => R.clocked('CLK', ['ASYNC', 'S1'], (b, k) => k < 1 ? undefined : { S1: b.ASYNC, SYNC: b.S1 }, { settle: 1e-5 }),
  'monostable-74hc123': R => {
    const up = R.edges('Q', 'rise'), dn = R.edges('Q', 'fall'); if (up.length < 2 || dn.length < 2) return ['no output pulses'];
    const w = dn[1] - up[1]; return w > 0.8e-3 && w < 1.2e-3 ? [] : [`pulse width ${(w * 1e3).toFixed(3)} ms, expected about 1 ms`];
  },
  'octal-register-74hc574': R => R.clocked('CLK', ['D1', 'D2', 'D3', 'D4'], (b, k) => k < 1 ? undefined : { Q1: b.D1, Q2: b.D2, Q3: b.D3, Q4: b.D4, Q5: 0, Q6: 1, Q7: 0, Q8: 1 }, { settle: 1e-5, setup: 1e-7 }),
  'octal-latch-74hc573': R => R.latch('LE', 'D1', 'Q1'),
  'toggle-button-debounced': R => {
    const up = R.edges('Q', 'both'); return up.length === 2 ? [] : [`Q changed ${up.length} times (expected one change per press, two presses)`];
  },
  'clock-gating-glitch-free': R => {
    // every pulse of GCLK_OK is as wide as a full clock high time (50 us); GCLK_BAD has shorter runts
    const w = (n) => { const u = R.edges(n, 'rise'), d = R.edges(n, 'fall'), o = []; for (const t of u) { const e = d.find(x => x > t); if (e) o.push(e - t); } return o; };
    const ok = w('GCLK_OK').slice(1), bad = w('GCLK_BAD'); const msgs = [];
    if (!ok.length) msgs.push('no gated clock pulses');
    if (ok.some(x => x < 45e-6)) msgs.push('GCLK_OK has a runt pulse');
    if (!bad.some(x => x < 40e-6)) msgs.push('GCLK_BAD shows no runt pulse');
    return msgs;
  },
  'ripple-counter-decode-glitch': R => {
    const w = (n) => { const u = R.edges(n, 'rise'), d = R.edges(n, 'fall'), o = []; for (const t of u) { const e = d.find(x => x > t); if (e) o.push(e - t); } return o; };
    const r = w('DEC_RIPPLE'), s = w('DEC_SYNC'); const msgs = [];
    if (!r.length || Math.min(...r) > 1e-6) msgs.push('ripple decode shows no short glitch');
    if (!s.length || Math.min(...s) < 1e-5) msgs.push('sync decode glitches or never fires');
    return msgs;
  },
};
