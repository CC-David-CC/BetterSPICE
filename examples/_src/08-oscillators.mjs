import { vert, horz, splitSupply, opampRails } from './_h.mjs';
import { D1N4148, TL072 } from './_models.mjs';

const OA3 = { gain: 2e5, gbw: 3e6, slew: 1.3e7, rail: 1.5, rout: 50 };

export default function (def) {
  const cat = 'Oscillators';

  def({ slug: 'wien-bridge', category: cat, name: 'Wien-bridge oscillator with diode amplitude control',
    description: 'The R1-C1 / R2-C2 network has zero phase shift at f = 1/(2πRC) ≈ 1 kHz with a loss of 3. The amplifier gain starts at 3.5 so oscillation builds up from C1’s small initial charge; D1 and D2 then shunt RF2 and settle the gain at 3, giving a clean sine of about 2 V.',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 4, simulate: { stop: 0.05, maxStep: 1e-6 } } }, c => {
    c.wire([8, 2], [14, 2]);
    horz(c, 'C1', 'cap', 2, 14, 20, { c: 16e-9, ic: 0.5 });
    horz(c, 'R1', 'res', 2, 20, 28, { r: 10000 });
    c.wire([28, 2], [28, 9]);
    vert(c, 'R2', 'res', 8, 2, 18, { r: 10000 });
    c.add('C2', 'cap', [[11, 2], [11, 6]], { c: 16e-9 });
    c.wire([11, 6], [11, 18]);
    c.sym('U1', 'opamp', [20, 9], 'mx', TL072, '5pin'); // in+ (20,8), in- (20,10), out (24,9)
    c.wire([14, 2], [14, 8], [20, 8]);
    c.wire([24, 9], [28, 9], [32, 9], [34, 9]);
    c.wire([20, 10], [20, 13], [18, 13]);
    vert(c, 'RG', 'res', 18, 13, 18, { r: 10000 });
    horz(c, 'RF1', 'res', 13, 20, 26, { r: 15000 });
    horz(c, 'RF2', 'res', 13, 26, 32, { r: 10000 });
    c.wire([26, 13], [26, 11]); c.wire([32, 13], [32, 11]);
    horz(c, 'D1', 'diode', 11, 26, 32, D1N4148, { variant: 'signal' });
    c.wire([26, 13], [26, 15]); c.wire([32, 13], [32, 15]);
    horz(c, 'D2', 'diode', 15, 26, 32, D1N4148, { variant: 'signal', flip: true });
    c.wire([32, 11], [32, 9]);
    opampRails(c, 'U1');
    c.wire([8, 18], [18, 18]);
    c.gnd([14, 18]);
    splitSupply(c, 38, 6, 12);
    c.label('VOUT', [34, 9]);
    c.v('V out', [34, 9]).v('V in+', [20, 8]);
  });

  def({ slug: 'rc-phase-shift', category: cat, name: 'RC phase-shift oscillator',
    description: 'Three RC high-pass sections shift the phase by 180° at f = 1/(2πRC√6) ≈ 650 Hz and attenuate by 29; the inverting amplifier (gain −33) adds the other 180° and makes up the loss. The output grows until the op-amp limits it.',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 15, simulate: { stop: 0.05, maxStep: 1e-6 } } }, c => {
    c.wire([6, 5], [6, 0], [30, 0], [30, 6]);
    horz(c, 'C1', 'cap', 5, 6, 10, { c: 10e-9, ic: 0.1 });
    horz(c, 'C2', 'cap', 5, 10, 14, { c: 10e-9 });
    horz(c, 'C3', 'cap', 5, 14, 18, { c: 10e-9 });
    horz(c, 'R3', 'res', 5, 18, 22, { r: 10000 });
    vert(c, 'R1', 'res', 10, 5, 12, { r: 10000 });
    vert(c, 'R2', 'res', 14, 5, 12, { r: 10000 });
    c.sym('U1', 'opamp', [24, 6], 'r', OA3, '3pin'); // in- (24,5), in+ (24,7), out (28,6)
    c.wire([22, 5], [24, 5]);
    c.wire([23, 5], [23, 2]);
    horz(c, 'RF', 'res', 2, 23, 29, { r: 330000 });
    c.wire([29, 2], [29, 6]);
    c.wire([28, 6], [29, 6], [30, 6], [33, 6]);
    c.wire([24, 7], [24, 12]);
    c.wire([10, 12], [24, 12]);
    c.gnd([18, 12]);
    c.label('VOUT', [33, 6]);
    c.v('V out', [33, 6]).v('V after 1st RC', [10, 5]).v('V after 2nd RC', [14, 5]);
  });

  def({ slug: 'opamp-relaxation', category: cat, name: 'Op-amp relaxation oscillator (square and triangle)',
    description: 'A Schmitt trigger (R1, R2 set thresholds at ±half the output) charges C1 through R back and forth between the thresholds: f = 1/(2·R·C1·ln 3) ≈ 455 Hz. The capacitor voltage is an exponential triangle, the output a square wave.',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 15, simulate: { stop: 0.02, maxStep: 1e-6 } } }, c => {
    c.sym('U1', 'opamp', [14, 6], 'r', OA3, '3pin'); // in- (14,5), in+ (14,7), out (18,6)
    c.wire([14, 5], [12, 5], [12, 2]);
    horz(c, 'R', 'res', 2, 12, 20, { r: 10000 });
    c.wire([20, 2], [20, 6]);
    c.wire([18, 6], [20, 6], [24, 6]);
    c.wire([12, 5], [10, 5]);
    vert(c, 'C1', 'cap', 10, 5, 16, { c: 100e-9 });
    c.wire([14, 7], [14, 10]);
    horz(c, 'R1', 'res', 10, 14, 20, { r: 10000 });
    c.wire([20, 10], [20, 6]);
    vert(c, 'R2', 'res', 14, 10, 16, { r: 10000 });
    c.wire([10, 16], [14, 16]);
    c.gnd([12, 16]);
    c.label('VOUT', [24, 6]);
    c.v('V out', [24, 6]).v('V C1', [10, 5]).v('V threshold', [14, 10]);
  });

  def({ slug: '555-astable', category: cat, name: '555 astable, 690 Hz LED blinker',
    description: 'C1 charges through RA + RB to 2/3 V_CC and discharges through RB into DIS down to 1/3 V_CC: f = 1.44/((RA + 2·RB)·C1) ≈ 690 Hz, duty ≈ 52 %. Watch the capacitor sawtooth between 3 V and 6 V and the output square.',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 9, simulate: { stop: 0.02, maxStep: 1e-6 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 16, { v: 9 });
    c.wire([2, 2], [18, 2]);
    c.sym('U1', 'timer555', [12, 4], 'r', {}); // gnd (16,12) trig (12,10) out (20,8) reset (18,4) ctrl (18,12) thr (12,8) dis (12,6) vcc (14,4)
    c.wire([14, 4], [14, 2]);
    c.wire([18, 4], [18, 2]);
    c.add('RA', 'res', [[8, 2], [8, 6]], { r: 1000 });
    c.wire([8, 6], [12, 6]);
    c.add('RB', 'res', [[8, 6], [8, 10]], { r: 10000 });
    c.wire([8, 10], [12, 10]);
    c.wire([12, 8], [10, 8], [10, 10]);
    vert(c, 'C1', 'cap', 8, 10, 16, { c: 100e-9 });
    c.wire([16, 12], [16, 16]);
    c.add('C2', 'cap', [[18, 12], [18, 16]], { c: 10e-9 });
    c.wire([20, 8], [22, 8]);
    horz(c, 'R1', 'res', 8, 22, 28, { r: 470 });
    vert(c, 'D1', 'led', 28, 8, 16, { color: 'red' });
    c.wire([2, 16], [28, 16]);
    c.gnd([5, 16]);
    c.label('OUT', [22, 8]);
    c.v('V C1', [8, 10]).v('V out', [22, 8]).i('I LED', 'D1');
  });

  def({ slug: '555-monostable', category: cat, name: '555 monostable, 110 ms pulse',
    description: 'A short low pulse on TRIG sets the output high and releases DIS; C1 charges through R1 until THR reaches 2/3 V_CC after t = 1.1·R1·C1 ≈ 110 ms, then the output returns low and C1 is dumped. Triggers arrive every 300 ms.',
    sim: { dt: 1e-5, speed: 0.2, vRange: 9, simulate: { stop: 1, maxStep: 1e-4 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 18, { v: 9 });
    c.wire([2, 2], [18, 2]);
    c.sym('U1', 'timer555', [12, 4], 'r', {});
    c.wire([14, 4], [14, 2]);
    c.wire([18, 4], [18, 2]);
    c.add('R1', 'res', [[8, 2], [8, 6]], { r: 10000 });
    c.wire([8, 6], [12, 6]);
    c.wire([12, 8], [10, 8], [10, 6]);
    vert(c, 'C1', 'cap', 8, 6, 18, { c: 10e-6 });
    c.wire([12, 10], [6, 10]);
    c.add('R2', 'res', [[6, 2], [6, 6]], { r: 10000 });
    c.wire([6, 6], [6, 10]);
    c.add('V2', 'vpulse', [[4, 10], [4, 14]], { v1: 9, v2: 0, delay: 0.01, width: 1e-3, period: 0.3, rise: 1e-5, fall: 1e-5 });
    c.wire([4, 10], [6, 10]);
    c.wire([4, 14], [4, 18]);
    c.wire([16, 12], [16, 18]);
    c.add('C2', 'cap', [[18, 12], [18, 16]], { c: 10e-9 });
    c.wire([18, 16], [18, 18]);
    c.wire([20, 8], [22, 8]);
    horz(c, 'R3', 'res', 8, 22, 28, { r: 470 });
    vert(c, 'D1', 'led', 28, 8, 18, { color: 'green' });
    c.wire([2, 18], [28, 18]);
    c.gnd([12, 18]);
    c.label('TRIG', [6, 10]).label('OUT', [22, 8]);
    c.v('V trig', [6, 10]).v('V C1', [8, 6]).v('V out', [22, 8]);
  });

  def({ slug: 'ring-oscillator', category: cat, name: 'Ring oscillator, three inverters',
    description: 'An odd number of inverters in a loop has no stable state. Each RC stage (10 kΩ, 1 nF) slows the edge so the ring runs at about 25 kHz instead of the gate-delay limit; watch the three phases chase each other.',
    sim: { dt: 1e-8, speed: 1e-4, vRange: 5, simulate: { stop: 5e-4, maxStep: 2e-8 } } }, c => {
    c.wire([2, 4], [4, 4]);
    c.sym('N1', 'not', [4, 4], 'r', { vdd: 5, tpd: 1e-8 });
    horz(c, 'R1', 'res', 4, 8, 14, { r: 10000 });
    vert(c, 'C1', 'cap', 14, 4, 10, { c: 1e-9, ic: 0 });
    c.wire([14, 4], [16, 4]);
    c.sym('N2', 'not', [16, 4], 'r', { vdd: 5, tpd: 1e-8 });
    horz(c, 'R2', 'res', 4, 20, 26, { r: 10000 });
    vert(c, 'C2', 'cap', 26, 4, 10, { c: 1e-9, ic: 5 });
    c.wire([26, 4], [28, 4]);
    c.sym('N3', 'not', [28, 4], 'r', { vdd: 5, tpd: 1e-8 });
    horz(c, 'R3', 'res', 4, 32, 38, { r: 10000 });
    vert(c, 'C3', 'cap', 38, 4, 10, { c: 1e-9, ic: 0 });
    c.wire([38, 4], [38, 0], [2, 0], [2, 4]);
    c.wire([14, 10], [38, 10]);
    c.gnd([26, 10]);
    c.label('A', [14, 4]).label('B', [26, 4]).label('C', [38, 4]);
    c.v('A', [14, 4]).v('B', [26, 4]).v('C', [38, 4]);
  });

  def({ slug: 'cmos-inverter-rc-oscillator', category: cat, name: 'Two-inverter RC oscillator',
    description: 'The classic CMOS-gate oscillator: N1 and N2 form a loop that C1 keeps flipping through R1, f ≈ 1/(2.2·R1·C1) ≈ 4.5 kHz. R2 protects N1’s input from the over-swing at node X.',
    sim: { dt: 2e-8, speed: 5e-4, vRange: 5, simulate: { stop: 2e-3, maxStep: 5e-8 } } }, c => {
    c.sym('N1', 'not', [8, 6], 'r', { vdd: 5, tpd: 2e-8 });
    c.sym('N2', 'not', [16, 6], 'r', { vdd: 5, tpd: 2e-8 });
    c.wire([12, 6], [16, 6]);
    c.add('R2', 'res', [[4, 6], [8, 6]], { r: 100000 });
    c.wire([14, 6], [14, 10]);
    horz(c, 'R1', 'res', 10, 4, 14, { r: 100000 });
    c.wire([4, 10], [4, 6], [4, 2]);
    c.wire([20, 6], [22, 6], [22, 2]);
    horz(c, 'C1', 'cap', 2, 4, 22, { c: 1e-9, ic: 0 });
    c.label('X', [4, 2]);
    c.wire([22, 6], [26, 6]);
    vert(c, 'RL', 'res', 26, 6, 14, { r: 100000 });
    c.gnd([26, 14]);
    c.label('OUT', [26, 6]);
    c.v('V X', [4, 2]).v('V out', [26, 6]).v('V N1 out', [14, 6]);
  });
}
