import { hand, sim, ledLoad, windowCmp } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, batch 5: Peltier modules and ultrasonic range sensors, hand-placed.
export default function (def) {
  def({ slug: 'peltier-h-bridge-reversible-heat-and-cool', category: 'Sensors', name: 'Peltier module in an H-bridge that heats, coasts and cools by reversing the current',
    description: 'A 2 Ω Peltier module sits between the two outputs of an H-bridge driver on 12 V. IN1 high drives current one way and the cold face cools, IN2 high drives it the other way and the same face heats. The program runs 0.45 s one way, a 0.2 s pause and 0.5 s the other way. The current is 5.45 A at first and falls to 5.36 A as the temperature difference builds up a Seebeck voltage against the supply.',
    tags: ['peltier', 'h-bridge', 'thermoelectric', 'reversing'],
    sim: sim(1.5, 0.15, 1e-3, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 12 }, 'V12');
    c.sym('U1', 'hbridge', [20, 14], 'r', { rds_on: 0.1, ilim: 8 }, 'in1_in2');
    H.lab('V12', 'U1.vm'); H.gnd('U1.gnd');
    H.vsrc('V2', 'vpwl', 6, 10, { points: [[0, 0], [0.05, 0], [0.0501, 5], [0.5, 5], [0.5001, 0], [1.5, 0]] });
    H.vsrc('V3', 'vpwl', 6, 20, { points: [[0, 0], [0.7, 0], [0.7001, 5], [1.2, 5], [1.2001, 0], [1.5, 0]] });
    H.w('V2.0', [14, 10], [14, 13], 'U1.in1');
    H.w('V3.0', [14, 20], [14, 15], 'U1.in2');
    c.two('P1', 'peltier', [30, 13], 'd', 4, { r: 2, seebeck: 0.05, rth: 1 });
    H.w('U1.out1', 'P1.0'); H.w('U1.out2', [26, 15], [26, 17], 'P1.1');
    H.tp('OUT1', [26, 13]); H.tp('OUT2', [26, 16]);
    H.i('I module', 'P1');
  });

  def({ slug: 'peltier-constant-current-driver-op-amp-mosfet', category: 'Sensors', name: 'Peltier module driven by a constant-current regulator with an op-amp and a MOSFET',
    description: 'An op-amp compares the voltage across a 0.1 Ω sense resistor with a 0.25 V set point and drives an N-channel MOSFET in series with the Peltier module, so the module carries 2.5 A whatever its voltage does. The current stays the same as the module warms up and its resistance and Seebeck voltage change. The MOSFET takes the rest of the 12 V, about 6.7 V at 2.5 A, so it needs a heat sink. At 0.1 V set point the current is 1.0 A.',
    tags: ['peltier', 'constant current', 'op-amp', 'mosfet', 'thermoelectric'],
    sim: sim(0.5, 0.05, 1e-4, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 12 }, 'V12');
    H.vsrc('VS', 'vdc', 10, 16, { v: 0.25 });
    c.sym('U1', 'opamp', [24, 15], 'r', { rail: 0.05 }, '5pin');
    H.lab('V12', 'U1.v+'); H.gnd('U1.v-');
    H.w('VS.0', 'U1.in+');
    c.sym('Q1', 'nmos', [34, 16], 'r', { vto: 2, kp: 20 }, 'power');
    c.two('RT', 'res', [28, 15], 'r', 4, { r: 100 });
    H.w('U1.out', 'RT.0'); H.w('RT.1', [32, 16]);
    c.two('P1', 'peltier', [35, 8], 'd', 4, { r: 2, seebeck: 0.05, rth: 1 }); H.lab('V12', 'P1.0');
    H.w('P1.1', [35, 14], 'Q1.d');
    c.two('RS', 'res', [35, 18], 'd', 4, { r: 0.1 }); H.gnd('RS.1');
    H.w('Q1.s', 'RS.0');
    H.w('Q1.s', [38, 18], [38, 5], [18, 5], [18, 14], 'U1.in-');
    c.two('CF', 'cap', [28, 8], 'l', 4, { c: 10e-9 });
    H.w([28, 15], 'CF.0'); H.w('CF.1', [18, 8]);
    H.tp('SET', [15, 16]); H.tp('SENSE', [36, 18]); H.tp('GATE', 'Q1.g');
    H.i('I module', 'P1');
  });

  def({ slug: 'ultrasonic-proximity-switch-pulse-width-comparison', category: 'Sensors', name: 'Ultrasonic proximity switch that compares the echo pulse width with an RC delay',
    description: 'An HC-SR04 type ranger gets a 10 µs trigger every 30 ms and returns an echo pulse whose width is 2 times the distance divided by the speed of sound (5.8 ms per metre). The echo charges 25 kΩ and 100 nF, a comparator watches that RC voltage and a D flip-flop samples the result at the end of the echo. If the echo lasted longer than the 1.7 ms delay, the object is farther than 0.30 m, otherwise the red lamp lights. At 0.2 m the lamp is on, at 0.5 m it is off.',
    tags: ['ultrasonic', 'proximity', 'pulse width', 'flip-flop', 'distance'],
    sim: sim(0.07, 0.007, 2e-6, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    H.vsrc('V2', 'vpulse', 4, 18, { v1: 0, v2: 5, delay: 10e-3, width: 20e-6, period: 30e-3, rise: 1e-7, fall: 1e-7 });
    c.sym('U1', 'ultrasonic', [14, 14], 'r', { dist: 0.2 });
    H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    H.w('V2.0', [4, 14], 'U1.trig');
    c.two('RD', 'res', [28, 14], 'r', 4, { r: 24900 });
    c.two('CD', 'cap', [32, 14], 'd', 4, { c: 100e-9 }); H.gnd('CD.1');
    c.sym('U2', 'comparator', [40, 14], 'r', {}); H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('U1.echo', 'RD.0'); H.w('RD.1', [36, 14], [36, 15], 'U2.in+');
    c.two('R3', 'res', [37, 0], 'd', 4, { r: 10000 }); H.lab('VCC', 'R3.0');
    c.two('R4', 'res', [37, 4], 'd', 4, { r: 10000 }); H.gnd('R4.1');
    H.w([37, 4], [35, 4], [35, 13], 'U2.in-');
    c.sym('U4', 'gate', [31, 23], 'r', { vcc: 5 }, 'inv');
    H.w([24, 14], [24, 23], 'U4.in');
    c.sym('U3', 'dff', [52, 22], 'r', { vdd: 5 });
    H.w('U2.out', [47, 14], [47, 21], 'U3.d');
    H.w('U4.out', 'U3.clk');
    H.w('U3.q', [62, 21]); ledLoad(H, '6', 62, 21, 'green');
    H.w('U3.qn', [58, 23]); ledLoad(H, '5', 58, 23, 'red');
    H.tp('ECHO', [22, 14]); H.tp('RC', [34, 14]); H.tp('DONE', [45, 14]); H.tp('NEAR', [56, 23]); H.tp('FAR', [60, 21]);
    c.v('TRIG', [8, 14]);
  });

  def({ slug: 'ultrasonic-parking-assistant-echo-averaging-window', category: 'Sensors', name: 'Ultrasonic parking assistant: averaged echo width and a window detector',
    description: 'An HC-SR04 type ranger triggered every 30 ms returns an echo whose width is proportional to the distance. A 330 kΩ and 1 µF filter averages the 5 V echo into a voltage proportional to the distance, 0.29 V per 0.3 m. A window detector lights the red lamp below 0.30 m (too close) and the green lamp above 1.0 m (clear). At 0.2 m the average is 0.19 V and the red lamp is on, at 0.6 m there is no lamp and at 1.5 m the green lamp is on.',
    tags: ['ultrasonic', 'parking', 'distance', 'window comparator', 'averaging'],
    sim: sim(1.8, 0.18, 1e-4, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    H.vsrc('V2', 'vpulse', 4, 18, { v1: 0, v2: 5, delay: 5e-3, width: 20e-6, period: 30e-3, rise: 1e-7, fall: 1e-7 });
    c.sym('U1', 'ultrasonic', [14, 14], 'r', { dist: 0.2 });
    H.lab('VCC', 'U1.vcc'); H.gnd('U1.gnd');
    H.w('V2.0', [4, 14], 'U1.trig');
    c.two('RA', 'res', [22, 14], 'r', 4, { r: 330000 });
    c.two('CA', 'cap', [26, 14], 'd', 4, { c: 1e-6 }); H.gnd('CA.1');
    H.w('U1.echo', 'RA.0');
    const w = windowCmp(H, { ox: 36, oy: 14, from: [26, 14], hi: [100000, 24000], lo: [100000, 6200], ids: { rh1: 'R1', rh2: 'R2', rl1: 'R3', rl2: 'R4', uh: 'U2', ul: 'U3' } });
    H.w(w.hiOut, [56, 10]); ledLoad(H, '5', 56, 10, 'green');
    H.w(w.loOut, [54, 19], [54, 22], [56, 22]); ledLoad(H, '6', 56, 22, 'red');
    H.tp('ECHO', [20, 14]); H.tp('AVG', [30, 14]); H.tp('HI', [39, 6]); H.tp('LO', [39, 22]); H.tp('CLEAR', [53, 10]); H.tp('CLOSE', [53, 19]);
  });
}
