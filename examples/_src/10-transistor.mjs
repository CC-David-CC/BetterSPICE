import { vert, horz } from './_h.mjs';
import { Q2N3904, Q2N3906, D1N4148, BSS138 } from './_models.mjs';

// Transistor symbols (editor pin table): centre C, collector/drain (C.x+1, C.y-2), base/gate (C.x-2, C.y), emitter/source (C.x+1, C.y+2).
const S = (speed, vr, stop) => ({ dt: Math.min(1e-6, speed / 2000), speed, vRange: vr, simulate: { stop, maxStep: Math.min(1e-6, stop / 5000) } });

export default function (def) {
  const cat = 'Transistor amplifiers';

  def({ slug: 'common-emitter', category: cat, name: 'Common-emitter amplifier (2N3904)',
    description: 'R1/R2 bias the base at 2.1 V, RE sets about 1.4 mA, and CE bypasses RE for AC, so the gain is about −RC‖RL / r_e: r_e = 26 mV / 1.4 mA ≈ 19 Ω gives −168 for 3.2 kΩ, and the transistor\'s output resistance (Early voltage 74 V) takes it to about −158 as simulated. A 10 mV input comes out inverted at about 1.6 V. Remove CE and the gain drops to −RC‖RL / (RE + r_e) ≈ −3.1 (the 10 kΩ load is in parallel with RC, so not RC/RE = 4.7).',
    sim: S(2e-3, 12, 0.01) }, c => {
    c.wire([2, 2], [18, 2]); c.wire([2, 18], [26, 18]);
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 12 });
    vert(c, 'V1', 'vsin', 6, 10, 18, { amp: 0.01, freq: 1000 });
    horz(c, 'CIN', 'cap', 10, 6, 12, { c: 10e-6 });
    c.add('R1', 'res', [[12, 2], [12, 10]], { r: 47000 });
    c.add('R2', 'res', [[12, 10], [12, 18]], { r: 10000 });
    c.sym('Q1', 'npn', [17, 10], 'r', Q2N3904);
    c.wire([12, 10], [15, 10]);
    vert(c, 'RC', 'res', 18, 2, 8, { r: 4700 });
    c.wire([18, 12], [18, 13], [22, 13]);
    c.add('RE', 'res', [[18, 13], [18, 18]], { r: 1000 });
    c.add('CE', 'cap', [[22, 13], [22, 18]], { c: 100e-6 });
    c.wire([18, 8], [20, 8]);
    horz(c, 'COUT', 'cap', 8, 20, 26, { c: 10e-6 });
    c.add('RL', 'res', [[26, 8], [26, 18]], { r: 10000 });
    c.gnd([9, 18]);
    c.label('VOUT', [26, 8]);
    c.v('V in', [6, 10]).v('V collector', [18, 8]).v('V out', [26, 8]);
  });

  def({ slug: 'emitter-follower', category: cat, name: 'Emitter follower (common collector)',
    description: 'The emitter follows the base one V_BE lower with a gain just under 1, but the source now only supplies the base current: the 1 kΩ load is driven from a 47 kΩ-impedance source with almost no loss. With the 2 V peak input of this run the 2.4 mA bias cannot supply the 2.9 mA that the 2.2 kΩ || 1 kΩ load needs on the negative half, so those peaks flatten at about -1.6 V (the positive peaks reach +1.97 V).',
    sim: S(2e-3, 12, 0.01) }, c => {
    c.wire([2, 2], [18, 2]); c.wire([2, 18], [26, 18]);
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 12 });
    vert(c, 'V1', 'vsin', 6, 10, 18, { amp: 2, freq: 1000 });
    horz(c, 'CIN', 'cap', 10, 6, 12, { c: 10e-6 });
    c.add('R1', 'res', [[12, 2], [12, 10]], { r: 47000 });
    c.add('R2', 'res', [[12, 10], [12, 18]], { r: 47000 });
    c.sym('Q1', 'npn', [17, 10], 'r', Q2N3904);
    c.wire([12, 10], [15, 10]);
    c.wire([18, 8], [18, 2]);
    c.add('RE', 'res', [[18, 12], [18, 18]], { r: 2200 });
    c.wire([18, 12], [20, 12]);
    horz(c, 'COUT', 'cap', 12, 20, 26, { c: 47e-6 });
    c.add('RL', 'res', [[26, 12], [26, 18]], { r: 1000 });
    c.gnd([9, 18]);
    c.label('VOUT', [26, 12]);
    c.v('V in', [6, 10]).v('V emitter', [18, 12]).v('V out', [26, 12]);
  });

  def({ slug: 'differential-pair', category: cat, name: 'Long-tailed differential pair',
    description: 'Q1 and Q2 share the 1 mA tail current set by RT. A 20 mV difference between the bases steers current from one collector to the other: each collector swings by about ±1 V around 7 V, in opposite directions (gain ≈ g_m·RC/2 ≈ 95). Common-mode signals barely move the outputs.',
    sim: S(2e-3, 12, 0.01) }, c => {
    c.wire([2, 2], [20, 2]);
    c.add('VCC', 'vdc', [[2, 2], [2, 6]], { v: 12 });
    c.add('VEE', 'vdc', [[2, 6], [2, 10]], { v: 12 });
    c.wire([2, 6], [4, 6]); c.gnd([4, 6]);
    c.wire([2, 10], [2, 22], [16, 22]);
    vert(c, 'RC1', 'res', 12, 2, 10, { r: 10000 });
    vert(c, 'RC2', 'res', 20, 2, 10, { r: 10000 });
    c.sym('Q1', 'npn', [11, 12], 'r', Q2N3904);   // c (12,10) b (9,12) e (12,14)
    c.sym('Q2', 'npn', [21, 12], 'ml', Q2N3904);  // c (20,10) b (23,12) e (20,14)
    c.wire([12, 14], [12, 16], [20, 16], [20, 14]);
    c.add('RT', 'res', [[16, 16], [16, 22]], { r: 11300 });
    c.add('V1', 'vsin', [[6, 12], [6, 16]], { amp: 0.01, freq: 1000 });
    c.wire([6, 12], [9, 12]);
    c.wire([6, 16], [6, 18]); c.gnd([6, 18]);
    c.wire([23, 12], [26, 12], [26, 14]); c.gnd([26, 14]);
    c.label('OUT1', [12, 10]).label('OUT2', [20, 10]).label('VNEG', [2, 22]);
    c.v('V in', [6, 12]).v('OUT1', [12, 10]).v('OUT2', [20, 10]).v('V tail', [16, 16]);
  });

  def({ slug: 'current-mirror', category: cat, name: 'BJT current mirror',
    description: 'Q1 is diode-connected: R1 sets about 1.1 mA through it, and Q2, with the same V_BE, copies that current into its collector. Sweep the load voltage V2 from 1 V to 11 V: I out stays near 1.1 mA (rising slightly with the Early effect) until Q2 saturates.',
    sim: S(0.2, 12, 1) }, c => {
    c.wire([2, 2], [8, 2]);
    vert(c, 'VCC', 'vdc', 2, 2, 16, { v: 12 });
    c.add('R1', 'res', [[8, 2], [8, 6]], { r: 10000 });
    c.sym('Q1', 'npn', [9, 10], 'ml', Q2N3904); // c (8,8) b (11,10) e (8,12)
    c.sym('Q2', 'npn', [15, 10], 'r', Q2N3904);  // c (16,8) b (13,10) e (16,12)
    c.wire([8, 6], [8, 8]);
    c.wire([8, 6], [12, 6], [12, 10]);
    c.wire([11, 10], [13, 10]);
    c.wire([8, 12], [8, 16]); c.wire([16, 12], [16, 16]);
    c.wire([16, 8], [16, 6], [20, 6]);
    c.add('RL', 'res', [[20, 6], [24, 6]], { r: 100 });
    c.add('V2', 'vpwl', [[24, 6], [24, 16]], { points: [[0, 1], [1, 11]] });
    c.wire([2, 16], [24, 16]);
    c.gnd([13, 16]);
    c.v('V out', [16, 8]).i('I ref', 'R1').i('I out', 'RL');
  });

  def({ slug: 'class-ab-push-pull', category: cat, name: 'Class-AB push-pull output stage',
    description: 'Q1 sources and Q2 sinks current into the 8 Ω load. D1 and D2 hold the bases about 1.2 V apart so both transistors conduct a little at zero crossing: no crossover notch. Short D1 and D2 to see class-B crossover distortion appear.',
    sim: S(2e-3, 12, 0.01) }, c => {
    c.add('VP', 'vdc', [[2, 2], [2, 6]], { v: 12 });
    c.add('VN', 'vdc', [[2, 6], [2, 10]], { v: 12 });
    c.wire([2, 6], [4, 6]); c.gnd([4, 6]);
    c.wire([2, 2], [18, 2]);
    c.wire([2, 10], [2, 22], [18, 22]);
    c.add('R1', 'res', [[12, 2], [12, 8]], { r: 1000 });
    c.add('D1', 'diode', [[12, 10], [12, 12]], D1N4148, 'signal');
    c.add('D2', 'diode', [[12, 12], [12, 14]], D1N4148, 'signal');
    c.wire([12, 8], [12, 10]);
    c.add('R2', 'res', [[12, 14], [12, 22]], { r: 1000 });
    c.sym('Q1', 'npn', [17, 8], 'r', { ...Q2N3904, is: 1e-14 });   // c (18,6) b (15,8) e (18,10)
    c.sym('Q2', 'pnp', [17, 16], 'mx', { ...Q2N3906, is: 1e-14 }); // c (18,18) b (15,16) e (18,14)
    c.wire([18, 6], [18, 2]); c.wire([18, 18], [18, 22]);
    c.wire([12, 8], [15, 8]); c.wire([12, 14], [14, 14], [14, 16], [15, 16]);
    c.wire([18, 10], [18, 12], [18, 14]);
    c.wire([18, 12], [24, 12]);
    vert(c, 'RL', 'res', 24, 12, 20, { r: 8 });
    c.gnd([24, 20]);
    c.add('V1', 'vsin', [[8, 12], [8, 16]], { amp: 8, freq: 1000 });
    c.add('C1', 'cap', [[8, 12], [12, 12]], { c: 100e-6 });
    c.wire([8, 16], [8, 18]); c.gnd([8, 18]);
    c.label('VOUT', [24, 12]);
    c.v('V in', [8, 12]).v('V out', [24, 12]).i('I Q1', 'Q1').i('I Q2', 'Q2');
  });

  def({ slug: 'mosfet-common-source', category: cat, name: 'MOSFET common-source amplifier',
    description: 'RG1/RG2 bias the gate at 2.4 V, just above threshold, so a 50 mV gate signal modulates the drain current and the 4.7 kΩ drain resistor turns it into a larger, inverted output. The gate draws no DC current, so the bias resistors can be large.',
    sim: S(2e-3, 12, 0.01) }, c => {
    c.wire([2, 2], [18, 2]); c.wire([2, 18], [18, 18]);
    vert(c, 'VDD', 'vdc', 2, 2, 18, { v: 12 });
    vert(c, 'V1', 'vsin', 6, 10, 18, { amp: 0.05, freq: 1000 });
    horz(c, 'CIN', 'cap', 10, 6, 12, { c: 1e-6 });
    c.add('RG1', 'res', [[12, 2], [12, 10]], { r: 400000 });
    c.add('RG2', 'res', [[12, 10], [12, 18]], { r: 100000 });
    c.sym('M1', 'nmos', [17, 10], 'r', { vto: 2, kp: 0.02, lambda: 0.01 }, 'enh');
    c.wire([12, 10], [15, 10]);
    vert(c, 'RD', 'res', 18, 2, 8, { r: 4700 });
    c.add('RS', 'res', [[18, 12], [18, 18]], { r: 100 });
    c.wire([18, 8], [24, 8]);
    c.gnd([9, 18]);
    c.label('VOUT', [24, 8]);
    c.v('V in', [6, 10]).v('V drain', [18, 8]).i('I drain', 'RD');
  });

  def({ slug: 'jfet-source-follower', category: cat, name: 'JFET source follower (high-impedance buffer)',
    description: 'The JFET gate draws practically nothing, so a source with 1 MΩ output impedance is buffered without loss. RS self-biases the JFET. The output follows the input with a gain of about 0.8 and a DC shift of about +1.4 V.',
    sim: S(2e-3, 12, 0.01) }, c => {
    c.wire([2, 2], [18, 2]); c.wire([2, 18], [22, 18]);
    vert(c, 'VDD', 'vdc', 2, 2, 18, { v: 12 });
    vert(c, 'V1', 'vsin', 6, 10, 18, { amp: 1, freq: 1000 });
    horz(c, 'RSRC', 'res', 10, 6, 15, { r: 1e6 });
    c.sym('J1', 'njf', [17, 10], 'r', { vto: -2, beta: 1.5e-3, lambda: 0.005 });
    c.wire([18, 8], [18, 2]);
    c.add('RS', 'res', [[18, 12], [18, 18]], { r: 2200 });
    c.wire([18, 12], [22, 12]);
    c.add('RL', 'res', [[22, 12], [22, 18]], { r: 100000 });
    c.gnd([9, 18]);
    c.label('VOUT', [22, 12]);
    c.v('V in', [6, 10]).v('V gate', [15, 10]).v('V out', [22, 12]);
  });

  def({ slug: 'transistor-switch-led', category: cat, name: 'Transistor as a switch (saturated NPN)',
    description: 'A 3.3 V logic signal drives Q1 hard into saturation through RB (I_B ≈ 0.5 mA, ten times more than needed for 20 mA), so V_CE drops to about 0.1 V and the LED gets the full supply. The base never sees more than one V_BE.',
    sim: S(0.5, 12, 2) }, c => {
    c.wire([2, 2], [18, 2]);
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 12 });
    c.add('RC', 'res', [[18, 2], [18, 5]], { r: 470 });
    c.add('D1', 'led', [[18, 5], [18, 8]], { color: 'green' });
    c.sym('Q1', 'npn', [17, 10], 'r', Q2N3904);
    vert(c, 'V1', 'vpulse', 8, 10, 18, { v1: 0, v2: 3.3, width: 0.5, period: 1, rise: 1e-3, fall: 1e-3 });
    horz(c, 'RB', 'res', 10, 8, 15, { r: 5600 });
    c.wire([18, 12], [18, 18]);
    c.wire([2, 18], [18, 18]);
    c.gnd([12, 18]);
    c.v('V in', [8, 10]).v('V CE', [18, 8]).i('I LED', 'D1').i('I base', 'RB');
  });

  def({ slug: 'cascode-amplifier', category: cat, name: 'Cascode amplifier',
    description: 'Q1 (common emitter) drives Q2 (common base, base held at 6 V). Q1’s collector barely moves, so the Miller capacitance of Q1 is not multiplied and the stage keeps its gain to much higher frequencies. Gain ≈ −RC / (RE + r_e) ≈ −10.',
    sim: S(2e-4, 12, 2e-3) }, c => {
    c.wire([2, 2], [18, 2]); c.wire([2, 24], [26, 24]);
    vert(c, 'VCC', 'vdc', 2, 2, 24, { v: 12 });
    c.add('RB1', 'res', [[10, 2], [10, 8]], { r: 22000 });
    c.add('RB2', 'res', [[10, 8], [10, 14]], { r: 18000 });
    c.add('CB', 'cap', [[6, 8], [6, 14]], { c: 10e-6 });
    c.wire([6, 8], [10, 8]);
    c.sym('Q2', 'npn', [17, 8], 'r', Q2N3904);   // c (18,6) b (15,8) e (18,10)
    c.wire([10, 8], [15, 8]);
    vert(c, 'RC', 'res', 18, 2, 6, { r: 4700, }, { len: 3 });
    c.sym('Q1', 'npn', [17, 14], 'r', Q2N3904);  // c (18,12) b (15,14) e (18,16)
    c.wire([18, 10], [18, 12]);
    c.add('RB3', 'res', [[10, 14], [10, 18]], { r: 33000 });
    c.add('RB4', 'res', [[10, 18], [10, 24]], { r: 10000 });
    c.wire([10, 18], [15, 18], [15, 14]);
    c.wire([6, 14], [10, 14]);
    c.add('RE', 'res', [[18, 16], [18, 20]], { r: 470 });
    c.add('RE2', 'res', [[18, 20], [18, 24]], { r: 1000 });
    c.add('CE', 'cap', [[22, 20], [22, 24]], { c: 100e-6 });
    c.wire([18, 20], [22, 20]);
    c.add('V1', 'vsin', [[26, 16], [26, 20]], { amp: 0.1, freq: 10000 });
    c.add('CIN', 'cap', [[26, 14], [26, 16]], { c: 10e-6 });
    c.wire([26, 20], [26, 24]);
    c.wire([26, 14], [26, 12], [24, 12]); c.label('VIN', [24, 12]);
    c.wire([15, 18], [13, 18]); c.label('VIN', [13, 18]);
    c.wire([18, 6], [22, 6]);
    c.gnd([6, 24]);
    c.label('VOUT', [22, 6]);
    c.v('V in', [26, 16]).v('V out', [22, 6]).v('V Q1 collector', [18, 12]);
  });
}
