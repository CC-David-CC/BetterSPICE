import { vert, horz, splitSupply, opampRails } from './_h.mjs';

export const OPA = { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1 };

export default function (def) {
  const cat = 'Filters';

  def({ slug: 'rc-low-pass', category: cat, name: 'RC low-pass, 1.6 kHz',
    description: 'R1 = 1 kΩ and C1 = 100 nF give fc = 1/(2πRC) ≈ 1.6 kHz. The input mixes 200 Hz and 20 kHz. The output keeps the slow sine and strips most of the fast one.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 2, simulate: { stop: 0.02, maxStep: 2e-6 } } }, c => {
    c.wire([4, 12], [20, 12]);
    c.add('V1', 'vsin', [[4, 2], [4, 6]], { amp: 1, freq: 200 });
    c.add('V2', 'vsin', [[4, 8], [4, 12]], { amp: 0.3, freq: 20000 });
    c.wire([4, 6], [4, 8]);
    c.wire([4, 2], [8, 2]);
    horz(c, 'R1', 'res', 2, 8, 14, { r: 1000 });
    c.wire([14, 2], [20, 2]);
    vert(c, 'C1', 'cap', 20, 2, 12, { c: 100e-9 });
    c.gnd([12, 12]);
    c.v('V in', [4, 2]).v('V out', [20, 2]);
  });

  def({ slug: 'rc-high-pass', category: cat, name: 'RC high-pass, 160 Hz',
    description: 'C1 = 1 µF and R1 = 1 kΩ pass frequencies above fc ≈ 160 Hz. A 200 Hz square wave comes out as spikes that decay with τ = 1 ms: the DC level is blocked.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5, simulate: { stop: 0.02, maxStep: 2e-6 } } }, c => {
    c.wire([4, 10], [20, 10]);
    vert(c, 'V1', 'vpulse', 4, 2, 10, { v1: 0, v2: 5, width: 2.5e-3, period: 5e-3, rise: 1e-6, fall: 1e-6 });
    c.wire([4, 2], [8, 2]);
    horz(c, 'C1', 'cap', 2, 8, 14, { c: 1e-6 });
    c.wire([14, 2], [20, 2]);
    vert(c, 'R1', 'res', 20, 2, 10, { r: 1000 });
    c.gnd([12, 10]);
    c.v('V in', [4, 2]).v('V out', [20, 2]);
  });

  def({ slug: 'rlc-band-pass', category: cat, name: 'Passive RLC band-pass, 10 kHz',
    description: 'Series L1 and C1 resonate at 10 kHz and pass that frequency to R1. 1 kHz and 100 kHz components are attenuated. Q = √(L/C)/R ≈ 1.',
    sim: { dt: 1e-7, speed: 1e-4, vRange: 2, simulate: { stop: 3e-3, maxStep: 2e-7 } } }, c => {
    c.wire([4, 14], [24, 14]);
    c.add('V1', 'vsin', [[4, 2], [4, 6]], { amp: 0.5, freq: 10000 });
    c.add('V2', 'vsin', [[4, 8], [4, 12]], { amp: 0.5, freq: 1000 });
    c.wire([4, 6], [4, 8]); c.wire([4, 12], [4, 14]);
    c.wire([4, 2], [6, 2]);
    horz(c, 'L1', 'ind', 2, 6, 12, { l: 10e-3 });
    horz(c, 'C1', 'cap', 2, 12, 18, { c: 25.3e-9 });
    c.wire([18, 2], [24, 2]);
    vert(c, 'R1', 'res', 24, 2, 14, { r: 630 });
    c.gnd([14, 14]);
    c.v('V in', [4, 2]).v('V out', [24, 2]);
  });

  def({ slug: 'sallen-key-low-pass', category: cat, name: 'Sallen-Key low-pass, 1 kHz Butterworth',
    description: 'Unity-gain Sallen-Key: R1 = R2 = 11.3 kΩ, C1 = 20 nF, C2 = 10 nF make a 2nd-order Butterworth at 1 kHz (−40 dB/decade). The 10 kHz hum on the 300 Hz signal drops about 100 times.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 2, simulate: { stop: 0.02, maxStep: 2e-6 } } }, c => {
    c.add('V1', 'vsin', [[2, 6], [2, 10]], { amp: 1, freq: 300 });
    c.add('V2', 'vsin', [[2, 12], [2, 16]], { amp: 0.3, freq: 10000 });
    c.wire([2, 10], [2, 12]);
    c.wire([2, 6], [4, 6]);
    horz(c, 'R1', 'res', 6, 4, 10, { r: 11300 });
    horz(c, 'R2', 'res', 6, 10, 16, { r: 11300 });
    c.sym('U1', 'opamp', [23, 7], 'r', OPA, '5pin'); // in- (20,6) top, in+ (20,8), out (26,7), v+ (23,5) top
    c.wire([16, 6], [18, 6], [18, 8], [20, 8]);
    c.add('C1', 'cap', [[10, 6], [10, 2]], { c: 20e-9 });
    c.wire([10, 2], [20, 2], [28, 2], [28, 7]);
    c.wire([20, 2], [20, 6]);
    c.wire([26, 7], [28, 7], [30, 7]);
    c.add('C2', 'cap', [[16, 6], [16, 10]], { c: 10e-9 });
    c.wire([16, 10], [16, 16]);
    opampRails(c, 'U1');
    c.wire([2, 16], [16, 16]);
    c.gnd([8, 16]);
    splitSupply(c, 34, 6);
    c.label('VOUT', [30, 7]);
    c.v('V in', [2, 6]).v('V out', [30, 7]);
  });

  def({ slug: 'mfb-band-pass', category: cat, name: 'Multiple-feedback band-pass, 1 kHz, Q = 5',
    description: 'A 1 kHz square wave goes in and a clean 1 kHz sine comes out: the MFB band-pass (f0 = 1 kHz, Q = 5, gain 2) keeps only the fundamental. R1 39 kΩ, R2 1.65 kΩ, R3 160 kΩ, C1 = C2 = 10 nF.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 2, simulate: { stop: 0.03, maxStep: 2e-6 } } }, c => {
    c.add('V1', 'vpulse', [[2, 8], [2, 12]], { v1: -0.5, v2: 0.5, width: 5e-4, period: 1e-3, rise: 1e-6, fall: 1e-6 });
    c.wire([2, 8], [4, 8]);
    horz(c, 'R1', 'res', 8, 4, 10, { r: 39000 });
    c.wire([10, 8], [12, 8]);
    horz(c, 'C1', 'cap', 8, 12, 20, { c: 10e-9 });
    c.sym('U1', 'opamp', [25, 9], 'r', OPA, '5pin'); // in- (22,8), in+ (22,10), out (28,9)
    c.wire([20, 8], [22, 8]);
    vert(c, 'R2', 'res', 12, 8, 16, { r: 1650 });
    c.add('C2', 'cap', [[12, 8], [12, 4]], { c: 10e-9 });
    c.wire([12, 4], [12, 2], [30, 2], [30, 9]);
    c.wire([20, 8], [20, 5]);
    horz(c, 'R3', 'res', 5, 20, 28, { r: 160000 });
    c.wire([28, 5], [28, 9]);
    c.wire([28, 9], [30, 9], [32, 9]);
    c.wire([22, 10], [22, 16]);
    opampRails(c, 'U1');
    c.wire([2, 12], [2, 16], [22, 16]);
    c.gnd([7, 16]);
    splitSupply(c, 36, 6);
    c.label('VOUT', [32, 9]);
    c.v('V in', [2, 8]).v('V out', [32, 9]);
  });

  def({ slug: 'twin-t-notch', category: cat, name: 'Twin-T notch, 50 Hz hum filter',
    description: 'The twin-T (R = 10 kΩ, C = 318 nF) cancels 50 Hz: watch the hum on V in vanish at V out while the 1 kHz tone passes. U1 buffers the notch so the load does not detune it.',
    sim: { dt: 5e-6, speed: 1e-2, vRange: 1.5, simulate: { stop: 0.2, maxStep: 1e-5 } } }, c => {
    c.add('V1', 'vsin', [[2, 6], [2, 10]], { amp: 1, freq: 50 });
    c.add('V2', 'vsin', [[2, 10], [2, 14]], { amp: 0.2, freq: 1000 });
    c.wire([2, 6], [4, 6]);
    c.wire([4, 2], [4, 6], [4, 10]);
    horz(c, 'R1', 'res', 2, 4, 12, { r: 10000 });
    horz(c, 'R2', 'res', 2, 12, 22, { r: 10000 });
    c.add('C3', 'cap', [[12, 2], [12, 6]], { c: 636e-9 });
    c.gnd([12, 6]);
    horz(c, 'C1', 'cap', 10, 4, 16, { c: 318e-9 });
    horz(c, 'C2', 'cap', 10, 16, 22, { c: 318e-9 });
    vert(c, 'R3', 'res', 16, 10, 16, { r: 5000 });
    c.wire([22, 2], [22, 6], [22, 10]);
    c.sym('U1', 'opamp', [29, 5], 'r', OPA, '5pin'); // in- (26,4), in+ (26,6), out (32,5)
    c.wire([22, 6], [26, 6]);
    c.wire([26, 4], [26, 0], [32, 0], [32, 5]);
    c.wire([32, 5], [34, 5]);
    opampRails(c, 'U1');
    c.wire([2, 14], [2, 16], [16, 16]);
    c.gnd([9, 16]);
    splitSupply(c, 38, 4);
    c.label('VOUT', [34, 5]);
    c.v('V in', [4, 6]).v('V out', [34, 5]);
  });

  def({ slug: 'active-high-pass', category: cat, name: 'Sallen-Key high-pass, 100 Hz',
    description: 'Unity-gain Sallen-Key high-pass (C1 = C2 = 100 nF, R1 = 11.3 kΩ, R2 = 22.5 kΩ, Butterworth at 100 Hz) removes the 10 Hz drift under a 1 kHz signal.',
    sim: { dt: 5e-6, speed: 2e-2, vRange: 2, simulate: { stop: 0.3, maxStep: 1e-5 } } }, c => {
    c.add('V1', 'vsin', [[2, 6], [2, 10]], { amp: 0.3, freq: 1000 });
    c.add('V2', 'vsin', [[2, 12], [2, 16]], { amp: 1, freq: 10 });
    c.wire([2, 10], [2, 12]);
    c.wire([2, 6], [4, 6]);
    horz(c, 'C1', 'cap', 6, 4, 10, { c: 100e-9 });
    horz(c, 'C2', 'cap', 6, 10, 16, { c: 100e-9 });
    c.sym('U1', 'opamp', [23, 7], 'r', OPA, '5pin'); // in- (20,6) top, in+ (20,8), out (26,7), v+ (23,5) top
    c.wire([16, 6], [18, 6], [18, 8], [20, 8]);
    c.add('R1', 'res', [[10, 6], [10, 2]], { r: 11300 });
    c.wire([10, 2], [20, 2], [28, 2], [28, 7]);
    c.wire([20, 2], [20, 6]);
    c.wire([26, 7], [28, 7], [30, 7]);
    c.add('R2', 'res', [[16, 6], [16, 10]], { r: 22500 });
    c.wire([16, 10], [16, 16]);
    opampRails(c, 'U1');
    c.wire([2, 16], [16, 16]);
    c.gnd([8, 16]);
    splitSupply(c, 34, 6);
    c.label('VOUT', [30, 7]);
    c.v('V in', [2, 6]).v('V out', [30, 7]);
  });
}
