import { vert, horz } from './_h.mjs';
import { D1N4007, Q2N3904, zener, OPA } from './_models.mjs';

export default function (def) {
  const cat = 'Linear regulators';

  def({ slug: 'zener-bjt-pass', category: cat, name: 'Zener reference with BJT pass transistor',
    description: 'DZ holds Q1’s base at 5.6 V; the emitter follows one V_BE lower, so the 100 mA load sees about 5 V while the input ripples between 11 and 13 V. The zener carries 7 to 10 mA (680 Ω feeds about 9 mA; the base takes only 0.6 mA of it); only the 100 mA load current bypasses it.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 13, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 2, 14, { amp: 1, freq: 100, offset: 12 });
    c.wire([2, 2], [14, 2]);
    c.add('R1', 'res', [[8, 2], [8, 6]], { r: 680 });
    c.add('DZ', 'diode', [[8, 10], [8, 6]], zener(5.6, 8), 'zener');
    c.wire([8, 10], [8, 14]);
    c.sym('Q1', 'npn', [13, 6], 'r', { ...Q2N3904, bf: 150 }); // c (14,4), b (11,6), e (14,8)
    c.wire([8, 6], [11, 6]);
    c.wire([14, 4], [14, 2]);
    c.wire([14, 8], [22, 8]);
    vert(c, 'C1', 'cap', 18, 8, 14, { c: 10e-6 });
    vert(c, 'RL', 'res', 22, 8, 14, { r: 50 });
    c.wire([2, 14], [22, 14]);
    c.gnd([12, 14]);
    c.label('VOUT', [22, 8]);
    c.v('V in', [2, 2]).v('V base', [8, 6]).v('V out', [22, 8]).i('I zener', 'DZ');
  });

  def({ slug: 'opamp-series-regulator', category: cat, name: 'Op-amp series regulator (LM317 principle)',
    description: 'U1 compares the divided output (FB) with the 1.25 V reference and drives Q1 until they match: VOUT = 1.25 V × (1 + R1/R2) = 5 V. The ripple on V in barely reaches the output because the loop gain fights it.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 13, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 2, 16, { amp: 1, freq: 100, offset: 12 });
    c.wire([2, 2], [18, 2]);
    c.sym('U1', 'opamp', [11, 7], 'r', OPA, '5pin'); // in- (8,6), in+ (8,8), out (14,7), v+ (11,5), v- (11,9)
    c.wire([11, 5], [11, 2]);
    c.wire([11, 9], [11, 16]);
    c.wire([8, 6], [6, 6]); c.label('FB', [6, 6]);
    c.add('VR', 'vref', [[6, 8], [6, 12]], { v: 1.25, rout: 0.1 });
    c.wire([6, 8], [8, 8]);
    c.wire([6, 12], [6, 16]);
    c.sym('Q1', 'npn', [17, 6], 'r', { ...Q2N3904, bf: 150 }); // c (18,4), b (15,6), e (18,8)
    c.wire([14, 7], [14, 6], [15, 6]);
    c.wire([18, 4], [18, 2]);
    c.wire([18, 8], [32, 8]);
    c.add('R1', 'res', [[24, 8], [24, 12]], { r: 3000 });
    c.add('R2', 'res', [[24, 12], [24, 16]], { r: 1000 });
    c.label('FB', [24, 12]);
    vert(c, 'C1', 'cap', 28, 8, 16, { c: 10e-6 });
    vert(c, 'RL', 'res', 32, 8, 16, { r: 50 });
    c.wire([2, 16], [32, 16]);
    c.gnd([16, 16]);
    c.label('VOUT', [32, 8]);
    c.v('V in', [2, 2]).v('V out', [32, 8]).v('V FB', [24, 12]);
  });

  def({ slug: 'ldo-ripple-and-dropout', category: cat, name: 'LDO block: ripple rejection and dropout',
    description: 'An AP2112-style 3.3 V LDO (V_DO 250 mV, PSRR 65 dB) is fed 4.5 V ± 1 V. While V in stays above 3.55 V the output is flat; on the dips it drops out and follows V in − 0.25 V. Raise the offset of V1 to 5 V and the dips disappear.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 6, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 2, 12, { amp: 1, freq: 100, offset: 4.5 });
    c.wire([2, 2], [10, 2]);
    vert(c, 'CI', 'cap', 7, 2, 12, { c: 1e-6 });
    c.sym('U1', 'reg', [14, 2], 'r', { kind: 'ldo', vset: 3.3, vdo: 0.25, iq: 55e-6, ilim: 0.75, psrr_db: 65, rout: 0.05 });
    c.wire([18, 2], [26, 2]);
    vert(c, 'CO', 'cap', 22, 2, 12, { c: 1e-6 });
    vert(c, 'RL', 'res', 26, 2, 12, { r: 33 });
    c.wire([14, 5], [14, 12]);
    c.wire([2, 12], [26, 12]);
    c.gnd([10, 12]);
    c.label('VOUT', [26, 2]);
    c.v('V in', [2, 2]).v('V out', [26, 2]).i('I load', 'RL');
  });

  def({ slug: 'bridge-7805', category: cat, name: 'Bridge rectifier into a 7805',
    description: 'A 12 V AC source, bridge and 1000 µF reservoir feed a 7805-style regulator (a real one needs 2 V of dropout; the model\'s is proportional to the current, 0.13 V at 0.1 A). The reservoir (inside the bridge drawing, grounded at its foot) ripples by about 0.9 V at 100 Hz (I / (2 f C) with about 90 mA), the 5 V output stays flat as long as the valleys stay above the output plus the dropout (7 V for a real part; here they are at 14.3 V).',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 18, simulate: { stop: 0.2, maxStep: 2e-5 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 6, 10, { amp: 17, freq: 50 }, { lead: false });
    c.add('D1', 'diode', [[8, 8], [8, 2]], D1N4007, 'rectifier');
    c.add('D3', 'diode', [[8, 14], [8, 8]], D1N4007, 'rectifier');
    c.add('D2', 'diode', [[20, 8], [20, 2]], D1N4007, 'rectifier');
    c.add('D4', 'diode', [[20, 14], [20, 8]], D1N4007, 'rectifier');
    c.wire([2, 6], [4, 6], [4, 8], [8, 8]);
    c.wire([2, 10], [2, 16], [22, 16], [22, 8], [20, 8]);
    c.wire([8, 2], [24, 2]);
    c.wire([8, 14], [20, 14]);
    vert(c, 'C1', 'cap', 14, 2, 14, { c: 1000e-6 });
    c.gnd([14, 14]);
    c.sym('U1', 'reg', [28, 2], 'r', { kind: 'ldo', vset: 5, vdo: 2, iq: 5e-3, ilim: 1.5, psrr_db: 70, rout: 0.03 });
    c.wire([32, 2], [40, 2]);
    vert(c, 'C2', 'cap', 36, 2, 10, { c: 10e-6 });
    vert(c, 'RL', 'res', 40, 2, 10, { r: 50 });
    c.wire([28, 5], [28, 10], [40, 10]);
    c.gnd([32, 10]);
    c.label('VRAW', [24, 2]).label('VOUT', [40, 2]);
    c.v('V raw', [24, 2]).v('V out', [40, 2]).i('I C1', 'C1');
  });

  def({ slug: 'tl431-shunt', category: cat, name: 'TL431 adjustable shunt regulator',
    description: 'The TL431 sinks whatever current keeps its REF pin at 2.495 V; with R2 = R3 the cathode sits at 2 × 2.495 ≈ 5 V. R1 drops the rest of the 12 V input. Change R2 to set other voltages: V = 2.495 V × (1 + R2/R3).',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 13, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 2, 14, { amp: 1, freq: 100, offset: 12 });
    c.wire([2, 2], [4, 2]);
    horz(c, 'R1', 'res', 2, 4, 12, { r: 330 });
    c.wire([12, 2], [28, 2]);
    c.add('U1', 'vref', [[16, 4], [16, 8], [18, 6]], { v: 2.495, rout: 0.2 }, 'shunt');
    c.wire([16, 2], [16, 4]);
    c.wire([16, 8], [16, 14]);
    c.add('R2', 'res', [[20, 2], [20, 6]], { r: 10000 });
    c.add('R3', 'res', [[20, 6], [20, 10]], { r: 10000 });
    c.wire([18, 6], [20, 6]);
    c.wire([20, 10], [20, 14]);
    vert(c, 'C1', 'cap', 24, 2, 14, { c: 1e-6 });
    vert(c, 'RL', 'res', 28, 2, 14, { r: 1000 });
    c.wire([2, 14], [28, 14]);
    c.gnd([9, 14]);
    c.label('VOUT', [28, 2]);
    c.v('V in', [2, 2]).v('V out', [28, 2]).i('I shunt', 'U1');
  });
}
