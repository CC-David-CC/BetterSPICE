import { vert, horz } from './_h.mjs';
import { D1N5819, IRLZ44N } from './_models.mjs';

const SK = { ...D1N5819, is: 3e-5, rs: 0.03, bv: 60 };
const T = 1e-5; // 100 kHz
const pulse = (duty, delay = 0, vhi = 10) => ({ v1: 0, v2: vhi, delay, width: duty * T, period: T, rise: 2e-8, fall: 2e-8 });
const SIM = (vr, stop = 0.01) => ({ dt: 5e-8, speed: 2e-4, vRange: vr, simulate: { stop, maxStep: 5e-8 } });

/** High-side N-MOSFET with its gate on top (orientation md) and a floating gate drive above it.
 *  Gate at (x, y-3), drain at (x-2, y), source at (x+2, y). The drive's minus pin returns to the source node at (x+3, y). */
function highSide(c, id, drv, x, y, duty, delay = 0) {
  c.sym(id, 'nmos', [x, y - 1], 'md', IRLZ44N, 'power'); // g (x, y-3), d (x-2, y), s (x+2, y)
  c.add(drv, 'vpulse', [[x, y - 3], [x, y - 7]], pulse(duty, delay));
  c.wire([x, y - 7], [x + 3, y - 7], [x + 3, y]);
}

/** Low-side N-MOSFET, drain up at (x, y), source at (x, y+4), gate at (x-3, y+2) driven by a ground-referenced pulse at column xd. */
function lowSide(c, id, drv, x, y, xd, yGnd, duty, delay = 0) {
  c.sym(id, 'nmos', [x - 1, y + 2], 'r', IRLZ44N, 'power'); // d (x, y), g (x-3, y+2), s (x, y+4)
  c.wire([x, y + 4], [x, yGnd]);
  c.wire([x - 3, y + 2], [xd, y + 2]);
  c.add(drv, 'vpulse', [[xd, y + 2], [xd, y + 6]], pulse(duty, delay));
  c.wire([xd, y + 6], [xd, yGnd]);
}

export default function (def) {
  const cat = 'Switching converters';

  def({ slug: 'buck-12v-to-5v', category: cat, name: 'Buck converter, 12 V to 5 V, 1 A',
    description: 'M1 chops 12 V at 100 kHz with 43.5 % duty; L1 and C1 average it to 5 V. Watch the triangle inductor current (about 0.6 A peak-to-peak around 1 A) and the diode carrying it while M1 is off.',
    sim: SIM(12) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 12, { v: 12 });
    c.wire([2, 2], [6, 2]);
    highSide(c, 'M1', 'VG1', 8, 2, 0.435);
    c.wire([10, 2], [14, 2]);
    vert(c, 'D1', 'diode', 14, 2, 12, SK, { variant: 'schottky', flip: true });
    horz(c, 'L1', 'ind', 2, 14, 22, { l: 47e-6, dcr: 0.03 });
    vert(c, 'C1', 'cap', 22, 2, 12, { c: 100e-6, esr: 0.03 });
    c.wire([22, 2], [26, 2]);
    vert(c, 'RL', 'res', 26, 2, 12, { r: 5 });
    c.wire([2, 12], [26, 12]);
    c.gnd([8, 12]);
    c.label('SW', [12, 2]).label('VOUT', [26, 2]);
    c.v('V SW', [12, 2]).v('V out', [26, 2]).i('I L1', 'L1').i('I D1', 'D1');
  });

  def({ slug: 'sync-buck', category: cat, name: 'Synchronous buck with dead time',
    description: 'M2 replaces the diode: it turns on 100 ns after M1 turns off and off 200 ns before M1 turns on again. During the dead time the body diode of M2 carries the current; look for the short dips below 0 V on SW.',
    sim: SIM(12) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 14, { v: 12 });
    c.wire([2, 2], [6, 2]);
    highSide(c, 'M1', 'VG1', 8, 2, 0.43);
    c.wire([10, 2], [14, 2]);
    c.wire([14, 2], [14, 4]);
    lowSide(c, 'M2', 'VG2', 14, 4, 8, 14, 0.54, 4.4e-6);
    horz(c, 'L1', 'ind', 2, 14, 22, { l: 47e-6, dcr: 0.03 });
    vert(c, 'C1', 'cap', 22, 2, 14, { c: 100e-6, esr: 0.03 });
    c.wire([22, 2], [26, 2]);
    vert(c, 'RL', 'res', 26, 2, 14, { r: 5 });
    c.wire([2, 14], [26, 14]);
    c.gnd([18, 14]);
    c.label('SW', [12, 2]).label('VOUT', [26, 2]);
    c.v('V SW', [12, 2]).v('V out', [26, 2]).i('I L1', 'L1').i('I M2', 'M2');
  });

  def({ slug: 'boost-5v-to-12v', category: cat, name: 'Boost converter, 5 V to 12 V',
    description: 'While M1 is on, L1 stores energy from 5 V; when it turns off the inductor voltage adds to the input and D1 delivers it to C1. 60 % duty gives Vout = Vin / (1 − D) = 12.5 V ideal, 12.4 V settled (the switch and inductor losses), at about 250 mA.',
    sim: SIM(14) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 14, { v: 5 });
    horz(c, 'L1', 'ind', 2, 2, 12, { l: 22e-6, dcr: 0.02 });
    c.wire([12, 2], [12, 4]);
    lowSide(c, 'M1', 'VG1', 12, 4, 6, 14, 0.6);
    horz(c, 'D1', 'diode', 2, 12, 18, SK, { variant: 'schottky' });
    vert(c, 'C1', 'cap', 18, 2, 14, { c: 100e-6, esr: 0.03 });
    c.wire([18, 2], [22, 2]);
    vert(c, 'RL', 'res', 22, 2, 14, { r: 48 });
    c.wire([2, 14], [22, 14]);
    c.gnd([16, 14]);
    c.label('SW', [12, 2]).label('VOUT', [22, 2]);
    c.v('V SW', [12, 2]).v('V out', [22, 2]).i('I L1', 'L1').i('I D1', 'D1');
  });

  def({ slug: 'inverting-buck-boost', category: cat, name: 'Inverting buck-boost, 12 V to −12 V',
    description: 'L1 charges from 12 V while M1 is on, then pushes its current up through D1 out of the output node, so VOUT goes negative: Vout = −Vin·D/(1 − D) ≈ −12 V at 52 % duty.',
    sim: SIM(14) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 12, { v: 12 });
    c.wire([2, 2], [6, 2]);
    highSide(c, 'M1', 'VG1', 8, 2, 0.52);
    c.wire([10, 2], [14, 2]);
    vert(c, 'L1', 'ind', 14, 2, 12, { l: 47e-6, dcr: 0.03 });
    horz(c, 'D1', 'diode', 2, 14, 20, SK, { variant: 'schottky', flip: true });
    vert(c, 'C1', 'cap', 20, 2, 12, { c: 220e-6, esr: 0.03 });
    c.wire([20, 2], [24, 2]);
    vert(c, 'RL', 'res', 24, 2, 12, { r: 24 });
    c.wire([2, 12], [24, 12]);
    c.gnd([8, 12]);
    c.label('SW', [12, 2]).label('VOUT', [24, 2]);
    c.v('V SW', [12, 2]).v('V out', [24, 2]).i('I L1', 'L1');
  });

  def({ slug: 'sepic', category: cat, name: 'SEPIC, 9 V to 12 V',
    description: 'A SEPIC steps up or down without inverting: C1 couples the switch node to L2, and D1 feeds the output. At 58 % duty 9 V in gives about 12 V out (12.2 V simulated; ideal Vin·D/(1 − D) = 12.4 V). Lower the duty below 50 % to step down: 45 % gives 7.1 V (ideal 7.4 V). The two inductors are 100 µH so their currents stay continuous at the 24 Ω load; with 47 µH they reached zero each cycle and 45 % still gave 9.1 V.',
    sim: SIM(20) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 14, { v: 9 });
    horz(c, 'L1', 'ind', 2, 2, 12, { l: 100e-6, dcr: 0.03 });
    c.wire([12, 2], [12, 4]);
    lowSide(c, 'M1', 'VG1', 12, 4, 6, 14, 0.58);
    horz(c, 'C1', 'cap', 2, 12, 18, { c: 10e-6 });
    vert(c, 'L2', 'ind', 18, 2, 14, { l: 100e-6, dcr: 0.03 });
    horz(c, 'D1', 'diode', 2, 18, 24, SK, { variant: 'schottky' });
    vert(c, 'C2', 'cap', 24, 2, 14, { c: 100e-6, esr: 0.03 });
    c.wire([24, 2], [28, 2]);
    vert(c, 'RL', 'res', 28, 2, 14, { r: 24 });
    c.wire([2, 14], [28, 14]);
    c.gnd([16, 14]);
    c.label('SW', [12, 2]).label('VOUT', [28, 2]);
    c.v('V SW', [12, 2]).v('V out', [28, 2]).i('I L1', 'L1').i('I L2', 'L2');
  });

  def({ slug: 'cuk', category: cat, name: 'Ćuk converter, 12 V to −12 V',
    description: 'Energy moves through C1: both inductors carry smooth, continuous currents, so input and output ripple are low. 50 % duty inverts 12 V to about −12 V.',
    sim: SIM(26) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 14, { v: 12 });
    horz(c, 'L1', 'ind', 2, 2, 12, { l: 100e-6, dcr: 0.03 });
    c.wire([12, 2], [12, 4]);
    lowSide(c, 'M1', 'VG1', 12, 4, 6, 14, 0.52);
    horz(c, 'C1', 'cap', 2, 12, 18, { c: 10e-6 });
    vert(c, 'D1', 'diode', 18, 2, 14, SK, { variant: 'schottky' });
    horz(c, 'L2', 'ind', 2, 18, 24, { l: 100e-6, dcr: 0.03 });
    vert(c, 'C2', 'cap', 24, 2, 14, { c: 100e-6, esr: 0.03 });
    c.wire([24, 2], [28, 2]);
    vert(c, 'RL', 'res', 28, 2, 14, { r: 24 });
    c.wire([2, 14], [28, 14]);
    c.gnd([16, 14]);
    c.label('VOUT', [28, 2]);
    c.v('V X', [12, 2]).v('V Y', [18, 2]).v('V out', [28, 2]).i('I L1', 'L1').i('I L2', 'L2');
  });

  def({ slug: 'flyback', category: cat, name: 'Flyback with transformer and RCD clamp',
    description: 'T1 stores energy while M1 is on and releases it into the secondary when M1 turns off (note the winding polarity: s1 is grounded). D2, C2 and R2 clamp the leakage spike on the drain. 33 % duty with a 1:1 ratio gives about 12 V from 24 V.',
    sim: SIM(50) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 14, { v: 24 });
    c.wire([2, 2], [14, 2]);
    c.add('T1', 'xfmr', [[14, 2], [14, 6], [18, 2], [18, 6]], { lp: 200e-6, ratio: 1, k: 0.99 });
    c.wire([14, 6], [14, 8]);
    lowSide(c, 'M1', 'VG1', 14, 8, 8, 14, 0.33);
    // RCD clamp
    c.add('D2', 'diode', [[14, 6], [10, 6]], { is: 1e-9, n: 1.8, rs: 0.05, bv: 200, tt: 5e-8 }, 'rectifier');
    c.add('C2', 'cap', [[10, 2], [10, 6]], { c: 100e-9 });
    c.add('R2', 'res', [[6, 2], [6, 6]], { r: 10000 });
    c.wire([6, 6], [10, 6]);
    // secondary
    c.wire([18, 2], [21, 2]);
    c.gnd([21, 2]);
    horz(c, 'D1', 'diode', 6, 18, 24, SK, { variant: 'schottky' });
    vert(c, 'C1', 'cap', 24, 6, 14, { c: 220e-6, esr: 0.03 });
    c.wire([24, 6], [28, 6]);
    vert(c, 'RL', 'res', 28, 6, 14, { r: 24 });
    c.wire([2, 14], [28, 14]);
    c.gnd([20, 14]);
    c.label('DRAIN', [14, 7]).label('VOUT', [28, 6]);
    c.v('V drain', [14, 7]).v('V out', [28, 6]).i('I primary', 'M1').i('I D1', 'D1');
  });

  def({ slug: 'two-phase-buck', category: cat, name: 'Two-phase interleaved buck, 12 V to 5 V, 2 A',
    description: 'Two buck phases run 180° apart into one output. Each inductor ripples by about 0.6 A, but their sum (the output current) ripples far less and at 200 kHz: compare I L1, I L2 and the output voltage ripple.',
    sim: SIM(12) }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 18, { v: 12 });
    c.wire([2, 2], [6, 2]);
    c.wire([4, 2], [4, 12], [6, 12]);
    highSide(c, 'M1', 'VG1', 8, 2, 0.435);
    highSide(c, 'M2', 'VG2', 8, 12, 0.435, T / 2);
    c.wire([10, 2], [14, 2]);
    c.wire([10, 12], [14, 12]);
    c.add('D1', 'diode', [[14, 6], [14, 2]], SK, 'schottky');
    c.gnd([14, 6]);
    c.add('D2', 'diode', [[14, 16], [14, 12]], SK, 'schottky');
    c.wire([14, 16], [14, 18]);
    horz(c, 'L1', 'ind', 2, 14, 22, { l: 47e-6, dcr: 0.03 });
    horz(c, 'L2', 'ind', 12, 14, 22, { l: 47e-6, dcr: 0.03 });
    c.wire([22, 12], [22, 2]);
    c.wire([22, 2], [26, 2]);
    vert(c, 'C1', 'cap', 26, 2, 18, { c: 100e-6, esr: 0.03 });
    c.wire([26, 2], [30, 2]);
    vert(c, 'RL', 'res', 30, 2, 18, { r: 2.5 });
    c.wire([2, 18], [30, 18]);
    c.gnd([20, 18]);
    c.label('VOUT', [30, 2]);
    c.v('V out', [30, 2]).i('I L1', 'L1').i('I L2', 'L2').i('I load', 'RL');
  });

  def({ slug: 'buck-module-block', category: cat, name: 'Buck module block (MP1584-style), load step',
    description: 'A behavioural buck module (5 V set, 90 % efficient, 1 MHz ripple) feeds a load that steps from 0.5 A to 1.5 A every 5 ms. The input current follows P_out / (η·V_in); watch the output dip and recover with τ = 20 µs.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 12, simulate: { stop: 0.02, maxStep: 1e-6 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 14, { v: 12 });
    c.wire([2, 2], [6, 2]);
    c.sym('U1', 'reg', [10, 2], 'r', { kind: 'buck', vset: 5, eff: 0.9, fsw: 1e6, ripple: 0.01, tau: 2e-5, ilim: 3, iq: 1e-4 });
    c.wire([14, 2], [30, 2]);
    vert(c, 'C1', 'cap', 17, 2, 14, { c: 22e-6, esr: 0.01 });
    vert(c, 'R1', 'res', 20, 2, 14, { r: 10 });
    c.add('R2', 'res', [[30, 2], [30, 6]], { r: 5 });
    c.add('S1', 'vswitch', [[30, 6], [30, 10], [28, 7], [28, 9]], { von: 2.5, voff: 2.4, ron: 0.01 });
    c.wire([30, 10], [30, 14]);
    c.add('V2', 'vpulse', [[24, 7], [24, 11]], { v1: 0, v2: 5, width: 5e-3, period: 1e-2, rise: 1e-6, fall: 1e-6 });
    c.wire([24, 7], [28, 7]);
    c.wire([28, 9], [28, 11], [24, 11]);
    c.wire([24, 11], [24, 14]);
    c.wire([2, 14], [30, 14]);
    c.wire([10, 5], [10, 14]);
    c.gnd([6, 14]);
    c.label('VOUT', [20, 2]);
    c.v('V out', [20, 2]).i('I in', 'V1').i('I load step', 'R2');
  });
}
