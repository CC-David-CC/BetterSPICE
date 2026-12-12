import { vert, horz, splitSupply, opampRails } from './_h.mjs';
import { D1N4148, TL072 } from './_models.mjs';

const OA3 = { gain: 2e5, gbw: 3e6, slew: 1.3e7, rail: 1.5, rout: 50 };

export default function (def) {
  const cat = 'Oscillators';

  def({ slug: 'wien-bridge', category: cat, name: 'Wien-bridge oscillator with diode amplitude control',
    description: 'The R1-C1 / R2-C2 network has zero phase shift at f = 1/(2πRC) ≈ 1 kHz with a loss of 3. The amplifier gain starts at 3.5 so oscillation builds up from C1’s small initial charge. D1 and D2 then shunt RF2 and settle the gain at 3. The output is a clean sine of about 3.2 V peak (2.4 V peak at the + input).',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 4, simulate: { stop: 0.05, maxStep: 1e-6 } } }, c => {
    // the Wien network below the op-amp into the + input, the gain network above it on the - input
    c.wire([8, 14], [14, 14]);
    horz(c, 'C1', 'cap', 14, 14, 20, { c: 16e-9, ic: 0.5 });
    horz(c, 'R1', 'res', 14, 20, 28, { r: 10000 });
    c.wire([28, 14], [28, 9]);
    vert(c, 'R2', 'res', 8, 14, 18, { r: 10000 });
    c.add('C2', 'cap', [[11, 14], [11, 18]], { c: 16e-9 });
    c.sym('U1', 'opamp', [23, 9], 'r', TL072, '5pin'); // in- (20,8) top, in+ (20,10), out (26,9), v+ (23,7) top
    c.wire([14, 14], [14, 10], [20, 10]);
    c.wire([26, 9], [28, 9], [32, 9], [34, 9]);
    c.wire([20, 8], [20, 4], [18, 4]);
    c.add('RG', 'res', [[18, 4], [14, 4]], { r: 10000 });
    horz(c, 'RF1', 'res', 4, 20, 26, { r: 15000 });
    horz(c, 'RF2', 'res', 4, 26, 32, { r: 10000 });
    c.wire([26, 4], [26, 6]); c.wire([32, 4], [32, 6]);
    horz(c, 'D1', 'diode', 6, 26, 32, D1N4148, { variant: 'signal' });
    c.wire([26, 4], [26, 2]); c.wire([32, 4], [32, 2]);
    horz(c, 'D2', 'diode', 2, 26, 32, D1N4148, { variant: 'signal', flip: true });
    c.wire([32, 6], [32, 9]);
    opampRails(c, 'U1');
    c.wire([8, 18], [14, 18]);
    c.gnd([14, 18]);
    splitSupply(c, 38, 6, 12);
    c.gnd([14, 4]);
    c.label('VOUT', [34, 9]);
    c.v('V out', [34, 9]).v('V in+', [20, 10]);
  });

  def({ slug: 'rc-phase-shift', category: cat, name: 'RC phase-shift oscillator',
    description: 'Three RC high-pass sections shift the phase by 180° at f = 1/(2πRC√6) ≈ 650 Hz (the simulated op-amp, with its own phase lag and clipped output, oscillates at about 617 Hz) and attenuate by 29. The inverting amplifier (gain −33) adds the other 180° and makes up the loss. The output grows until the op-amp limits it.',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 15, simulate: { stop: 0.05, maxStep: 1e-6 } } }, c => {
    c.wire([6, 5], [6, 0], [32, 0], [32, 6]);
    horz(c, 'C1', 'cap', 5, 6, 10, { c: 10e-9, ic: 0.1 });
    horz(c, 'C2', 'cap', 5, 10, 14, { c: 10e-9 });
    horz(c, 'C3', 'cap', 5, 14, 18, { c: 10e-9 });
    horz(c, 'R3', 'res', 5, 18, 22, { r: 10000 });
    vert(c, 'R1', 'res', 10, 5, 12, { r: 10000 });
    vert(c, 'R2', 'res', 14, 5, 12, { r: 10000 });
    c.sym('U1', 'opamp', [27, 6], 'r', OA3, '3pin'); // in- (24,5), in+ (24,7), out (30,6)
    c.wire([22, 5], [24, 5]);
    c.wire([23, 5], [23, 2]);
    horz(c, 'RF', 'res', 2, 23, 31, { r: 330000 });
    c.wire([31, 2], [31, 6]);
    c.wire([30, 6], [31, 6], [32, 6], [34, 6]);
    c.wire([24, 7], [24, 12]);
    c.wire([10, 12], [24, 12]);
    c.gnd([18, 12]);
    c.label('VOUT', [34, 6]);
    c.v('V out', [34, 6]).v('V after 1st RC', [10, 5]).v('V after 2nd RC', [14, 5]);
  });

  def({ slug: 'opamp-relaxation', category: cat, name: 'Op-amp relaxation oscillator (square and triangle)',
    description: 'A Schmitt trigger (R1, R2 set thresholds at ±half the output) charges C1 through R back and forth between the thresholds: f = 1/(2·R·C1·ln 3) ≈ 455 Hz. The capacitor voltage is an exponential triangle, the output a square wave.',
    sim: { dt: 5e-7, speed: 2e-3, vRange: 15, simulate: { stop: 0.02, maxStep: 1e-6 } } }, c => {
    c.sym('U1', 'opamp', [17, 6], 'r', OA3, '3pin'); // in- (14,5), in+ (14,7), out (20,6)
    c.wire([14, 5], [12, 5], [12, 2]);
    horz(c, 'R', 'res', 2, 12, 20, { r: 10000 });
    c.wire([20, 2], [20, 6]);
    c.wire([20, 6], [24, 6]);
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
    vert(c, 'V1', 'vdc', 2, 2, 20, { v: 9 });
    c.wire([2, 2], [17, 2]);
    // U1 pins: vcc (17,4) reset (15,4) trig (12,8) thr (12,10) dis (12,12) out (20,10) gnd (15,16) ctrl (17,16)
    c.sym('U1', 'timer555', [16, 10], 'r', {});
    c.wire([17, 4], [17, 2]);
    c.wire([15, 4], [15, 2]);
    c.add('RA', 'res', [[6, 2], [6, 6]], { r: 1000 });
    c.add('RB', 'res', [[6, 6], [6, 10]], { r: 10000 });
    c.add('C1', 'cap', [[6, 10], [6, 14]], { c: 100e-9 });
    c.wire([6, 14], [6, 20]);
    c.label('DIS', [6, 6]).label('CT', [6, 10]);
    c.wire([12, 12], [10, 12]); c.label('DIS', [10, 12]);
    c.wire([12, 8], [10, 8], [10, 10], [12, 10]); c.label('CT', [10, 8]);
    c.wire([15, 16], [15, 20]);
    c.add('C2', 'cap', [[17, 16], [17, 20]], { c: 10e-9 });
    horz(c, 'R1', 'res', 10, 20, 26, { r: 470 });
    vert(c, 'D1', 'led', 26, 10, 20, { color: 'red' });
    c.wire([2, 20], [26, 20]);
    c.gnd([4, 20]);
    c.label('OUT', [20, 10]);
    c.v('V C1', [6, 10]).v('V out', [20, 10]).i('I LED', 'D1');
  });

  def({ slug: '555-monostable', category: cat, name: '555 monostable, 110 ms pulse',
    description: 'A short low pulse from V2 on TRIG sets the output high and releases DIS. C1 charges through R1 until THR reaches 2/3 V_CC after t = 1.1·R1·C1 ≈ 110 ms, then the output returns low and C1 is dumped. Triggers arrive every 300 ms.',
    sim: { dt: 1e-5, speed: 0.2, vRange: 9, simulate: { stop: 1, maxStep: 1e-4 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 20, { v: 9 });
    c.wire([2, 2], [17, 2]);
    c.sym('U1', 'timer555', [16, 10], 'r', {});
    c.wire([17, 4], [17, 2]);
    c.wire([15, 4], [15, 2]);
    c.add('R1', 'res', [[6, 2], [6, 8]], { r: 10000 });
    c.add('C1', 'cap', [[6, 8], [6, 14]], { c: 10e-6 });
    c.wire([6, 14], [6, 20]);
    c.label('CT', [6, 8]);
    c.wire([12, 10], [10, 10], [10, 12], [12, 12]); c.label('CT', [10, 12]);
    c.wire([12, 8], [10, 8]); c.label('TRIG', [10, 8]);
    c.wire([15, 16], [15, 20]);
    c.add('C2', 'cap', [[17, 16], [17, 20]], { c: 10e-9 });
    horz(c, 'R3', 'res', 10, 20, 26, { r: 470 });
    vert(c, 'D1', 'led', 26, 10, 20, { color: 'green' });
    c.add('V2', 'vpulse', [[32, 12], [32, 16]], { v1: 9, v2: 0, delay: 0.01, width: 1e-3, period: 0.3, rise: 1e-5, fall: 1e-5 });
    c.label('TRIG', [32, 12]);
    c.wire([32, 16], [32, 20]);
    c.wire([2, 20], [32, 20]);
    c.gnd([4, 20]);
    c.label('OUT', [20, 10]);
    c.v('V trig', [32, 12]).v('V C1', [6, 8]).v('V out', [20, 10]);
  });

  def({ slug: 'ring-oscillator', category: cat, name: 'Ring oscillator, three inverters',
    description: 'An odd number of inverters in a loop has no stable state. Each RC stage (10 kΩ, 1 nF) slows the edge so the ring runs at about 34 kHz instead of the gate-delay limit (three times 0.69 RC would give 24 kHz, but the edges never reach the rails: the nodes swing 0.9 to 4.1 V and the switching points come sooner). Watch the three phases chase each other.',
    sim: { dt: 1e-8, speed: 1e-4, vRange: 5, simulate: { stop: 5e-4, maxStep: 2e-8 } } }, c => {
    c.sym('N1', 'not', [7, 4], 'r', { vdd: 5, tpd: 1e-8 }); // in (4,4), out (10,4)
    horz(c, 'R1', 'res', 4, 10, 16, { r: 10000 });
    vert(c, 'C1', 'cap', 16, 4, 10, { c: 1e-9, ic: 0 });
    c.wire([16, 4], [18, 4]);
    c.sym('N2', 'not', [21, 4], 'r', { vdd: 5, tpd: 1e-8 });
    horz(c, 'R2', 'res', 4, 24, 30, { r: 10000 });
    vert(c, 'C2', 'cap', 30, 4, 10, { c: 1e-9, ic: 5 });
    c.wire([30, 4], [32, 4]);
    c.sym('N3', 'not', [35, 4], 'r', { vdd: 5, tpd: 1e-8 });
    horz(c, 'R3', 'res', 4, 38, 44, { r: 10000 });
    vert(c, 'C3', 'cap', 44, 4, 10, { c: 1e-9, ic: 0 });
    c.wire([44, 4], [44, 0], [2, 0], [2, 4], [4, 4]);
    c.wire([16, 10], [44, 10]);
    c.gnd([30, 10]);
    c.label('A', [16, 4]).label('B', [30, 4]).label('C', [44, 4]);
    c.v('A', [16, 4]).v('B', [30, 4]).v('C', [44, 4]);
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
export const checks = {
  // three RC stages (10 k, 1 nF) around three inverters: x = T / (2 RC) solves x = 3 ln(2 e^x / (e^x + 1)), x = 1.48, T = 29.6 us, 34 kHz; the nodes swing 0.93 to 4.07 V.
  'ring-oscillator': R => { const f = R.freq('A', 2e-4, 5e-4, 2.5), w = R.win('A', 2e-4, 5e-4), bad = []; if (!(f > 32e3 && f < 36e3)) bad.push(`${f.toFixed(0)} Hz, expected 34 kHz`); if (!(w.min > 0.8 && w.min < 1.1 && w.max > 3.9 && w.max < 4.2)) bad.push(`swing ${w.min.toFixed(2)}..${w.max.toFixed(2)} V, expected 0.93..4.07`); return bad; },
};
