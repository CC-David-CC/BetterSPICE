import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 3b, batch D (switching converters, basics, diodes, control): buck IC sequencing, Darlington array,
// dual diodes, JFET circuits, triac burst-fire, gyrator.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  // one synchronous buck stage around the IC at origin o: input capacitor, bootstrap capacitor, inductor, output capacitor, feedback divider
  const stage = (c, H, id, o, rin, vout, r1, l) => {
    const [x, y] = o, U = 'U' + id;
    c.sym(U, 'buckic', o, 'r', { vref: 0.8, fsw: 500000, ilim: 3, ss_time: 5e-4 }, 'sync');
    c.two('CI' + id, 'cap', [x - 8, y - 8], 'd', 4, { c: 22e-6, esr: 0.01 }); H.lab(rin, 'CI' + id + '.0'); H.gnd('CI' + id + '.1');
    H.w('CI' + id + '.0', [x - 6, y - 8], [x - 6, y - 2], U + '.vin');
    c.two('CB' + id, 'cap', [x, y - 6], 'r', 4, { c: 100e-9 }); H.w(U + '.bst', 'CB' + id + '.0'); H.w('CB' + id + '.1', U + '.sw');
    c.two('L' + id, 'ind', [x + 4, y - 1], 'r', 6, { l, dcr: 0.03 });
    c.two('CO' + id, 'cap', [x + 12, y - 1], 'd', 4, { c: 47e-6, esr: 0.01 }); H.gnd('CO' + id + '.1');
    H.w('L' + id + '.1', [x + 18, y - 1]); H.lab(vout, [x + 18, y - 1]);
    c.two('RA' + id, 'res', [x + 18, y - 1], 'd', 5, { r: r1 });
    c.two('RB' + id, 'res', [x + 18, y + 4], 'd', 5, { r: 10000 }); H.gnd('RB' + id + '.1');
    H.w(U + '.fb', [x + 7, y + 1], [x + 7, y + 4], 'RB' + id + '.0');
    H.gnd(U + '.gnd');
  };

  def({ slug: 'sync-buck-ic-power-good-sequencing-5v-then-3v3', category: 'Switching converters', name: 'Two synchronous buck ICs sequenced by the power-good pin: 5 V first, then 3.3 V',
    description: 'A 12 V rail feeds a synchronous buck IC that makes 5 V. Its power-good (PG) output, pulled up to the 5 V rail, enables a second buck IC that makes 3.3 V from the 5 V. The 3.3 V rail starts only once the 5 V rail is in regulation and never before it. Both ICs soft-start in 0.5 ms and switch at 500 kHz. The 5 V rail passes 4.5 V at 0.73 ms, PG rises at 0.75 ms and the 3.3 V rail reaches 3.0 V at 1.40 ms.',
    tags: ['buckic', 'sync', 'power good', 'sequencing', 'soft start'],
    sim: sim(4e-3, 4e-4, 5e-8, 14, {}) }, c => {
    const H = hand(c);
    c.two('VS', 'vpwl', [4, 8], 'd', 4, { points: [[0, 0], [1e-4, 12], [4e-3, 12]] }); H.gnd('VS.1');
    stage(c, H, '1', [24, 16], 'V12', 'V5', 52300, 15e-6); H.w('VS.0', 'CI1.0');
    H.w([18, 14], [18, 16], 'U1.en');
    c.two('RPG', 'res', [16, 18], 'u', 4, { r: 100000 }); H.lab('V5', 'RPG.1'); H.w('U1.pg', 'RPG.0'); H.lab('PG1', 'RPG.0');
    stage(c, H, '2', [66, 16], 'V5', 'V33', 31600, 10e-6);
    H.w('U2.en', [60, 16]); H.lab('PG1', [60, 16]);
    c.two('RPG2', 'res', [58, 18], 'u', 4, { r: 100000 }); H.lab('V33', 'RPG2.1'); H.w('U2.pg', 'RPG2.0');
    c.two('RL1', 'res', [46, 15], 'd', 4, { r: 25 }); H.w([42, 15], 'RL1.0'); H.gnd('RL1.1');
    c.two('RL2', 'res', [88, 15], 'd', 4, { r: 11 }); H.w([84, 15], 'RL2.0'); H.gnd('RL2.1');
    H.tp('V5', [42, 15]); H.tp('V33', [84, 15]); H.tp('PG1', [20, 18]); H.pr('V12', 'VS.0');
  });

  def({ slug: 'uln2803-solenoid-valve-driver-paralleled-channels-com-clamp', category: 'Basics', name: 'An 8-channel Darlington array driving four 12 V solenoid valves with two channels in parallel each',
    description: 'A ULN2803 sinks the current of four 12 V solenoid valves from 3.3 V logic signals. Each valve coil is 18 Ω and takes 0.67 A, more than one channel can carry (0.5 A), so two inputs and two outputs are joined for each valve and each channel carries 0.33 A. The COM pin is tied to the 12 V rail: it holds the clamp diodes, which catch the voltage spike that a coil makes when its output turns off, so the output never goes more than about a diode drop above 12 V. The valves are switched on one after another, 20 ms apart.',
    tags: ['darr', 'uln2803', 'solenoid', 'inductive load', 'clamp diode'],
    sim: sim(0.14, 0.014, 2e-5, 14, {}) }, c => {
    const H = hand(c);
    const pulse = (id, x, y, delay) => { c.two(id, 'vpulse', [x, y], 'd', 4, { v1: 0, v2: 3.3, delay, rise: 1e-6, fall: 1e-6, width: 0.06, period: 1 }); H.gnd(id + '.1'); };
    pulse('V1', 4, 14, 0.01); pulse('V2', 8, 18, 0.03); pulse('V3', 12, 22, 0.05); pulse('V4', 16, 26, 0.07);
    c.sym('U1', 'darr', [30, 20], 'r', { vce_sat: 0.9, imax: 0.5 }, 'uln2803');
    const pairs = [[1, 2, 14, 'V1'], [3, 4, 18, 'V2'], [5, 6, 22, 'V3'], [7, 8, 26, 'V4']];
    for (const [a1, a2, ym, v] of pairs) {
      H.w('U1.in' + a1, [25, ym - 1], [25, ym + 1], 'U1.in' + a2);
      H.w(v + '.0', [25, ym]);
    }
    H.gnd('U1.gnd');
    const outs = [[8, 7, 14, 'S4'], [6, 5, 18, 'S3'], [4, 3, 22, 'S2'], [2, 1, 26, 'S1']];
    for (const [o1, o2, ym, sv] of outs) {
      H.w('U1.out' + o1, [35, ym - 1], [35, ym + 1], 'U1.out' + o2);
      c.two(sv, 'solenoid', [38, ym], 'r', 6, { v_rated: 12, r: 18 }, 'valve'); H.w([35, ym], sv + '.0');
      H.w(sv + '.1', [46, ym]);
    }
    H.w([46, 14], [46, 26]); H.w('U1.com', [30, 7], [46, 7], [46, 14]);
    c.two('VS', 'vdc', [50, 14], 'd', 4, { v: 12 }); H.w('VS.0', [46, 14]); H.gnd('VS.1');
    H.tp('IN1', [20, 14]); H.tp('OUT1', [36, 26]); H.tp('OUT2', [36, 22]);
    H.i('I valve 1', 'S1'); H.i('I valve 2', 'S2'); H.i('I valve 3', 'S3'); H.i('I valve 4', 'S4');
  });

  def({ slug: 'center-tapped-full-wave-rectifier-dual-schottky-bat54c', category: 'Diode circuits', name: 'Full-wave rectifier for a 6-0-6 V transformer with one dual Schottky diode (BAT54C class)',
    description: 'The two halves of a 6-0-6 V transformer secondary (6 V RMS each, 180 degrees apart, 5 Ω of winding resistance each) feed the two anodes of one common-cathode dual Schottky diode in a SOT-23 package. Whichever half is positive conducts, so both half-cycles charge the 1000 µF capacitor and the ripple is at 100 Hz, twice the mains frequency. Into 100 Ω the output is 6.6 V with 0.45 V of ripple, and each diode carries only the current of its own half-cycle, 33 mA on average and 0.27 A at the peak.',
    tags: ['diode2', 'rectifier', 'schottky', 'center tap', 'power supply'],
    sim: sim(0.1, 0.01, 5e-5, 10, {}) }, c => {
    const H = hand(c);
    c.two('VA', 'vsin', [6, 8], 'd', 4, { amp: 8.485, freq: 50 }); H.gnd('VA.1');
    c.two('VB', 'vsin', [6, 18], 'd', 4, { amp: 8.485, freq: 50, phase: 180 }); H.gnd('VB.1');
    c.sym('D1', 'diode2', [20, 13], 'r', { kind: 'schottky' }, 'cc');
    c.two('RWA', 'res', [8, 8], 'r', 4, { r: 5 }); H.w('VA.0', 'RWA.0'); H.w('RWA.1', [12, 12], 'D1.a1');
    c.two('RWB', 'res', [8, 18], 'r', 4, { r: 5 }); H.w('VB.0', 'RWB.0'); H.w('RWB.1', [14, 18], [14, 14], 'D1.a2');
    c.two('C1', 'cap', [30, 13], 'd', 4, { c: 1e-3, esr: 0.1 }); H.gnd('C1.1');
    c.two('RL', 'res', [36, 13], 'd', 4, { r: 100 }); H.gnd('RL.1');
    H.w('D1.k', 'RL.0');
    H.tp('A', [7, 8]); H.tp('B', [7, 18]); H.tp('OUT', [26, 13]); H.tp('AK', [16, 12]); H.tp('BK', [16, 14]);
    H.i('I diode', 'D1', 'k');
  });

  def({ slug: 'p-channel-jfet-source-follower-piezo-pickup-buffer', category: 'Transistor amplifiers', name: 'A P-channel JFET source follower that buffers a high-impedance piezo pickup',
    description: 'A piezo pickup behaves like a source with several hundred kΩ of source resistance. Connected straight to a 10 kΩ load it would lose almost all of its signal, 33.6 dB of it. A P-channel JFET source follower with a 1 MΩ gate resistor presents 1 MΩ to the pickup and a few hundred ohms to the load, and the loss falls to 5.7 dB. The gate is biased to the 12 V supply, the source sits 1.36 V below it, and the voltage gain into 10 kΩ is 0.76. The drain goes to ground.',
    tags: ['pjf', 'jfet', 'source follower', 'buffer', 'piezo'],
    sim: sim(0.02, 0.002, 1e-5, 12, { ac: { source: 'VIN', fStart: 1, fStop: 1e5, ppd: 20 } }) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 6, { v: 12 }, 'V12');
    c.two('VIN', 'vsin', [4, 18], 'd', 4, { amp: 0.1, freq: 1000 }); H.gnd('VIN.1');
    c.two('RP', 'res', [8, 18], 'r', 5, { r: 470000 }); H.w('VIN.0', 'RP.0');
    c.two('CIN', 'cap', [13, 18], 'r', 4, { c: 10e-9 });
    c.sym('J1', 'pjf', [24, 18], 'mx', { vto: 2, beta: 1e-3 });
    H.w('CIN.1', 'J1.g'); H.gnd('J1.d');
    c.two('RG', 'res', [20, 12], 'd', 6, { r: 1e6 }); H.lab('V12', 'RG.0'); H.w('RG.1', [20, 18]);
    c.two('RS', 'res', [25, 10], 'd', 6, { r: 3300 }); H.lab('V12', 'RS.0');
    c.two('CO', 'cap', [30, 16], 'r', 4, { c: 1e-6 }); H.w('J1.s', 'CO.0');
    c.two('RL', 'res', [36, 16], 'd', 4, { r: 10000 }); H.w('CO.1', 'RL.0'); H.gnd('RL.1');
    H.tp('SRC', [6, 18]); H.tp('GATE', [18, 18]); H.tp('SOURCE', [28, 16]); H.tp('OUT', [35, 16]);
  });

  def({ slug: 'triac-burst-fire-heater-power-control-comparator-ramp', category: 'Control systems', name: 'A triac burst-fire power controller for a 1 kW heater: a comparator against a 0.2 s ramp',
    description: 'A 230 V, 50 Hz heater of 1 kW is switched by a triac in bursts of whole mains cycles instead of by phase angle. A comparator compares a setpoint with a ramp that repeats every 0.2 s, which is 10 mains cycles: it is high while the ramp is below the setpoint, so the heater is on for that fraction of every 0.2 s. At a setpoint of 0.3 the triac conducts for about 3 cycles in 10 and the average power is about 300 W. There is no radio interference from phase cutting, which is why ovens and 3D printer beds use it.',
    tags: ['triac', 'burst fire', 'heater', 'comparator', 'time proportional'],
    sim: { dt: 1e-5, speed: 0.06, vRange: 330, simulate: { stop: 0.55, maxStep: 2e-5 } } }, c => {
    const H = hand(c);
    c.two('VAC', 'vsin', [4, 8], 'd', 4, { amp: 325, freq: 50 }); H.gnd('VAC.1');
    c.two('RH', 'res', [8, 8], 'r', 8, { r: 52.9 }); H.w('VAC.0', 'RH.0');
    c.sym('T1', 'triac', [24, 12], 'r', { igt: 0.01, ih: 0.015, vtm: 1.5, quadrants: '1234' });
    H.w('RH.1', [22, 8], 'T1.mt2'); H.gnd('T1.mt1');
    c.two('RG', 'res', [25, 14], 'd', 4, { r: 1000 }); H.w('T1.gate', 'RG.0');
    c.sym('U1', 'comparator', [20, 26], 'r', {});
    H.w('RG.1', [25, 26], 'U1.out');
    c.two('VCC', 'vdc', [4, 22], 'd', 4, { v: 12 }); H.lab('V12', 'VCC.0'); H.gnd('VCC.1');
    H.lab('V12', 'U1.v+'); H.gnd('U1.v-');
    c.two('VR', 'vpwl', [8, 25], 'd', 4, { points: [[0, 0], [0.2, 1]], r: 0 }); H.gnd('VR.1');
    c.two('VSP', 'vdc', [14, 27], 'd', 4, { v: 0.3 }); H.gnd('VSP.1');
    H.w('VR.0', 'U1.in-'); H.w('VSP.0', 'U1.in+');
    H.tp('LINE', [6, 8]); H.tp('LOAD', [22, 10]); H.tp('CTRL', [24, 26]); H.tp('RAMP', [12, 25]); H.tp('SET', [16, 27]);
    H.i('I heater', 'RH');
  });

  def({ slug: 'gyrator-simulated-10-henry-inductor-hum-band-pass', category: 'Filters', name: 'A gyrator made of two transconductance sources simulates a 10 H inductor in a 159 Hz band-pass',
    description: 'Two voltage-controlled current sources of 0.1 mS connected back to back with a 100 nF capacitor behave as a 10 H inductor (L = C / gm squared), which no real coil of a few cubic centimetres could be. That inductor in parallel with a 100 nF capacitor and a 100 kΩ feed resistor makes a parallel resonant band-pass filter at 159.2 Hz with a Q of 10, a 16 Hz wide pass band. A 1 V tone at the resonance goes through, tones one octave away are down by 23.5 dB.',
    tags: ['vccs', 'gyrator', 'active inductor', 'band-pass', 'resonance'],
    sim: sim(0.1, 0.01, 2e-5, 2, { ac: { source: 'VIN', fStart: 20, fStop: 2000, ppd: 100 } }) }, c => {
    const H = hand(c);
    c.two('VIN', 'vsin', [4, 12], 'd', 4, { amp: 1, freq: 159.15 }); H.gnd('VIN.1');
    c.two('RS', 'res', [8, 12], 'r', 6, { r: 100000 }); H.w('VIN.0', 'RS.0');
    c.two('C1', 'cap', [14, 12], 'd', 4, { c: 100e-9 }); H.gnd('C1.1');
    c.sym('G1', 'vccs', [30, 14], 'r', { gm: 1e-4 });
    H.w('RS.1', 'G1.+'); H.gnd('G1.-'); H.gnd('G1.c-');
    c.two('C2', 'cap', [24, 13], 'd', 4, { c: 100e-9 }); H.w('G1.c+', 'C2.0'); H.gnd('C2.1');
    c.sym('G2', 'vccs', [46, 14], 'r', { gm: 1e-4 });
    H.w('G2.+', [46, 10], [50, 10]); H.lab('P2', [46, 10]); H.lab('P2', [26, 13]);
    c.two('RO', 'res', [50, 10], 'd', 4, { r: 1e7 }); H.gnd('RO.1');
    H.gnd('G2.-');
    H.w('G2.c+', [40, 13]); H.gnd([40, 13]);
    H.w('G2.c-', [42, 15]); H.lab('P1', [42, 15]); H.lab('P1', [14, 12]);
    H.tp('SRC', [6, 12]); H.tp('P1', [20, 12]);
  });
}
