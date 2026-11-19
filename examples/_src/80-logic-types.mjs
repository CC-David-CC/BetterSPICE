import { withLay2 as withLay } from './_x2.mjs';
import { h2 } from './_ex2.mjs';

// EX2 batch 1: the plain logic part types (and, or, nor, nand, xor, srlatch, dlatch, tff, jkff) in circuits somebody would
// build. Pins in order: and/or/nand/nor/xor in1 in2 out; srlatch s r q qn; dlatch d en q qn; tff t clk set rst q qn;
// jkff j clk k set rst q qn. Inputs are square waves at F, F/2, F/4 so a run visits every input combination.
const sim = (stop, speed, dt = 5e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const G = (L, id, type, at, nets, p = {}) => L.sym(id, type, at, 'r', p, undefined, nets);

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'press-safety-interlock-and', category: 'Combinational logic', name: 'Press safety interlock: guard closed AND both hand buttons',
    description: 'A stamping press may only cycle while the guard is closed and both hand buttons are held, so the operator\'s hands are out of the die. Two AND gates combine the three conditions and one LED shows the press enable. The inputs step through all eight combinations and exactly one of them enables the press.',
    sim: sim(4e-3, 4e-4) }, L => {
    L.vsq('VG', 3, 4, 'GUARD', 250); L.vsq('VL', 9, 4, 'LEFT', 500); L.vsq('VR', 15, 4, 'RIGHT', 1000);
    G(L, 'U1', 'and', [26, 14], ['LEFT', 'RIGHT', 'BOTH']);
    G(L, 'U2', 'and', [40, 16], ['GUARD', 'BOTH', 'RUN']);
    L.ledh('D1', 46, 16, 'RUN', 'green');
    probes(L, 'GUARD', 'LEFT', 'RIGHT', 'BOTH', 'RUN');
  });

  def({ slug: 'clock-gate-burst-and-toggle', category: 'Digital and mixed', name: 'Clock gate: an AND passes 10 kHz pulses only while ENABLE is high',
    description: 'A 10 kHz clock and an ENABLE signal go into an AND gate, so the output is the clock in bursts and stays low in between. A toggle flip-flop on the gated clock halves the burst rate, which is how a power-saving design stops a clock to idle logic and still counts the pulses it lets through.',
    sim: sim(2e-3, 2e-4, 2e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 10000);
    L.vpl('VE', 9, 4, 'EN', [[0, 0], [1.7e-4, 0], [1.71e-4, 5], [6.7e-4, 5], [6.71e-4, 0], [1.17e-3, 0], [1.171e-3, 5], [1.47e-3, 5], [1.471e-3, 0], [2e-3, 0]]);
    L.vdc('V5', 15, 4, 5, 'VCC');
    G(L, 'U1', 'and', [26, 14], ['CLK', 'EN', 'GCLK']);
    G(L, 'U2', 'tff', [42, 14], ['VCC', 'GCLK', 'GND', 'GND', 'Q', 'QN2']);
    L.ledh('D1', 48, 13, 'Q', 'green'); L.ledh('D2', 48, 18, 'QN2', 'red');
    probes(L, 'CLK', 'EN', 'GCLK', 'Q');
  });

  def({ slug: 'nor-gated-ring-oscillator', category: 'Oscillators', name: 'Ring oscillator with a NOR gate that starts and stops it',
    description: 'A NOR gate and two inverters form a ring of three inversions, so the loop cannot settle and oscillates with a period of six gate delays (here 50 ns each, about 3.3 MHz). The NOR\'s spare input is the enable: held high it forces the output low and the ring stops, taken low it lets the ring run.',
    sim: { dt: 2e-9, speed: 2e-7, vRange: 5, simulate: { stop: 2e-6, maxStep: 4e-9 } } }, L => {
    L.vpl('VE', 3, 4, 'STOP', [[0, 5], [4e-7, 5], [4.01e-7, 0], [1.4e-6, 0], [1.401e-6, 5], [2e-6, 5]]);
    G(L, 'U1', 'nor', [20, 16], ['STOP', 'FB', 'A'], { tpd: 5e-8 });
    G(L, 'U2', 'not', [32, 16], ['A', 'B'], { tpd: 5e-8 });
    G(L, 'U3', 'not', [42, 16], ['B', 'FB'], { tpd: 5e-8 });
    probes(L, 'STOP', 'A', 'B', 'FB');
  });

  def({ slug: 'nor-zero-detector-counter', category: 'Combinational logic', name: 'Zero detector for a 4-bit counter from two NORs and an AND',
    description: 'A 4-bit binary counter counts clock pulses and a zero detector marks the one count in sixteen where all four bits are low: one NOR looks at bits 0 and 1, another at bits 2 and 3, and an AND joins their outputs. The ZERO pulse is one clock period long and is what a real design would use as a terminal count or wrap-around flag.',
    sim: sim(3.4e-3, 3e-4, 2e-6) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 10000);
    L.sym('U0', 'counter4', [22, 18], 'r', {}, undefined, ['CLK', 'Q0', 'Q1', 'Q2', 'Q3']);
    G(L, 'U1', 'nor', [38, 14], ['Q0', 'Q1', 'Z01']);
    G(L, 'U2', 'nor', [38, 22], ['Q2', 'Q3', 'Z23']);
    G(L, 'U3', 'and', [50, 18], ['Z01', 'Z23', 'ZERO']);
    L.ledh('D1', 56, 18, 'ZERO', 'yellow');
    probes(L, 'CLK', 'Q0', 'Q1', 'Q2', 'Q3', 'ZERO');
  });

  def({ slug: 'sr-latch-switch-debouncer', category: 'Latches and flip-flops', name: 'Debounce a push button with an SR latch and a changeover contact',
    description: 'A changeover (SPDT) switch has one contact for each position, and each contact bounces for about a millisecond when it closes. The two contacts drive S and R of a latch: the first touch sets or resets it and the bounces that follow cannot undo it, so Q makes one clean edge. This is the standard way to take a mechanical switch into a counter or clock input.',
    sim: sim(10e-3, 1e-3, 1e-5) }, L => {
    // S contact closes at 1 ms and opens at 5 ms (the switch moves away), R contact closes at 5.1 ms
    L.vpl('VS', 3, 4, 'S', [[0, 0], [1e-3, 0], [1.01e-3, 5], [1.15e-3, 5], [1.16e-3, 0], [1.3e-3, 0], [1.31e-3, 5], [1.45e-3, 5], [1.46e-3, 0], [1.6e-3, 0], [1.61e-3, 5], [1.75e-3, 5], [1.76e-3, 0], [1.9e-3, 0], [1.91e-3, 5], [4.5e-3, 5], [4.51e-3, 0], [10e-3, 0]]);
    L.vpl('VR', 9, 4, 'R', [[0, 5], [1e-3, 5], [1.01e-3, 0], [5e-3, 0], [5.01e-3, 5], [5.15e-3, 5], [5.16e-3, 0], [5.3e-3, 0], [5.31e-3, 5], [5.45e-3, 5], [5.46e-3, 0], [5.6e-3, 0], [5.61e-3, 5], [10e-3, 5]]);
    G(L, 'U1', 'srlatch', [24, 14], ['S', 'R', 'Q', 'QN']);
    L.ledh('D1', 30, 13, 'Q', 'green'); L.ledh('D2', 30, 18, 'QN', 'red');
    probes(L, 'S', 'R', 'Q');
  });

  def({ slug: 'alarm-zone-latch-or-srlatch', category: 'Latches and flip-flops', name: 'Alarm panel: OR of two sensor zones sets a latch until RESET',
    description: 'Two door sensors are combined by an OR gate and set an SR latch, so a brief opening still leaves the alarm lit after the door is shut again. A RESET button clears it. Zone 1 trips for 0.4 ms at 1 ms, zone 2 for 0.4 ms at 3 ms and the reset is pressed at 6 ms.',
    sim: sim(8e-3, 8e-4, 1e-5) }, L => {
    L.vpl('V1', 3, 4, 'ZONE1', [[0, 0], [1e-3, 0], [1.01e-3, 5], [1.4e-3, 5], [1.41e-3, 0], [8e-3, 0]]);
    L.vpl('V2', 9, 4, 'ZONE2', [[0, 0], [3e-3, 0], [3.01e-3, 5], [3.4e-3, 5], [3.41e-3, 0], [8e-3, 0]]);
    L.vpl('VR', 15, 4, 'RESET', [[0, 0], [6e-3, 0], [6.01e-3, 5], [6.5e-3, 5], [6.51e-3, 0], [8e-3, 0]]);
    G(L, 'U1', 'or', [26, 14], ['ZONE1', 'ZONE2', 'TRIP']);
    G(L, 'U2', 'srlatch', [40, 14], ['TRIP', 'RESET', 'ALARM', 'ALARMN']);
    L.ledh('D1', 46, 13, 'ALARM', 'red'); L.ledh('D2', 46, 18, 'ALARMN', 'green');
    probes(L, 'ZONE1', 'ZONE2', 'TRIP', 'RESET', 'ALARM');
  });

  def0({ slug: 'dlatch-bus-hold-port', category: 'Latches and flip-flops', name: 'Output port that holds a counting bus: two D latches',
    description: 'A counter changes all the time, but the two D latches behind it only follow it while STROBE is high. When STROBE falls they hold, so the two lamps on the port show the value the bus had at the strobe and stay still while the counter runs on. This is how a computer output port keeps a value on its pins between writes.',
    sim: sim(3.2e-3, 3e-4, 2e-6) }, c => {
    const H = h2(c);
    H.sq('VC', 14, 16, null, 10000);
    H.pw('VS', 14, 28, 'STROBE', [[0, 0], [2.2e-4, 0], [2.21e-4, 5], [2.8e-4, 5], [2.81e-4, 0], [1.12e-3, 0], [1.121e-3, 5], [1.18e-3, 5], [1.181e-3, 0], [3.2e-3, 0]]);
    c.sym('U0', 'counter4', [20, 16], 'r', {});
    H.w([14, 16], 'U0.clk');
    c.sym('U1', 'dlatch', [44, 16], 'r', {});
    c.sym('U2', 'dlatch', [44, 22], 'mx', {});
    H.w('U0.q1', 'U1.d');
    H.w('U0.q2', [37, 17], [37, 23], 'U2.d');
    H.w('U1.en', [39, 17], [39, 21], 'U2.en'); H.lab('STROBE', [39, 19]);
    H.lamp('C0', 'U0.q0', 'yellow'); H.lamp('C3', 'U0.q3', 'yellow');
    H.lamp('P1', 'U1.q', 'red', -3); H.lamp('N1', 'U1.qn', 'yellow');
    H.lamp('N2', 'U2.qn', 'yellow'); H.lamp('P2', 'U2.q', 'green', 3);
    H.pr('CLK', [14, 16]); H.pr('STROBE', [39, 19]); H.pr('Q1', 'U0.q1'); H.pr('Q2', 'U0.q2'); H.pr('P1', 'U1.q'); H.pr('P2', 'U2.q');
  });

  def({ slug: 'master-slave-flip-flop-two-dlatch', category: 'Latches and flip-flops', name: 'Edge-triggered flip-flop built from two D latches',
    description: 'Two D latches on opposite clock phases form an edge-triggered flip-flop. The first one is transparent while CLK is low and the second while it is high, so Q only changes at the rising edge and takes the value D had just before it. The data input changes at unrelated times and Q never shows the glitches between clock edges.',
    sim: sim(6e-3, 5e-4) }, L => {
    L.vsq('VD', 3, 4, 'D', 1300); L.vsq('VC', 9, 4, 'CLK', 500);
    const V = [[22, 19], [34, 18], [50, 18], [54, 17], [54, 22], [37, 23]];
    G(L, 'IC', 'not', V[0], ['CLK', 'NCLK']);
    G(L, 'U1', 'dlatch', V[1], ['D', 'NCLK', 'M', 'MN']);
    G(L, 'U2', 'dlatch', V[2], ['M', 'CLK', 'Q', 'QN']);
    L.ledh('D1', V[3][0], V[3][1], 'Q', 'green'); L.ledh('D2', V[4][0], V[4][1], 'QN', 'red'); L.ledh('D3', V[5][0], V[5][1], 'MN', 'yellow');
    probes(L, 'D', 'CLK', 'M', 'Q');
  });

  def0({ slug: 'ripple-divide-by-8-tff', category: 'Counters and registers', name: 'Divide-by-8 ripple counter from three toggle flip-flops',
    description: 'Each toggle flip-flop flips on every rising clock edge while its T input is high, so each stage halves the frequency. The output of stage one clocks stage two, and so on: 8 kHz in gives 4 kHz, 2 kHz and 1 kHz, and the three outputs together count in binary from 0 to 7. Because each stage waits for the one before it, the counter ripples.',
    sim: sim(2e-3, 2e-4, 2e-6) }, c => {
    const H = h2(c);
    H.rail('V5', 4, 20); H.sq('VC', 14, 15, null, 8000);
    [20, 38, 56].forEach((x, i) => {
      const U = 'U' + (i + 1);
      c.sym(U, 'tff', [x, 14], 'r', {});
      H.vcc(U + '.t'); H.down(U + '.r'); H.up(U + '.s', 2, 'GND');
      H.lamp('D' + i, U + '.q', ['red', 'yellow', 'green'][i], -3);
    });
    H.w([14, 15], 'U1.clk'); H.w('U1.qn', 'U2.clk'); H.w('U2.qn', 'U3.clk');
    H.lamp('D3', 'U3.qn', 'red', 3);
    H.pr('CLK', [14, 15]); H.pr('Q0', 'U1.q'); H.pr('Q1', 'U2.q'); H.pr('Q2', 'U3.q');
  });

  def({ slug: 'push-on-push-off-tff-debounced', category: 'Digital and mixed', name: 'Push-on push-off switch: debounced button toggles a lamp',
    description: 'A push button that closes against a bouncing contact would toggle the lamp several times per press. Here a changeover contact feeds an SR latch that removes the bounce, and its clean rising edge clocks a toggle flip-flop: one press switches the lamp on, the next switches it off. The lamp state is kept by the flip-flop, with no mechanical latch.',
    sim: sim(24e-3, 2.4e-3, 1e-5) }, L => {
    const press = (t) => [[t, 0], [t + 1e-5, 5], [t + 1.5e-4, 5], [t + 1.6e-4, 0], [t + 3e-4, 0], [t + 3.1e-4, 5], [t + 4.5e-4, 5], [t + 4.6e-4, 0], [t + 6e-4, 0], [t + 6.1e-4, 5], [t + 6.5e-3, 5], [t + 6.51e-3, 0]];
    L.vpl('VS', 3, 4, 'S', [[0, 0], ...press(2e-3), ...press(12e-3), [24e-3, 0]]);
    L.vpl('VR', 9, 4, 'R', [[0, 5], [2e-3, 5], [2.01e-3, 0], [8.5e-3, 0], [8.51e-3, 5], [12e-3, 5], [12.01e-3, 0], [18.5e-3, 0], [18.51e-3, 5], [24e-3, 5]]);
    L.vdc('V5', 15, 4, 5, 'VCC');
    G(L, 'U1', 'srlatch', [26, 14], ['S', 'R', 'CLEAN', 'CLEANN']);
    G(L, 'U2', 'tff', [42, 14], ['VCC', 'CLEAN', 'GND', 'GND', 'LAMP', 'LAMPN']);
    L.ledh('D1', 48, 13, 'LAMP', 'yellow'); L.ledh('D2', 30, 18, 'CLEANN', 'blue'); L.ledh('D3', 48, 18, 'LAMPN', 'red');
    probes(L, 'S', 'CLEAN', 'LAMP');
  });
}
