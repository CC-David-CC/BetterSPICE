import { vert, horz, splitSupply, opampRails } from './_h.mjs';
import { D1N4148, TL072 } from './_models.mjs';

// 3-pin op-amps run on internal ±15 V rails (DEVICES.md); 1.5 V headroom like a TL072.
const OA3 = { gain: 2e5, gbw: 3e6, slew: 1.3e7, rail: 1.5, rout: 50 };
const S = (speed, vr, stop) => ({ dt: Math.min(1e-6, speed / 2000), speed, vRange: vr, simulate: { stop, maxStep: 1e-6 } });

export default function (def) {
  const cat = 'Op-amp circuits';

  def({ slug: 'inverting-amplifier', category: cat, name: 'Inverting amplifier, gain −10',
    description: 'Gain = −RF/RIN = −10: a 0.5 V sine comes out as a 5 V sine, upside down. The inverting input sits at 0 V (virtual ground). Probe it to see.',
    sim: S(2e-3, 6, 5e-3) }, c => {
    vert(c, 'V1', 'vsin', 2, 6, 12, { amp: 0.5, freq: 1000 });
    horz(c, 'RIN', 'res', 6, 2, 12, { r: 1000 });
    c.sym('U1', 'opamp', [17, 7], 'r', OA3, '3pin');
    c.wire([12, 6], [14, 6]);
    c.wire([12, 6], [12, 3]);
    horz(c, 'RF', 'res', 3, 12, 20, { r: 10000 });
    c.wire([20, 3], [20, 7]);
    c.wire([20, 7], [24, 7]);
    vert(c, 'RL', 'res', 24, 7, 12, { r: 10000 });
    c.wire([14, 8], [14, 12]);
    c.wire([2, 12], [24, 12]);
    c.gnd([8, 12]);
    c.label('VOUT', [24, 7]);
    c.v('V in', [2, 6]).v('V out', [24, 7]).v('V in−', [14, 6]);
  });

  def({ slug: 'non-inverting-amplifier', category: cat, name: 'Non-inverting amplifier, gain 11',
    description: 'Gain = 1 + RF/RG = 11. The input drives the high-impedance + input directly, so the source is not loaded. The output is in phase with the input.',
    sim: S(2e-3, 6, 5e-3) }, c => {
    vert(c, 'V1', 'vsin', 2, 6, 16, { amp: 0.4, freq: 1000 });
    c.sym('U1', 'opamp', [17, 7], 'mx', OA3, '3pin'); // in+ (14,6) top, in- (14,8), out (20,7)
    c.wire([2, 6], [14, 6]);
    c.wire([14, 8], [14, 10]);
    horz(c, 'RF', 'res', 10, 14, 20, { r: 10000 });
    c.wire([20, 10], [20, 7]);
    c.wire([20, 7], [24, 7]);
    vert(c, 'RG', 'res', 14, 10, 16, { r: 1000 });
    vert(c, 'RL', 'res', 24, 7, 16, { r: 10000 });
    c.wire([2, 16], [24, 16]);
    c.gnd([8, 16]);
    c.label('VOUT', [24, 7]);
    c.v('V in', [2, 6]).v('V out', [24, 7]);
  });

  def({ slug: 'summing-amplifier', category: cat, name: 'Inverting summing amplifier',
    description: 'Three inputs (a 1 kHz sine, a 200 Hz square and 0.5 V DC) meet at the virtual ground. With all resistors 10 kΩ the output is −(V1 + V2 + V3). Change one input resistor to weight that input.',
    sim: S(5e-3, 4, 0.02) }, c => {
    c.add('V1', 'vsin', [[2, 4], [2, 8]], { amp: 1, freq: 1000 });
    c.add('V2', 'vpulse', [[6, 6], [6, 10]], { v1: 0, v2: 1, width: 2.5e-3, period: 5e-3, rise: 1e-6, fall: 1e-6 });
    c.add('V3', 'vdc', [[10, 8], [10, 12]], { v: 0.5 });
    horz(c, 'R1', 'res', 4, 2, 16, { r: 10000 });
    horz(c, 'R2', 'res', 6, 6, 16, { r: 10000 });
    horz(c, 'R3', 'res', 8, 10, 16, { r: 10000 });
    c.wire([16, 4], [16, 6], [16, 8]);
    c.sym('U1', 'opamp', [21, 7], 'r', OA3, '3pin');
    c.wire([16, 6], [18, 6]);
    c.wire([18, 8], [18, 14]);
    c.wire([16, 4], [16, 2]);
    horz(c, 'RF', 'res', 2, 16, 24, { r: 10000 });
    c.wire([24, 2], [24, 7]);
    c.wire([24, 7], [26, 7]);
    c.wire([2, 8], [2, 14]); c.wire([6, 10], [6, 14]); c.wire([10, 12], [10, 14]);
    c.wire([2, 14], [18, 14]);
    c.gnd([14, 14]);
    c.label('VOUT', [26, 7]);
    c.v('V1', [2, 4]).v('V2', [6, 6]).v('V out', [26, 7]);
  });

  def({ slug: 'integrator', category: cat, name: 'Integrator: square in, triangle out',
    description: 'The capacitor current equals V in / RIN, so the output ramps at −V in/(RIN·C1): a ±1 V, 1 kHz square becomes a 5 V peak-to-peak triangle. RP (1 MΩ) stops the output drifting into the rail from tiny offsets. It limits the gain at low frequency to RP/RIN = 100 (+40 dB, corner 16 Hz). The source is a piecewise-linear square that is 0 V at t = 0, so the operating point is 0 V (a pulse that starts at −1 V would saturate the op-amp through that 100× DC gain), and C1 starts charged to the mid-point of the triangle.',
    sim: { ...S(2e-3, 4, 0.01), ac: { source: 'V1', fStart: 1, fStop: 1e5, ppd: 20 } } }, c => {
    vert(c, 'V1', 'vpwl', 2, 7, 13, { points: [[0, 0], [1e-6, 1], [5e-4, 1], [5.01e-4, -1], [1e-3, -1], [1.001e-3, 1]], r: 1e-6 });
    horz(c, 'RIN', 'res', 7, 2, 12, { r: 10000 });
    c.sym('U1', 'opamp', [17, 8], 'r', OA3, '3pin');
    c.wire([12, 7], [14, 7]);
    c.wire([12, 7], [12, 4], [12, 1]);
    horz(c, 'C1', 'cap', 4, 12, 20, { c: 10e-9, ic: -2.5 });
    horz(c, 'RP', 'res', 1, 12, 20, { r: 1e6 });
    c.wire([20, 1], [20, 4], [20, 8]);
    c.wire([20, 8], [24, 8]);
    c.wire([14, 9], [14, 13]);
    c.wire([2, 13], [14, 13]);
    c.gnd([8, 13]);
    c.label('VOUT', [24, 8]);
    c.v('V in', [2, 7]).v('V out', [24, 8]);
  });

  def({ slug: 'differentiator', category: cat, name: 'Differentiator: triangle in, square out',
    description: 'The output is −RF·C1·dV/dt: a ±1 V, 1 kHz triangle (slope ±4 V/ms) gives a ±4 V square. RS limits the high-frequency gain so the circuit does not ring on fast edges.',
    sim: S(2e-3, 5, 0.01) }, c => {
    vert(c, 'V1', 'vpulse', 2, 6, 12, { v1: -1, v2: 1, rise: 5e-4, fall: 5e-4, width: 0, period: 1e-3 });
    horz(c, 'RS', 'res', 6, 2, 8, { r: 1000 });
    horz(c, 'C1', 'cap', 6, 8, 14, { c: 100e-9 });
    c.sym('U1', 'opamp', [19, 7], 'r', OA3, '3pin');
    c.wire([14, 6], [16, 6]);
    c.wire([14, 6], [14, 3]);
    horz(c, 'RF', 'res', 3, 14, 22, { r: 10000 });
    c.wire([22, 3], [22, 7]);
    c.wire([22, 7], [26, 7]);
    c.wire([16, 8], [16, 12]);
    c.wire([2, 12], [16, 12]);
    c.gnd([9, 12]);
    c.label('VOUT', [26, 7]);
    c.v('V in', [2, 6]).v('V out', [26, 7]);
  });

  def({ slug: 'difference-amplifier', category: cat, name: 'Difference amplifier rejects common-mode hum',
    description: 'VA carries a 50 mV, 1 kHz signal on top of 2 V of 50 Hz hum. VB carries the hum only. With R3/R1 = R4/R2 = 10 the output is 10 × (VA − VB): the 1 kHz signal at 0.5 V, the hum cancelled.',
    sim: S(1e-2, 3, 0.1) }, c => {
    c.add('VD', 'vsin', [[2, 4], [2, 8]], { amp: 0.05, freq: 1000 });
    c.add('VCM', 'vsin', [[2, 8], [2, 12]], { amp: 2, freq: 50 });
    c.wire([2, 12], [2, 14]);
    c.wire([2, 4], [4, 4]); c.label('VA', [4, 4]);
    c.wire([2, 8], [4, 8]); c.label('VB', [4, 8]);
    c.sym('U1', 'opamp', [21, 9], 'r', OA3, '3pin'); // in- (18,8), in+ (18,10), out (24,9)
    horz(c, 'R1', 'res', 8, 8, 14, { r: 10000 });
    c.label('VB', [8, 8]);
    c.wire([14, 8], [18, 8]);
    c.wire([16, 8], [16, 5]);
    horz(c, 'R3', 'res', 5, 16, 24, { r: 100000 });
    c.wire([24, 5], [24, 9]);
    c.wire([24, 9], [26, 9]);
    horz(c, 'R2', 'res', 10, 8, 14, { r: 10000 });
    c.label('VA', [8, 10]);
    c.wire([14, 10], [18, 10]);
    c.add('R4', 'res', [[16, 10], [16, 14]], { r: 100000 });
    c.wire([2, 14], [16, 14]);
    c.gnd([9, 14]);
    c.label('VOUT', [26, 9]);
    c.v('V A', [2, 4]).v('V B', [2, 8]).v('V out', [26, 9]);
  });

  def({ slug: 'instrumentation-amplifier', category: cat, name: 'Three-op-amp instrumentation amplifier, gain 21',
    description: 'U1 and U2 amplify only the difference (gain 1 + 2·R5/RG = 21) and pass the 1 V common-mode hum at unity. U3 then subtracts it. A 50 mV differential signal comes out at about 1.05 V with the hum removed.',
    sim: S(1e-2, 2, 0.1) }, c => {
    c.add('VD', 'vsin', [[2, 6], [2, 10]], { amp: 0.05, freq: 1000 });
    c.add('VCM', 'vsin', [[2, 10], [2, 14]], { amp: 1, freq: 50 });
    c.wire([2, 14], [2, 16]);
    c.gnd([2, 16]);
    c.wire([2, 6], [4, 6]); c.label('VA', [4, 6]);
    c.wire([2, 10], [4, 10]); c.label('VB', [4, 10]);
    c.sym('U1', 'opamp', [13, 4], 'mx', OA3, '3pin'); // in+ (10,3), in- (10,5), out (16,4)
    c.sym('U2', 'opamp', [13, 14], 'r', OA3, '3pin'); // in- (10,13), in+ (10,15), out (16,14)
    c.wire([10, 3], [8, 3]); c.label('VA', [8, 3]);
    c.wire([10, 15], [8, 15]); c.label('VB', [8, 15]);
    c.add('R5', 'res', [[16, 4], [16, 7]], { r: 10000 });
    c.add('RG', 'res', [[16, 7], [16, 11]], { r: 1000 });
    c.add('R6', 'res', [[16, 11], [16, 14]], { r: 10000 });
    c.wire([16, 7], [9, 7], [9, 5], [10, 5]);
    c.wire([16, 11], [9, 11], [9, 13], [10, 13]);
    c.sym('U3', 'opamp', [29, 9], 'r', OA3, '3pin'); // in- (26,8), in+ (26,10), out (32,9)
    c.wire([16, 4], [18, 4]);
    horz(c, 'R1', 'res', 4, 18, 24, { r: 10000 });
    c.wire([24, 4], [24, 8], [26, 8]);
    c.wire([24, 4], [24, 2]);
    horz(c, 'R3', 'res', 2, 24, 32, { r: 10000 });
    c.wire([32, 2], [32, 9]);
    c.wire([32, 9], [34, 9]);
    c.wire([16, 14], [18, 14]);
    horz(c, 'R2', 'res', 14, 18, 24, { r: 10000 });
    c.wire([24, 14], [24, 10], [26, 10]);
    c.add('R4', 'res', [[24, 14], [24, 18]], { r: 10000 });
    c.gnd([24, 18]);
    c.label('VOUT', [34, 9]);
    c.v('V A', [2, 6]).v('V U1 out', [16, 4]).v('V out', [34, 9]);
  });

  def({ slug: 'schmitt-trigger', category: cat, name: 'Inverting Schmitt trigger',
    description: 'RF and R2 feed half the output back to the + input, so the switching thresholds are ±6.65 V (half of the ±13.3 V output swing). The noisy sine crosses zero many times, but the output flips only once per half-cycle: hysteresis ignores the 5 kHz noise.',
    sim: S(1e-2, 15, 0.05) }, c => {
    c.add('V1', 'vsin', [[2, 6], [2, 10]], { amp: 10, freq: 100 });
    c.add('V2', 'vsin', [[2, 10], [2, 14]], { amp: 1.5, freq: 5000 });
    c.wire([2, 14], [2, 16]);
    horz(c, 'RS', 'res', 6, 2, 12, { r: 1000 });
    c.sym('U1', 'opamp', [17, 7], 'r', OA3, '3pin');
    c.wire([12, 6], [14, 6]);
    c.wire([14, 8], [14, 10]);
    horz(c, 'RF', 'res', 10, 14, 20, { r: 10000 });
    c.wire([20, 10], [20, 7]);
    c.wire([20, 7], [24, 7]);
    vert(c, 'R2', 'res', 14, 10, 16, { r: 10000 });
    c.wire([2, 16], [14, 16]);
    c.gnd([8, 16]);
    c.label('VOUT', [24, 7]);
    c.v('V in', [2, 6]).v('V out', [24, 7]).v('V threshold', [14, 10]);
  });

  def({ slug: 'precision-rectifier', category: cat, name: 'Precision half-wave rectifier',
    description: 'The diodes sit inside the feedback loop, so the 0.6 V diode drop is divided by the loop gain: even a 200 mV input is rectified cleanly. VOUT = −V in for negative half-cycles and 0 for positive ones.',
    sim: S(2e-3, 3, 0.01) }, c => {
    vert(c, 'V1', 'vsin', 2, 8, 14, { amp: 2, freq: 1000 });
    horz(c, 'R1', 'res', 8, 2, 12, { r: 10000 });
    c.sym('U1', 'opamp', [17, 9], 'r', OA3, '3pin'); // in- (14,8), in+ (14,10), out (20,9)
    c.wire([12, 8], [14, 8]);
    c.wire([12, 8], [12, 5], [12, 2]);
    horz(c, 'D1', 'diode', 5, 12, 20, D1N4148, { variant: 'signal' });
    c.wire([20, 5], [20, 9]);
    horz(c, 'D2', 'diode', 9, 20, 28, D1N4148, { variant: 'signal' });
    horz(c, 'RF', 'res', 2, 12, 28, { r: 10000 });
    c.wire([28, 2], [28, 9], [32, 9]);
    vert(c, 'RL', 'res', 32, 9, 14, { r: 10000 });
    c.wire([14, 10], [14, 14]);
    c.wire([2, 14], [32, 14]);
    c.gnd([8, 14]);
    c.label('VOUT', [32, 9]);
    c.v('V in', [2, 8]).v('V out', [32, 9]).v('V op-amp out', [20, 9]);
  });

  def({ slug: 'opamp-with-real-supplies', category: cat, name: 'Non-inverting amp with ±12 V supplies and clipping',
    description: 'The same gain-of-11 amplifier on a TL072 with real ±12 V supplies (1.5 V headroom). Raise V1 above about 0.9 V peak and the output clips at about ±9.8 V (9.79 V simulated). The supply current is drawn from VP and VN.',
    sim: S(2e-3, 13, 5e-3) }, c => {
    vert(c, 'V1', 'vsin', 2, 8, 16, { amp: 1.2, freq: 1000 });
    c.sym('U1', 'opamp', [17, 7], 'r', TL072, '5pin'); // in- (14,6) top, in+ (14,8), out (20,7), v+ (17,5) top
    c.wire([2, 8], [14, 8]);
    c.wire([14, 6], [14, 2]);
    horz(c, 'RF', 'res', 2, 14, 22, { r: 10000 });
    c.wire([22, 2], [22, 7]);
    c.wire([20, 7], [22, 7], [26, 7]);
    c.add('RG', 'res', [[12, 2], [8, 2]], { r: 1000 });
    c.wire([14, 2], [12, 2]);
    vert(c, 'RL', 'res', 26, 7, 16, { r: 2000 });
    opampRails(c, 'U1');
    c.wire([2, 16], [26, 16]);
    c.gnd([8, 16]);
    splitSupply(c, 32, 6, 12);
    c.gnd([8, 2]);
    c.label('VOUT', [26, 7]);
    c.v('V in', [2, 8]).v('V out', [26, 7]).i('I VP', 'VP');
  });
}
