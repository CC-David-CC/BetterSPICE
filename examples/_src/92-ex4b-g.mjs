import { hand, sim, Q2N3904, Q2N3906, IRF540, swPwl } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch G: transistor amplifiers, hand-placed.
export default function (def) {
  // plain and emitter-degenerated current mirrors, collector voltage swept 0 to 10 V
  def({ slug: 'current-mirror-emitter-degeneration-output-resistance', category: 'Transistor amplifiers', name: 'Current mirror with and without emitter degeneration: output current against collector voltage',
    description: 'Two NPN current mirrors are fed about 1 mA from a 10 V rail and their output collectors are swept from 0 to 10 V by a ramp. The plain mirror lets its output current rise by 12 percent between 1 V and 10 V because of the Early effect, an output resistance of about 71 kΩ. A 470 Ω resistor in each emitter raises the output resistance about eighteen times, to 1.3 MΩ, and the current changes by only 0.7 percent.',
    tags: ['current mirror', 'degeneration', 'early effect', 'output resistance'],
    sim: sim(0.01, 5e-6, 11) }, c => {
    const H = hand(c);
    c.two('V1', 'vdc', [2, 0], 'd', 4, { v: 10 }); H.gnd('V1.1'); H.w('V1.0', [23, 0]);
    const mirror = (tag, x, re) => {
      c.two('RR' + tag, 'res', [x - 1, 0], 'd', 4, { r: 8800 });
      c.sym('QR' + tag, 'npn', [x, 8], 'ml', Q2N3904); c.sym('QO' + tag, 'npn', [x + 4, 8], 'r', Q2N3904);
      H.w('RR' + tag + '.1', 'QR' + tag + '.c'); H.w('QR' + tag + '.c', [x - 1, 4], [x + 2, 4], [x + 2, 8]);
      if (re) {
        c.two('RE' + tag + '1', 'res', [x - 1, 10], 'd', 4, { r: 470 }); c.two('RE' + tag + '2', 'res', [x + 5, 10], 'd', 4, { r: 470 });
        H.gnd('RE' + tag + '1.1'); H.gnd('RE' + tag + '2.1');
      } else { H.w('QR' + tag + '.e', [x - 1, 12]); H.gnd([x - 1, 12]); H.w('QO' + tag + '.e', [x + 5, 12]); H.gnd([x + 5, 12]); }
      c.two('VO' + tag, 'vpwl', [x + 8, 6], 'd', 4, { points: [[0, 0.01], [0.01, 10]] }); H.gnd('VO' + tag + '.1'); H.w('QO' + tag + '.c', [x + 5, 6], 'VO' + tag + '.0');
      H.i('I out ' + tag, 'QO' + tag, 'c'); H.tp('VCOL ' + tag, [x + 8, 6]);
    };
    mirror('A', 8, false); mirror('B', 24, true);
  });

  // common emitter stages with a high and a low collector resistor: the Miller effect on bandwidth
  def({ slug: 'miller-effect-common-emitter-gain-vs-bandwidth', category: 'Transistor amplifiers', name: 'Miller effect: a common-emitter stage with a gain of 83 has one seventh of the bandwidth of one with a gain of 8',
    description: 'Two common-emitter stages with a 10 kΩ source resistance differ only in their collector resistor, 1 kΩ and 100 Ω. The collector-base capacitance of the 2N3904, 3.6 pF, is multiplied by one plus the gain at the input, so the stage with a gain of 83 looks like 300 pF at its base and the stage with a gain of 8 like 33 pF. The -3 dB point measured from the source is 0.67 MHz for the first and 4.5 MHz for the second.',
    tags: ['miller effect', 'common emitter', 'bandwidth', 'frequency response'],
    sim: sim(0.001, 1e-6, 1), ac: ['VA', 1e3, 1e8] }, c => {
    const H = hand(c);
    const stage = (tag, y, rc) => {
      if (tag === 'A') { c.two('VA', 'vsin', [2, y + 6], 'd', 4, { amp: 0.001, freq: 10e3 }); H.gnd('VA.1'); H.lab('SIN', 'VA.0'); }
      c.two('RS' + tag, 'res', [4, y + 6], 'r', 4, { r: 10e3 }); H.lab('SIN', 'RS' + tag + '.0'); if (tag === 'A') H.w('VA.0', 'RSA.0');
      c.two('CI' + tag, 'cap', [8, y + 6], 'r', 4, { c: 10e-6 }); H.w('RS' + tag + '.1', 'CI' + tag + '.0');
      c.two('R1' + tag, 'res', [12, y + 2], 'd', 4, { r: 68e3 }); H.lab('VCC', 'R1' + tag + '.0');
      c.two('R2' + tag, 'res', [12, y + 6], 'd', 4, { r: 12e3 }); H.gnd('R2' + tag + '.1');
      c.sym('Q' + tag, 'npn', [16, y + 6], 'r', Q2N3904); H.w('CI' + tag + '.1', 'Q' + tag + '.b');
      c.two('RC' + tag, 'res', [17, y], 'd', 4, { r: rc }); H.lab('VCC', 'RC' + tag + '.0'); H.w('RC' + tag + '.1', 'Q' + tag + '.c');
      c.two('RE' + tag, 'res', [17, y + 8], 'd', 4, { r: 470 }); H.gnd('RE' + tag + '.1');
      c.two('CE' + tag, 'cap', [20, y + 8], 'd', 4, { c: 100e-6 }); H.gnd('CE' + tag + '.1'); H.w('Q' + tag + '.e', 'RE' + tag + '.0'); H.w([17, y + 8], 'CE' + tag + '.0');
      H.w('Q' + tag + '.c', [22, y + 4]);
      H.tp('OUT ' + tag, [22, y + 4]); H.tp('BASE ' + tag, [12, y + 6]);
    };
    stage('A', 4, 1000); stage('B', 26, 100);
    c.two('VCCS', 'vdc', [30, 4], 'd', 4, { v: 12 }); H.gnd('VCCS.1'); H.lab('VCC', 'VCCS.0');
  });

  // two-transistor constant current sink
  def({ slug: 'two-transistor-constant-current-sink-supply-sweep', category: 'Transistor amplifiers', name: 'Two-transistor current sink: a 62 Ω sense resistor sets 10 mA from 4 V of supply upwards',
    description: 'The 62 Ω resistor in the emitter of the output transistor carries the load current. When its voltage reaches one base-emitter drop, about 0.62 V, the second transistor starts to steal base current from the first and holds the current at 10 mA. A supply sweep from 0 to 15 V shows the current reaching 10.0 mA at 4 V and then creeping up only to 10.8 mA at 15 V.',
    tags: ['current sink', 'constant current', 'two transistor', 'sense resistor'],
    sim: sim(0.015, 1e-5, 16) }, c => {
    const H = hand(c);
    c.two('VS', 'vpwl', [4, 4], 'd', 4, { points: [[0, 0], [0.015, 15]] }); H.gnd('VS.1'); H.w('VS.0', [15, 4]);
    c.two('RB', 'res', [10, 4], 'd', 4, { r: 10e3 }); c.two('RL', 'res', [15, 4], 'd', 4, { r: 220 });
    c.sym('Q1', 'npn', [14, 10], 'r', Q2N3904); c.sym('Q2', 'npn', [11, 14], 'ml', Q2N3904);
    H.w('RL.1', 'Q1.c'); H.w('RB.1', [10, 12]); H.w([10, 10], 'Q1.b'); H.w('Q2.c', [10, 12]);
    c.two('RE', 'res', [15, 12], 'd', 4, { r: 62 }); H.w('Q1.e', 'RE.0'); H.gnd('RE.1');
    H.w('Q2.b', [13, 14], [13, 12], [15, 12]); H.w('Q2.e', [10, 16]); H.gnd([10, 16]);
    H.tp('RAIL', [4, 4]); H.tp('SENSE', [15, 12]); H.i('I load', 'RL');
  });

  // totem-pole gate driver against a weak logic output
  def({ slug: 'mosfet-totem-pole-gate-driver-npn-pnp-switching-speed', category: 'Transistor amplifiers', name: 'NPN and PNP totem-pole gate driver: switching a power MOSFET in 100 ns instead of 4 µs',
    description: 'A logic output with 1 kΩ of source resistance drives the gate of an IRF540 class MOSFET, which has about 1.5 nF of gate capacitance and more while it switches. Directly, the gate takes 4.2 µs to rise and 4.7 µs to fall. A complementary pair of 2N3904 and 2N3906 emitter followers between the logic output and the gate supplies the gate current instead and the transitions take 100 ns and 120 ns, so the transistor spends far less time half on. The gate then reaches only one base-emitter drop below the 10 V rail.',
    tags: ['gate driver', 'totem pole', 'mosfet', 'switching speed', 'push-pull'],
    sim: sim(40e-6, 2e-9, 25) }, c => {
    const H = hand(c);
    const row = (tag, y, totem) => {
      c.two('V' + tag, 'vpulse', [2, y + 4], 'd', 4, { v1: 0, v2: 10, delay: 2e-6, width: 18e-6, period: 40e-6, rise: 10e-9, fall: 10e-9 }); H.gnd('V' + tag + '.1');
      c.two('RS' + tag, 'res', [4, y + 4], 'r', 4, { r: 1000 }); H.w('V' + tag + '.0', 'RS' + tag + '.0');
      c.two('RG' + tag, 'res', [17, y + 4], 'r', 4, { r: 10 });
      if (totem) {
        c.sym('QN' + tag, 'npn', [15, y + 1], 'r', Q2N3904); c.sym('QP' + tag, 'pnp', [15, y + 7], 'mx', Q2N3906);
        H.w('RS' + tag + '.1', [13, y + 4]); H.w('QN' + tag + '.b', [13, y + 1], [13, y + 7], 'QP' + tag + '.b');
        H.w('QN' + tag + '.e', [16, y + 5]); H.w([16, y + 4], 'RG' + tag + '.0');
        H.lab('V10', 'QN' + tag + '.c'); H.gnd('QP' + tag + '.c');
      } else H.w('RS' + tag + '.1', 'RG' + tag + '.0');
      c.sym('M' + tag, 'nmos', [25, y + 4], 'r', IRF540, 'power'); H.w('RG' + tag + '.1', 'M' + tag + '.g'); H.gnd('M' + tag + '.s');
      c.two('RD' + tag, 'res', [26, y - 2], 'd', 4, { r: 12 }); H.lab('V24', 'RD' + tag + '.0'); H.w('RD' + tag + '.1', 'M' + tag + '.d');
      H.tp('IN ' + tag, [8, y + 4]); H.tp('GATE ' + tag, [21, y + 4]); H.tp('DRAIN ' + tag, [26, y + 2]);
    };
    row('A', 4, false); row('B', 24, true);
    c.two('V10S', 'vdc', [34, 4], 'd', 4, { v: 10 }); H.lab('V10', 'V10S.0'); H.gnd('V10S.1');
    c.two('V24S', 'vdc', [38, 4], 'd', 4, { v: 24 }); H.lab('V24', 'V24S.0'); H.gnd('V24S.1');
  });
}
