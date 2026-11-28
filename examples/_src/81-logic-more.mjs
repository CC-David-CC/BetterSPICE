import { withLay2 as withLay } from './_x2.mjs';
import { h2 } from './_ex2.mjs';

// EX2 batch 2: more circuits around the plain logic part types (and, or, nor, nand, xor, dlatch, jkff, not, counter4).
// Pins in order: and/or/nand/nor/xor in1 in2 out; dlatch d en q qn; jkff j clk k set rst q qn; counter4 clk q0..q3.
const sim = (stop, speed, dt = 5e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const G = (L, id, type, at, nets, p = {}) => L.sym(id, type, at, 'r', p, undefined, nets);

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'rising-edge-pulse-and-not', category: 'Digital and mixed', name: 'Rising-edge detector: an AND, an inverter and an RC delay',
    description: 'A rising edge detector makes a short pulse each time its input goes high. The input goes straight to an AND gate and also through an RC delay and an inverter, so for the short time while the delayed copy has not caught up both AND inputs are high. The pulse width is set by the RC, here 10 kΩ and 2.2 nF, and is about 15 µs. The falling edge makes no pulse.',
    sim: { dt: 2e-7, speed: 2e-4, vRange: 5, simulate: { stop: 1.2e-3, maxStep: 4e-7 } } }, L => {
    L.vsq('VA', 3, 4, 'A', 2000);
    L.two('R1', 'res', [20, 12], 'r', 4, { r: 10000 }, undefined, ['A', 'AD']);
    L.two('C1', 'cap', [26, 14], 'd', 4, { c: 2.2e-9 }, undefined, ['AD', 'GND']);
    G(L, 'U1', 'not', [36, 16], ['AD', 'ND']);
    G(L, 'U2', 'and', [48, 14], ['A', 'ND', 'PULSE']);
    L.ledh('D1', 54, 14, 'PULSE', 'yellow');
    probes(L, 'A', 'AD', 'ND', 'PULSE');
  });

  def0({ slug: 'glitch-free-clock-gate-latch', category: 'Digital and mixed', name: 'Glitch-free clock gate: a latch holds ENABLE while the clock is high',
    description: 'ENABLE comes from slower logic and can change at any moment, even while the clock is high. A plain AND gate then cuts a clock pulse short and makes a runt pulse. The standard clock gate puts a D latch in front of it, transparent only while the clock is low, so ENABLE can only take effect at the start of a clock pulse. Both gates are drawn side by side on the same 10 kHz clock.',
    sim: sim(1e-3, 1e-4, 2e-6) }, c => {
    const H = h2(c);
    H.sq('VC', 6, 6, 'CLK', 10000);
    H.pw('VE', 6, 12, 'EN', [[0, 0], [1.2e-4, 0], [1.21e-4, 5], [6.2e-4, 5], [6.21e-4, 0], [1e-3, 0]]);
    c.sym('U1', 'and', [30, 10], 'r', {});
    H.stub('U1.in1', 'CLK'); H.stub('U1.in2', 'EN'); H.lamp('D1', 'U1.out', 'red');
    c.sym('IC', 'not', [24, 20], 'r', {}); H.stub('IC.in', 'CLK');
    c.sym('U2', 'dlatch', [38, 22], 'r', {});
    H.stub('U2.d', 'EN'); H.w('IC.out', [31, 20], [31, 23], 'U2.en');
    c.sym('U3', 'and', [54, 22], 'r', {});
    H.stub('U3.in1', 'CLK'); H.w('U2.q', [45, 21], [45, 23], 'U3.in2'); H.lamp('D2', 'U3.out', 'green'); H.lamp('D3', 'U2.qn', 'yellow', 3);
    H.pr('CLK', [25, 9]); H.pr('EN', [25, 11]); H.pr('RAW', 'U1.out'); H.pr('ENL', [45, 22]); H.pr('GCLK', 'U3.out');
  });

  def({ slug: 'majority-voter-2-of-3', category: 'Combinational logic', name: 'Two-out-of-three voter from three AND gates and two ORs',
    description: 'Three redundant sensors report the same thing and the voter output follows the majority, so one failed sensor is outvoted. Y = A·B + B·C + A·C: three AND gates look at the pairs of inputs and two OR gates combine them. The inputs step through all eight combinations and Y is high in exactly four of them, the ones with two or three inputs high.',
    sim: sim(4e-3, 4e-4) }, L => {
    L.vsq('VA', 3, 4, 'A', 1000); L.vsq('VB', 9, 4, 'B', 500); L.vsq('VC', 15, 4, 'C', 250);
    G(L, 'U1', 'and', [28, 12], ['A', 'B', 'AB']);
    G(L, 'U2', 'and', [28, 20], ['B', 'C', 'BC']);
    G(L, 'U3', 'and', [28, 28], ['A', 'C', 'AC']);
    G(L, 'U4', 'or', [42, 16], ['AB', 'BC', 'S1']);
    G(L, 'U5', 'or', [54, 22], ['S1', 'AC', 'Y']);
    L.ledh('D1', 60, 22, 'Y', 'green');
    probes(L, 'A', 'B', 'C', 'Y');
  });

  def({ slug: 'nor-only-logic-not-or-and', category: 'Gate-level logic', name: 'Everything from NOR gates: NOT, OR and AND built from NOR only',
    description: 'NOR is a universal gate: any logic function can be made from it. Tying both inputs together makes an inverter, a NOR followed by an inverter makes an OR, and inverting both inputs of a NOR makes an AND (De Morgan). Five NOR gates give the inverted inputs, OR and AND of A and B, which is why early computers could be built from one kind of gate.',
    sim: sim(4e-3, 4e-4) }, L => {
    L.vsq('VA', 3, 4, 'A', 1000); L.vsq('VB', 9, 4, 'B', 500);
    G(L, 'N1', 'nor', [24, 12], ['A', 'A', 'NA']);
    G(L, 'N2', 'nor', [24, 20], ['B', 'B', 'NB']);
    G(L, 'N3', 'nor', [38, 16], ['NA', 'NB', 'AND']);
    G(L, 'N4', 'nor', [24, 28], ['A', 'B', 'NORAB']);
    G(L, 'N5', 'nor', [38, 28], ['NORAB', 'NORAB', 'OR']);
    L.ledh('D1', 44, 16, 'AND', 'green'); L.ledh('D2', 44, 28, 'OR', 'yellow');
    probes(L, 'A', 'B', 'NA', 'AND', 'OR');
  });

  def({ slug: 'nand-latch-start-stop-station', category: 'Latches and flip-flops', name: 'Start / stop station: two NAND gates remember a motor contactor',
    description: 'A motor starter has two push buttons, START and STOP, both active low (they pull their line to ground when pressed). Two cross-coupled NAND gates form a latch: a press on START turns the contactor lamp on and it stays on after the button is released, a press on STOP turns it off. Pressing both at once is the one case the latch cannot hold, left out of the run. A STOP press at the start puts the latch in a known state.',
    sim: sim(12e-3, 1.2e-3, 1e-5) }, L => {
    L.vpl('VS', 3, 4, 'STARTN', [[0, 5], [1e-3, 5], [1.001e-3, 0], [2e-3, 0], [2.001e-3, 5], [7e-3, 5], [7.001e-3, 0], [8e-3, 0], [8.001e-3, 5], [12e-3, 5]]);
    L.vpl('VP', 9, 4, 'STOPN', [[0, 0], [5e-4, 0], [5.01e-4, 5], [4e-3, 5], [4.001e-3, 0], [5e-3, 0], [5.001e-3, 5], [12e-3, 5]]);
    G(L, 'U1', 'nand', [25, 12], ['STARTN', 'QN', 'Q']);
    G(L, 'U2', 'nand', [22, 17], ['STOPN', 'Q', 'QN']);
    L.ledh('D1', 31, 9, 'Q', 'green'); L.ledh('D2', 30, 16, 'QN', 'red');
    probes(L, 'STARTN', 'STOPN', 'Q', 'QN');
  });

  def({ slug: 'xor-from-four-nand-gates', category: 'Gate-level logic', name: 'XOR from four NAND gates, checked against an XOR gate',
    description: 'The classic four-NAND exclusive OR: the first NAND combines A and B, the next two each combine one input with that result, and the last joins them. A second XOR gate with the same inputs acts as a reference and a third XOR compares the two outputs, so the DIFF line stays low whenever the NAND version agrees. The only exceptions are 7 to 19 ns spikes after each input change, because the NAND version needs three gate delays and the XOR gate only one.',
    sim: sim(4e-3, 4e-4) }, L => {
    L.vsq('VA', 3, 4, 'A', 1000); L.vsq('VB', 9, 4, 'B', 500);
    G(L, 'N1', 'nand', [24, 14], ['A', 'B', 'M']);
    G(L, 'N2', 'nand', [36, 8], ['A', 'M', 'P']);
    G(L, 'N3', 'nand', [36, 20], ['M', 'B', 'R']);
    G(L, 'N4', 'nand', [48, 14], ['P', 'R', 'XN']);
    G(L, 'X1', 'xor', [48, 28], ['A', 'B', 'XR']);
    G(L, 'X2', 'xor', [62, 22], ['XN', 'XR', 'DIFF']);
    L.ledh('D1', 54, 14, 'XN', 'green'); L.ledh('D2', 68, 22, 'DIFF', 'red');
    probes(L, 'A', 'B', 'XN', 'XR', 'DIFF');
  });

  def({ slug: 'even-parity-generator-xor-tree', category: 'Combinational logic', name: 'Even parity bit for a 4-bit word from three XOR gates',
    description: 'A parity bit lets a receiver notice a single flipped bit. Three XOR gates in a tree add the four data bits modulo 2: the parity bit P is high when an odd number of data bits are high, so the five bits together always hold an even number of ones. The four data inputs count through all sixteen words and the lamp shows P.',
    sim: sim(8e-3, 8e-4) }, L => {
    L.vsq('V0', 3, 4, 'D0', 1000); L.vsq('V1', 9, 4, 'D1', 500); L.vsq('V2', 15, 4, 'D2', 250); L.vsq('V3', 21, 4, 'D3', 125);
    G(L, 'X1', 'xor', [32, 12], ['D0', 'D1', 'P01']);
    G(L, 'X2', 'xor', [32, 22], ['D2', 'D3', 'P23']);
    G(L, 'X3', 'xor', [46, 17], ['P01', 'P23', 'P']);
    L.ledh('D1', 52, 17, 'P', 'yellow');
    probes(L, 'D0', 'D1', 'D2', 'D3', 'P');
  });

  def0({ slug: 'xor-true-complement-selector', category: 'Combinational logic', name: 'True or complement: XOR gates invert two counter bits on command',
    description: 'An XOR gate passes its input unchanged when the other input is low and inverts it when the other input is high, so one INVERT line turns a whole bus into its complement (two bits are drawn here). This is the first step of an adder-subtractor and of programmable-polarity outputs. A counter counts at 10 kHz and INVERT goes high halfway through the run.',
    sim: sim(3.2e-3, 3e-4, 2e-6) }, c => {
    const H = h2(c);
    H.sq('VC', 14, 18, null, 10000);
    H.pw('VI', 6, 8, 'INV', [[0, 0], [1.6e-3, 0], [1.601e-3, 5], [3.2e-3, 5]]);
    c.sym('U0', 'counter4', [22, 18], 'r', {});
    H.w([14, 18], 'U0.clk');
    c.sym('X1', 'xor', [40, 14], 'r', {});
    c.sym('X2', 'xor', [40, 18], 'mx', {});
    H.w('U0.q0', [31, 15], [31, 13], 'X1.in1');
    H.w('U0.q1', [31, 17], [31, 19], 'X2.in1');
    H.w('X1.in2', [34, 15], [34, 17], 'X2.in2'); H.lab('INV', [34, 16]);
    H.lamp('DY0', 'X1.out', 'red'); H.lamp('DY1', 'X2.out', 'yellow');
    H.lamp('DC3', 'U0.q3', 'blue', 5, 330, 2); H.lamp('DC2', 'U0.q2', 'blue', 3, 330, 4);
    H.pr('CLK', [14, 18]); H.pr('INV', [34, 16]); H.pr('Q0', 'U0.q0'); H.pr('Q1', 'U0.q1'); H.pr('Y0', 'X1.out'); H.pr('Y1', 'X2.out');
  });

  def0({ slug: 'jk-divide-by-3-counter', category: 'Counters and registers', name: 'Divide-by-3 counter from two JK flip-flops and an inverter',
    description: 'Two JK flip-flops with K tied high count 0, 1, 2 and start over, so a 6 kHz clock gives 2 kHz at the outputs. The first flip-flop has J = NOT Q2 and the second has J = Q1, which skips the fourth state of a normal 2-bit counter. A non power of two divider like this is how a design gets a rate that is not a power of two.',
    sim: sim(1.5e-3, 1.5e-4, 2e-6) }, c => {
    const H = h2(c);
    H.sq('VC', 10, 24, 'CLK', 6000); H.rail('V5', 4, 28);
    c.sym('IN', 'not', [20, 14], 'r', {});
    c.sym('U1', 'jkff', [30, 16], 'r', {});
    c.sym('U2', 'jkff', [50, 16], 'r', {});
    H.w('IN.out', 'U1.j');
    H.stub('U1.clk', 'CLK'); H.stub('U2.clk', 'CLK'); H.vcc('U1.k'); H.vcc('U2.k');
    H.up('U1.s', 2, 'GND'); H.up('U2.s', 2, 'GND'); H.down('U1.r'); H.down('U2.r');
    H.w('U1.q', [40, 15], [40, 14], 'U2.j');
    H.w('U2.q', [56, 15], [56, 5], [14, 5], [14, 14], 'IN.in');
    H.lamp('D1', 'U1.q', 'green', -3); H.lamp('D2', [56, 10], 'yellow');
    H.lamp('D3', 'U1.qn', 'red', 3); H.lamp('D4', 'U2.qn', 'red', 3);
    H.pr('CLK', [24, 16]); H.pr('Q1', 'U1.q'); H.pr('Q2', 'U2.q');
  });

  def0({ slug: 'tff-synchronous-counter-enable', category: 'Counters and registers', name: 'Two-bit synchronous counter with an enable, from toggle flip-flops',
    description: 'In a synchronous counter every flip-flop gets the same clock, so all outputs change together. The first toggle flip-flop has T = ENABLE and toggles on each clock while ENABLE is high. The second has T = ENABLE AND Q1 and toggles only when the first is already high. With ENABLE low both T inputs are low and the count holds.',
    sim: sim(2e-3, 2e-4, 2e-6) }, c => {
    const H = h2(c);
    H.sq('VC', 6, 8, 'CLK', 10000);
    H.pw('VE', 6, 14, 'EN', [[0, 0], [2.2e-4, 0], [2.21e-4, 5], [9.2e-4, 5], [9.21e-4, 0], [1.42e-3, 0], [1.421e-3, 5], [2e-3, 5]]);
    c.sym('U1', 'tff', [36, 14], 'r', {});
    c.sym('U2', 'tff', [60, 14], 'r', {});
    c.sym('U3', 'and', [46, 6], 'r', {});
    H.stub('U1.t', 'EN'); H.stub('U3.in1', 'EN'); H.stub('U1.clk', 'CLK'); H.stub('U2.clk', 'CLK');
    H.w('U1.q', [41, 13], [41, 7], 'U3.in2');
    H.w('U3.out', [53, 6], [53, 13], 'U2.t');
    H.up('U1.s', 2, 'GND'); H.up('U2.s', 2, 'GND'); H.down('U1.r'); H.down('U2.r');
    H.lamp('D1', [41, 10], 'green'); H.lamp('D2', 'U2.q', 'yellow');
    H.lamp('D3', 'U1.qn', 'red', 3); H.lamp('D4', 'U2.qn', 'red', 3);
    H.pr('CLK', [31, 15]); H.pr('EN', [31, 13]); H.pr('Q1', 'U1.q'); H.pr('Q2', 'U2.q'); H.pr('T2', 'U3.out');
  });
}
