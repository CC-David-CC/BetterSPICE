import { vert, horz } from './_h.mjs';
import { D1N4148, D1N5819, IRLZ44N, IRF540, Q2N3904, Q2N3906, zener, OPA } from './_models.mjs';

// Transistor symbols: centre C; 'r': d/c (C.x+1, C.y-2), g/b (C.x-2, C.y), s/e (C.x+1, C.y+2).
// 'mx' (flipped): d (C.x+1, C.y+2), s (C.x+1, C.y-2). 'l' (rotated 180): d (C.x-1, C.y+2), g (C.x+2, C.y), s (C.x-1, C.y-2).
// 'ml' (mirrored): d (C.x-1, C.y-2), g (C.x+2, C.y), s (C.x-1, C.y+2).
const PCH = { vto: -2, kp: 6, lambda: 0.01, bodyDiode: 1, cgs: 1e-9, cgd: 1e-10 };
const QTIP = { is: 1e-12, bf: 50, vaf: 100 }; // TIP31 / TIP32 class
const SK = { ...D1N5819, is: 3e-5, rs: 0.03, bv: 60 };

export default function (def) {
  const cat = 'Power and drives';

  def({ slug: 'h-bridge-motor', category: cat, name: 'Discrete H-bridge reversing a DC motor',
    description: 'M1 + M4 drive the motor forward for 10 ms, then M3 + M2 drive it backwards, with 0.2 ms dead time between. Watch the motor current reverse and, in each dead time, flow on through the body diodes back into the supply.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 12, simulate: { stop: 0.06, maxStep: 2e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 20, { v: 12 });
    c.wire([2, 2], [22, 2]);
    c.wire([2, 20], [28, 20]);
    c.sym('M1', 'pmos', [9, 6], 'mx', PCH, 'power');      // s (10,4) d (10,8) g (7,6)
    c.sym('M2', 'nmos', [9, 14], 'r', IRLZ44N, 'power');  // d (10,12) g (7,14) s (10,16)
    c.sym('M3', 'pmos', [23, 6], 'l', PCH, 'power');      // s (22,4) d (22,8) g (25,6)
    c.sym('M4', 'nmos', [23, 14], 'ml', IRLZ44N, 'power'); // d (22,12) g (25,14) s (22,16)
    c.wire([10, 2], [10, 4]); c.wire([22, 2], [22, 4]);
    c.wire([10, 8], [10, 12]); c.wire([22, 8], [22, 12]);
    c.wire([10, 16], [10, 20]); c.wire([22, 16], [22, 20]);
    horz(c, 'RM', 'res', 10, 10, 16, { r: 2 });
    horz(c, 'LM', 'ind', 10, 16, 22, { l: 1e-3 });
    const T = 0.02;
    c.wire([7, 6], [4, 6]);
    c.add('VG1', 'vpulse', [[4, 6], [4, 10]], { v1: 12, v2: 0, delay: 1e-4, width: 9.8e-3, period: T, rise: 1e-6, fall: 1e-6 });
    c.wire([4, 10], [4, 20]);
    c.wire([7, 14], [6, 14]);
    c.add('VG2', 'vpulse', [[6, 14], [6, 18]], { v1: 0, v2: 12, delay: 10.1e-3, width: 9.8e-3, period: T, rise: 1e-6, fall: 1e-6 });
    c.wire([6, 18], [6, 20]);
    c.wire([25, 6], [28, 6]);
    c.add('VG3', 'vpulse', [[28, 6], [28, 10]], { v1: 12, v2: 0, delay: 10.1e-3, width: 9.8e-3, period: T, rise: 1e-6, fall: 1e-6 });
    c.wire([28, 10], [28, 20]);
    c.wire([25, 14], [26, 14]);
    c.add('VG4', 'vpulse', [[26, 14], [26, 18]], { v1: 0, v2: 12, delay: 1e-4, width: 9.8e-3, period: T, rise: 1e-6, fall: 1e-6 });
    c.wire([26, 18], [26, 20]);
    c.gnd([16, 20]);
    c.label('OUTA', [10, 10]).label('OUTB', [22, 10]);
    c.v('OUT A', [10, 10]).v('OUT B', [22, 10]).i('I motor', 'RM').i('I supply', 'VCC');
  });

  def({ slug: 'totem-pole-gate-driver', category: cat, name: 'Totem-pole gate driver vs resistor drive',
    description: 'Both MOSFETs get the same 0/12 V, 20 kHz signal through 1 kΩ. M1’s gate charges directly through the resistor (1 kΩ × 1.5 nF gives a 1.5 µs time constant) and its drain takes about 1 µs to fall. For M2 the Q1/Q2 emitter followers (TIP31 / TIP32 class: a 2N3904 / 2N3906 is rated 200 mA) supply 0.3 A of gate current and the drain falls in about 0.1 µs.',
    sim: { dt: 2e-8, speed: 2e-5, vRange: 12, simulate: { stop: 2e-4, maxStep: 2e-8 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 22, { v: 12 });
    c.wire([2, 2], [30, 2]);
    c.wire([2, 22], [30, 22]);
    vert(c, 'VIN', 'vpulse', 6, 10, 22, { v1: 0, v2: 12, width: 2.5e-5, period: 5e-5, rise: 5e-8, fall: 5e-8 });
    c.wire([6, 10], [8, 10]);
    // direct drive
    horz(c, 'RG1', 'res', 10, 8, 14, { r: 1000 });
    c.sym('M1', 'nmos', [16, 10], 'r', IRF540, 'power'); // d (17,8) g (14,10) s (17,12)
    c.add('RL1', 'res', [[17, 2], [17, 8]], { r: 12 });
    c.wire([17, 12], [17, 13]); c.gnd([17, 13]);
    // totem-pole drive: input to both bases through RB
    c.wire([8, 10], [8, 15]);
    horz(c, 'RB', 'res', 15, 8, 20, { r: 1000 });
    c.sym('Q1', 'npn', [22, 13], 'r', QTIP); // TIP31 / TIP32-class: amps of gate current, a 2N3904 / 2N3906 is rated 200 mA  // c (23,11) b (20,13) e (23,15)
    c.sym('Q2', 'pnp', [22, 17], 'mx', QTIP); // c (23,19) b (20,17) e (23,15)
    c.wire([20, 13], [20, 15], [20, 17]);
    c.wire([23, 11], [23, 2]);
    c.wire([23, 19], [23, 22]);
    horz(c, 'RG2', 'res', 15, 23, 27, { r: 4.7 });
    c.sym('M2', 'nmos', [29, 15], 'r', IRF540, 'power'); // d (30,13) g (27,15) s (30,17)
    c.add('RL2', 'res', [[30, 2], [30, 13]], { r: 12 });
    c.wire([30, 17], [30, 22]);
    c.gnd([12, 22]);
    c.label('G1', [14, 10]).label('G2', [27, 15]).label('D1', [17, 8]).label('D2', [30, 13]);
    c.v('Gate M1', [14, 10]).v('Gate M2', [27, 15]).v('Drain M1', [17, 8]).v('Drain M2', [30, 13]);
  });

  def({ slug: 'inductive-load-flyback', category: cat, name: 'Relay coil: flyback diode vs diode + zener',
    description: 'Two 100 mH relay coils are switched off together. D1 alone clamps coil 1 at about 12.9 V but lets its current decay slowly (τ = L/R = 1 ms). Adding the 24 V zener D3 to coil 2 lets the drain rise to about 37 V and kills the current about three times faster, so the relay releases sooner.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 40, simulate: { stop: 0.02, maxStep: 2e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 20, { v: 12 });
    c.wire([2, 2], [22, 2]);
    c.wire([2, 20], [22, 20]);
    // coil 1 with D1
    c.add('L1', 'ind', [[12, 2], [12, 6]], { l: 0.1 });
    c.add('R1', 'res', [[12, 6], [12, 10]], { r: 100 });
    c.add('D1', 'diode', [[8, 10], [8, 2]], D1N4148, 'signal');
    c.wire([8, 10], [12, 10]);
    c.sym('M1', 'nmos', [11, 14], 'r', IRLZ44N, 'power'); // d (12,12) g (9,14) s (12,16)
    c.wire([12, 10], [12, 12]); c.wire([12, 16], [12, 20]);
    // coil 2 with D2 + zener D3
    c.add('L2', 'ind', [[22, 2], [22, 6]], { l: 0.1 });
    c.add('R2', 'res', [[22, 6], [22, 10]], { r: 100 });
    c.add('D2', 'diode', [[18, 10], [18, 6]], D1N4148, 'signal');
    c.add('D3', 'diode', [[18, 2], [18, 6]], zener(24, 2), 'zener');
    c.wire([18, 10], [22, 10]);
    c.sym('M2', 'nmos', [21, 14], 'r', IRLZ44N, 'power'); // d (22,12) g (19,14) s (22,16)
    c.wire([22, 10], [22, 12]); c.wire([22, 16], [22, 20]);
    vert(c, 'VG', 'vpulse', 5, 12, 20, { v1: 0, v2: 5, delay: 1e-3, width: 5e-3, period: 1e-2, rise: 1e-6, fall: 1e-6 });
    c.wire([5, 12], [5, 14], [9, 14]);
    c.wire([19, 14], [17, 14]); c.label('GATE', [17, 14]); c.label('GATE', [5, 12]);
    c.gnd([14, 20]);
    c.label('DRAIN1', [12, 10]).label('DRAIN2', [22, 10]);
    c.v('Drain 1', [12, 10]).v('Drain 2', [22, 10]).i('I coil 1', 'L1').i('I coil 2', 'L2');
  });

  def({ slug: 'electronic-load', category: cat, name: 'Op-amp electronic load (constant-current sink)',
    description: 'U1 drives M1 until the voltage on RS equals the set voltage, so I = V_SET / RS regardless of the source voltage. V_SET steps between 0.2 V and 0.5 V (200 mA / 500 mA). The 12 V source with 1 Ω internal resistance sags accordingly.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 12, simulate: { stop: 0.04, maxStep: 2e-6 } } }, c => {
    vert(c, 'VS', 'vdc', 2, 2, 20, { v: 12 });
    horz(c, 'RINT', 'res', 2, 2, 10, { r: 1 });
    c.wire([10, 2], [18, 2]);
    c.sym('M1', 'nmos', [17, 10], 'r', IRLZ44N, 'power'); // d (18,8) g (15,10) s (18,12)
    c.wire([18, 2], [18, 8]);
    c.wire([18, 12], [18, 14]);
    c.add('RS', 'res', [[18, 14], [18, 20]], { r: 1 });
    c.sym('U1', 'opamp', [10, 11], 'mx', OPA, '3pin'); // in+ (7,10), in- (7,12), out (13,11)
    c.wire([13, 11], [14, 11], [14, 10], [15, 10]);
    c.wire([7, 12], [7, 14], [18, 14]);
    vert(c, 'VSET', 'vpulse', 4, 10, 20, { v1: 0.2, v2: 0.5, delay: 5e-3, width: 1e-2, period: 2e-2, rise: 1e-5, fall: 1e-5 });
    c.wire([4, 10], [7, 10]);
    c.wire([2, 20], [18, 20]);
    c.gnd([10, 20]);
    c.label('VSRC', [10, 2]);
    c.v('V set', [4, 10]).v('V source', [10, 2]).v('V sense', [18, 14]).i('I load', 'RS');
  });

  def({ slug: 'solenoid-pwm-hold', category: cat, name: 'Solenoid pull-in then PWM hold (OR gate)',
    description: 'U1 ORs a 30 ms pull-in pulse with a 20 kHz, 30 % PWM. The coil gets full current to pull in, then the PWM holds it at about a third of the current, cutting the coil dissipation by almost 90 %. D1 carries the coil current between PWM pulses.',
    sim: { dt: 2e-7, speed: 2e-2, vRange: 12, simulate: { stop: 0.1, maxStep: 1e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 20, { v: 12 });
    c.wire([2, 2], [22, 2]);
    c.add('LS', 'ind', [[22, 2], [22, 6]], { l: 0.05 });
    c.add('RSOL', 'res', [[22, 6], [22, 10]], { r: 24 });
    c.add('D1', 'diode', [[18, 10], [18, 2]], SK, 'schottky');
    c.wire([18, 10], [22, 10]);
    c.sym('M1', 'nmos', [21, 14], 'r', IRLZ44N, 'power'); // d (22,12) g (19,14) s (22,16)
    c.wire([22, 10], [22, 12]); c.wire([22, 16], [22, 20]);
    c.sym('U1', 'or', [13, 14], 'r', { vdd: 10, tpd: 2e-8 }); // in1 (10,13) in2 (10,15) out (16,14)
    c.wire([16, 14], [19, 14]);
    c.add('VPULL', 'vpulse', [[6, 9], [6, 13]], { v1: 0, v2: 10, delay: 5e-3, width: 0.03, period: 0.1, rise: 1e-6, fall: 1e-6 });
    c.wire([6, 9], [8, 9], [8, 13], [10, 13]);
    c.add('VPWM', 'vpulse', [[4, 15], [4, 19]], { v1: 0, v2: 10, width: 1.5e-5, period: 5e-5, rise: 1e-7, fall: 1e-7 });
    c.wire([4, 15], [10, 15]);
    c.gnd([6, 13]);
    c.wire([4, 19], [4, 20]);
    c.wire([2, 20], [22, 20]);
    c.gnd([12, 20]);
    c.label('GATE', [16, 14]).label('DRAIN', [22, 10]);
    c.v('Gate', [16, 14]).v('Drain', [22, 10]).i('I coil', 'LS');
  });

  def({ slug: 'pmos-reverse-polarity', category: cat, name: 'P-MOSFET reverse-polarity protection',
    description: 'M1 sits in the supply line with its body diode pointing forward. With correct polarity the gate is pulled 12 V below the source, the channel shorts the diode and the load sees almost the full supply (I·R_DS(on) drop only). When V1 reverses, the gate is above the source and the body diode blocks: the load stays at 0 V.',
    sim: { dt: 1e-5, speed: 0.5, vRange: 12, simulate: { stop: 4, maxStep: 1e-3 } } }, c => {
    vert(c, 'V1', 'vpwl', 2, 6, 18, { points: [[0, 0], [0.2, 12], [1.8, 12], [2.2, -12], [3.8, -12], [4, 0]] });
    c.wire([2, 6], [6, 6]);
    c.sym('M1', 'pmos', [8, 7], 'u', PCH, 'power'); // d (6,6) s (10,6) g (8,9)
    c.wire([10, 6], [16, 6]);
    c.wire([8, 9], [8, 11]);
    c.add('RG', 'res', [[8, 11], [8, 15]], { r: 100000 });
    c.wire([8, 15], [8, 18]);
    c.wire([8, 11], [12, 11]);
    c.add('DZ', 'diode', [[12, 11], [12, 6]], zener(15, 5), 'zener');
    vert(c, 'RL', 'res', 16, 6, 18, { r: 24 });
    c.wire([2, 18], [16, 18]);
    c.gnd([5, 18]);
    c.label('VLOAD', [16, 6]);
    c.v('V supply', [2, 6]).v('V load', [16, 6]).i('I load', 'RL');
  });
}

/** CK audit: numeric checks (outside reference: gate time constant RG x Cgs = 1.5 us; the follower pair is rated for the 0.3 A peak). */
export const checks = {
  'totem-pole-gate-driver': R => {
    const bad = [], f2 = R.win('D2', 0, 0.3e-6), f1 = R.win('D1', 0, 0.45e-6), f1b = R.win('D1', 1.3e-6, 2e-6), q = R.win('I(Q2.c)', 24.9e-6, 28e-6);
    if (!(f2.min < 0.5)) bad.push(`M2 drain still at ${f2.min.toFixed(2)} V after 0.3 us, expected on within 0.1 us`);
    if (!(f1.min > 11 && f1b.max < 1)) bad.push(`M1 drain should fall at about 1 us (${f1.min.toFixed(1)} V at 0.45 us, ${f1b.max.toFixed(1)} V at 1.3 us)`);
    if (!(Math.abs(q.min) < 0.4)) bad.push(`follower peak ${Math.abs(q.min).toFixed(2)} A, expected 0.3 A (rated for under 3 A)`);
    return bad;
  },
};
