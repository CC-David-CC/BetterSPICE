import { vert, horz, splitSupply, opampRails } from './_h.mjs';
import { Q2N3904 } from './_models.mjs';

// The noise and pole-zero analyses on two familiar circuits: each opens on its analysis (sim.analysis) with the setup saved.
const OPA = { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1 };

export default function (def) {
  def({ slug: 'common-emitter-noise', category: 'Transistor amplifiers', name: 'Noise of a common-emitter amplifier',
    description: 'Where the noise of a 2N3904 common-emitter stage comes from. RS is the 600 Ω resistance of the signal source. Over 20 Hz to 20 kHz the output carries 64 µV rms of noise, 0.49 µV referred to the input: RS gives 83 % of the noise power, Q1 11 % (mostly the shot noise of its base current) and the bias divider 6 %. At 1 kHz the input noise is 3.5 nV/√Hz against 3.15 nV/√Hz from RS alone, a noise figure of about 1 dB.',
    ac: ['V1', 1, 1e8],
    sim: { dt: 1e-6, speed: 2e-3, vRange: 12, simulate: { stop: 0.01, maxStep: 2e-6 }, noise: { out: 'VOUT', source: 'V1', fStart: 1, fStop: 1e8, ppd: 20 }, analysis: 'noise' } }, c => {
    // as common-emitter (Transistor amplifiers), six columns wider for RS
    const X = 6;
    c.wire([2, 2], [18 + X, 2]); c.wire([2, 18], [26 + X, 18]);
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 12 });
    vert(c, 'V1', 'vsin', 6, 10, 18, { amp: 0.001, freq: 1000 });
    horz(c, 'RS', 'res', 10, 6, 12, { r: 600 });
    horz(c, 'CIN', 'cap', 10, 12, 12 + X, { c: 10e-6 });
    c.add('R1', 'res', [[12 + X, 2], [12 + X, 10]], { r: 47000 });
    c.add('R2', 'res', [[12 + X, 10], [12 + X, 18]], { r: 10000 });
    // a 2N3904 with its base resistance and typical flicker-noise parameters (KF, AF), so the 1/f corner shows
    c.sym('Q1', 'npn', [17 + X, 10], 'r', { ...Q2N3904, rb: 10, kf: 2e-16, af: 1 });
    c.wire([12 + X, 10], [15 + X, 10]);
    vert(c, 'RC', 'res', 18 + X, 2, 8, { r: 4700 });
    c.wire([18 + X, 12], [18 + X, 13], [22 + X, 13]);
    c.add('RE', 'res', [[18 + X, 13], [18 + X, 18]], { r: 1000 });
    c.add('CE', 'cap', [[22 + X, 13], [22 + X, 18]], { c: 100e-6 });
    c.wire([18 + X, 8], [20 + X, 8]);
    horz(c, 'COUT', 'cap', 8, 20 + X, 26 + X, { c: 10e-6 });
    c.add('RL', 'res', [[26 + X, 8], [26 + X, 18]], { r: 10000 });
    c.gnd([9, 18]);
    c.label('VOUT', [26 + X, 8]);
    c.v('V in', [6, 10]).v('V out', [26 + X, 8]);
  });

  def({ slug: 'sallen-key-poles-zeros', category: 'Filters', name: 'Poles and zeros of a Sallen-Key low-pass',
    description: 'The 1 kHz Butterworth Sallen-Key (R1 = R2 = 11.3 kΩ, C1 = 20 nF, C2 = 10 nF) as poles and zeros: a complex pole pair at 995 Hz with Q = 0.708, a pole of the op-amp itself at 993 kHz, and three zeros near 61 kHz. Those zeros are why the attenuation stops at about −69 dB near 63 kHz and climbs back to −47 dB at 10 MHz: up there C1 carries the input straight to the output, which the op-amp no longer holds.',
    ac: ['V1', 10, 1e7],
    sim: { dt: 1e-6, speed: 2e-3, vRange: 2, simulate: { stop: 0.02, maxStep: 2e-6 }, pz: { out: 'VOUT', source: 'V1' }, analysis: 'pz' } }, c => {
    c.add('V1', 'vsin', [[2, 6], [2, 10]], { amp: 1, freq: 300 });
    c.wire([2, 10], [2, 16]);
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
}
