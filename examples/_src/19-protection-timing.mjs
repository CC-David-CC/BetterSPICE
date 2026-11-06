import { vert, horz } from './_h.mjs';
import { IRLZ44N, D1N4148, zener } from './_models.mjs';

// vswitch 'd' at origin O: a (O.x, O.y-2) b (O.x, O.y+2) c+ (O.x-2, O.y-1) c- (O.x-2, O.y+1)
const FAULT = { von: 1, voff: 0, ron: 0.01, roff: 1e9 };

/** Fault switch S across the load at column x, from the rail at y1 to ground at y2 (y2 - y1 >= 8), driven by a vpwl. */
function faultSwitch(c, id, x, y1, y2, points) {
  const o = [x, y1 + 4];
  c.sym(id, 'vswitch', o, 'd', FAULT); // a (x, y1+2) b (x, y1+6) c+ (x-2, y1+3) c- (x-2, y1+5)
  c.wire([x, y1], [x, y1 + 2]); c.wire([x, y1 + 6], [x, y2]);
  c.wire([x - 2, y1 + 3], [x - 3, y1 + 3]);
  c.add('V' + id, 'vpwl', [[x - 3, y1 + 3], [x - 3, y1 + 7]], { points });
  c.wire([x - 2, y1 + 5], [x - 2, y1 + 7]); c.wire([x - 3, y1 + 7], [x - 2, y1 + 7]);
  c.gnd([x - 2, y1 + 7]);
}

export default function (def) {
  // ------------------------------------------------------------------ protection
  let cat = 'Protection';

  def({ slug: 'tvs-surge-clamp', category: cat, name: 'TVS diode clamping a surge on a 24 V line',
    description: 'A 500 V, 8/20 µs-shaped surge (VS) rides on the 24 V supply line through 2 Ω of wiring. D1, an SMBJ24A-class TVS (breakdown ≈ 27 V), stays off at 24 V and clamps the surge to under 45 V at the load while it conducts over 200 A for a few microseconds. Delete D1 to see the full 500 V reach the load.',
    sim: { dt: 1e-8, speed: 2e-5, vRange: 50, simulate: { stop: 1.5e-4, maxStep: 2e-8 } } }, c => {
    c.add('VS', 'vpwl', [[2, 4], [2, 9]], { points: [[0, 0], [2e-5, 0], [2.8e-5, 500], [4e-5, 250], [7e-5, 60], [1.1e-4, 0], [1.5e-4, 0]] });
    c.add('VDC', 'vdc', [[2, 9], [2, 14]], { v: 24 });
    c.wire([2, 14], [2, 18]);
    c.wire([2, 4], [4, 4]);
    horz(c, 'RW', 'res', 4, 4, 10, { r: 2 });
    c.wire([10, 4], [18, 4]);
    vert(c, 'D1', 'diode', 12, 4, 18, { is: 1e-12, n: 1.5, bv: 27, ibv: 1e-3, rs: 0.07, cj0: 5e-10 }, { variant: 'tvs', flip: true });
    vert(c, 'RL', 'res', 18, 4, 18, { r: 24 });
    c.wire([2, 18], [18, 18]);
    c.gnd([8, 18]);
    c.label('VLINE', [2, 4]).label('VLOAD', [18, 4]);
    c.v('Line (source side)', [2, 4]).v('V load', [18, 4]).i('I TVS', 'D1');
  });

  def({ slug: 'reverse-polarity-nmos', category: cat, name: 'Reverse-polarity protection with a low-side NMOS',
    description: 'M1 sits in the ground return with its body diode pointing the right way. Powered correctly, the gate gets the battery voltage through RG and M1 turns fully on (only a few mV lost, unlike a series diode). From 10 to 20 ms the battery is connected backwards: the gate goes negative, M1 stays off, its body diode blocks and the load sees nothing. DZ protects the gate from transients.',
    sim: { dt: 1e-5, speed: 0.02, vRange: 12, simulate: { stop: 0.03, maxStep: 2e-5 } } }, c => {
    vert(c, 'VBAT', 'vpwl', 2, 2, 16, { points: [[0, 12], [0.01, 12], [0.0101, -12], [0.02, -12], [0.0201, 12], [0.03, 12]] });
    c.wire([2, 2], [16, 2]);
    vert(c, 'RL', 'res', 16, 2, 8, { r: 24 });
    c.wire([16, 8], [14, 8]);
    c.sym('M1', 'nmos', [13, 10], 'mx', IRLZ44N, 'power'); // s (14,8) g (11,10) d (14,12)
    c.wire([14, 12], [14, 16]);
    vert(c, 'RG', 'res', 8, 2, 10, { r: 10e3 });
    c.wire([8, 10], [11, 10]);
    c.add('DZ', 'diode', [[10, 6], [10, 10]], zener(15), 'zener');
    c.wire([10, 6], [14, 6], [14, 8]);
    c.wire([2, 16], [14, 16]);
    c.gnd([6, 16]);
    c.label('VBAT', [2, 2]).label('LOADN', [16, 8]).label('GATE', [8, 10]);
    c.v('Battery', [2, 2]).vd('V load', [16, 2], [16, 8]).v('Gate', [8, 10]).i('I load', 'RL');
  });

  def({ slug: 'fuse-blow-on-short', category: cat, name: 'Fast fuse blowing on a short circuit',
    description: 'F1, a 1 A fast-acting fuse, carries the 0.5 A load current indefinitely. At 20 ms S1 shorts the output: about 19 A flows (12 V limited by the 0.5 Ω source resistance and the fuse and switch resistance), the fuse element reaches its melting I²t of 0.7 A²s within about 3 ms and opens for good (W_FUSE_BLOWN in the Console). Click F1 to replace it.',
    sim: { dt: 1e-6, speed: 0.01, vRange: 12, simulate: { stop: 0.04, maxStep: 2e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 14, { v: 12 });
    horz(c, 'RS', 'res', 2, 2, 7, { r: 0.5 });
    horz(c, 'F1', 'fuse', 2, 7, 12, { irated: 1 }, { variant: 'fast' });
    c.wire([12, 2], [22, 2]);
    vert(c, 'RL', 'res', 15, 2, 14, { r: 24 });
    faultSwitch(c, 'S1', 22, 2, 14, [[0, 0], [0.02, 0], [0.0201, 5], [0.04, 5]]);
    c.wire([2, 14], [22, 14]);
    c.gnd([8, 14]);
    c.label('VLOAD', [15, 2]);
    c.v('V load', [15, 2]).i('I fuse', 'F1');
  });

  def({ slug: 'mov-mains-surge', category: cat, name: 'Varistor clamping a mains surge',
    description: 'A 2 kV, 1.2/50 µs-shaped surge (VS) is added to the 230 V mains peak at 5 ms through 10 Ω of line impedance. The MOV (430 V at 1 mA, S14K275 class) is invisible at 325 V peak but conducts tens of amps during the surge, holding the load voltage near 700 V instead of 2.3 kV. The absorbed energy is integrated (W_RATING above its rating).',
    sim: { dt: 1e-7, speed: 2e-3, vRange: 800, simulate: { stop: 0.02, maxStep: 2e-7 } } }, c => {
    c.add('VS', 'vpwl', [[2, 4], [2, 9]], { points: [[0, 0], [0.005, 0], [0.0050012, 2000], [0.00502, 1000], [0.00510, 100], [0.0052, 0], [0.02, 0]] });
    c.add('VAC', 'vsin', [[2, 9], [2, 14]], { amp: 325, freq: 50 });
    c.wire([2, 14], [2, 18]);
    c.wire([2, 4], [4, 4]);
    horz(c, 'RLINE', 'res', 4, 4, 10, { r: 10 });
    c.wire([10, 4], [18, 4]);
    vert(c, 'RV1', 'mov', 12, 4, 18, { v1ma: 430, alpha: 30, c: 1e-9, r_bulk: 0.5, e_max: 70 });
    vert(c, 'RL', 'res', 18, 4, 18, { r: 1000 });
    c.wire([2, 18], [18, 18]);
    c.gnd([8, 18]);
    c.label('VLINE', [2, 4]).label('VLOAD', [18, 4]);
    c.v('Line', [2, 4]).v('V load', [18, 4]).i('I MOV', 'RV1');
  });

  def({ slug: 'scr-crowbar', category: cat, name: 'SCR crowbar overvoltage protection',
    description: 'The supply slowly rises from 5 V towards 8 V (a failed regulator). Above about 6.3 V DZ (5.6 V) conducts, RG2 develops the SCR’s gate voltage and SCR1 fires, shorting the rail. The short current blows F1 within milliseconds, so the 5 V load never sees more than about 6.3 V. An SCR stays on once fired, which is exactly what a crowbar wants.',
    sim: { dt: 1e-6, speed: 0.05, vRange: 8, simulate: { stop: 0.05, maxStep: 5e-6 } } }, c => {
    vert(c, 'VCC', 'vpwl', 2, 2, 18, { points: [[0, 5], [0.005, 5], [0.04, 8], [0.05, 8]] });
    horz(c, 'RS', 'res', 2, 2, 7, { r: 0.2 });
    horz(c, 'F1', 'fuse', 2, 7, 12, { irated: 2 }, { variant: 'fast' });
    c.wire([12, 2], [24, 2]);
    c.add('DZ', 'diode', [[16, 8], [16, 2]], zener(5.6), 'zener');
    vert(c, 'RG2', 'res', 16, 8, 18, { r: 100 });
    c.sym('SCR1', 'scr', [20, 9], 'd', { igt: 2e-4, ih: 5e-3, vgt: 0.7 }); // anode (20,7) cathode (20,11) gate (18,10)
    c.wire([20, 2], [20, 7]);
    c.wire([20, 11], [20, 18]);
    c.wire([16, 10], [18, 10]);
    vert(c, 'RL', 'res', 24, 2, 18, { r: 10 });
    c.wire([2, 18], [24, 18]);
    c.gnd([10, 18]);
    c.label('VRAIL', [24, 2]).label('GATE', [16, 10]);
    c.v('Rail', [24, 2]).v('SCR gate', [16, 10]).i('I fuse', 'F1').i('I SCR', 'SCR1', 'anode');
  });

  // ------------------------------------------------------------------ timing
  cat = 'Timing';

  def({ slug: 'crystal-oscillator-pierce', category: cat, name: '4 MHz crystal oscillator (Pierce) with 74HC04 buffer',
    description: 'Q1 is the classic Pierce amplifier: RB self-biases it, Y1 with C1 and C2 forms the frequency-selective π network, and the circuit settles at the crystal’s 4 MHz (Y1 starts with a small kick, i0, instead of waiting milliseconds for noise to build up). C3 and the R1/R2 divider bias one 74HC04 inverter at mid-supply so it squares the sine into CLK. Logic gates are modelled digitally, so the inverter itself cannot be the linear Pierce amplifier here.',
    sim: { dt: 2e-10, speed: 5e-6, vRange: 5, simulate: { stop: 5e-5, maxStep: 2e-10 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 5 });
    c.wire([2, 2], [19, 2]);
    c.add('RC', 'res', [[12, 2], [12, 5]], { r: 2200 });
    c.wire([12, 5], [12, 6]); c.wire([12, 6], [12, 7]); c.wire([12, 7], [12, 8]); c.wire([12, 8], [12, 9]);
    c.sym('Q1', 'npn', [11, 11], 'r', { is: 6.734e-15, bf: 200, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12 }); // c (12,9) b (9,11) e (12,13)
    c.wire([12, 13], [12, 18]);
    c.sym('Y1', 'xtal', [10, 6], 'r', { freq: 4e6, cl: 16e-12, esr: 60, c0: 3e-12, cm: 7e-15, i0: 2e-3 }, '2pin'); // x1 (8,6) x2 (12,6)
    c.add('RB', 'res', [[8, 8], [12, 8]], { r: 470e3 });
    c.wire([8, 6], [8, 8]); c.wire([8, 8], [8, 11]); c.wire([8, 11], [9, 11]);
    c.wire([8, 11], [6, 11]);
    vert(c, 'C1', 'cap', 6, 11, 18, { c: 33e-12 });
    c.wire([12, 7], [15, 7]);
    vert(c, 'C2', 'cap', 15, 7, 18, { c: 33e-12 });
    horz(c, 'C3', 'cap', 7, 15, 19, { c: 100e-9 }, { lead: false });
    vert(c, 'R1', 'res', 19, 2, 7, { r: 100e3 });
    vert(c, 'R2', 'res', 19, 7, 18, { r: 100e3 });
    c.wire([19, 7], [21, 7]);
    c.sym('U1', 'gate', [24, 7], 'r', { vcc: 5 }, 'inv'); // in (21,7) out (27,7)
    c.wire([27, 7], [29, 7]);
    vert(c, 'RL', 'res', 29, 7, 18, { r: 100e3 });
    c.wire([2, 18], [29, 18]);
    c.gnd([10, 18]);
    c.label('XIN', [8, 11]).label('XOUT', [15, 7]).label('CLK', [29, 7]);
    c.v('XOUT (collector)', [15, 7]).v('XIN (base)', [8, 11]).v('Buffer in', [19, 7]).v('CLK', [29, 7]);
  });

  def({ slug: '555-pwm-dimmer', category: cat, name: '555 PWM LED dimmer',
    description: 'The 555 runs astable at about 1.3 kHz. D1 and D2 steer the charge and discharge currents through the two halves of the pot, so the frequency stays constant while the duty follows the wiper: here 25 % (pos = 0.25). M1 switches the LED string at that duty, so its average current, and brightness, follows the pot. Move the wiper (pos) between 0 and 1.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 12, simulate: { stop: 0.01, maxStep: 2e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 22, { v: 12 });
    c.wire([2, 2], [28, 2]);
    c.sym('U1', 'timer555', [16, 12], 'r', {}); // gnd (15,18) trig (12,10) out (20,12) reset (15,6) ctrl (17,18) thr (12,12) dis (12,14) vcc (17,6)
    c.wire([17, 6], [17, 2]); c.wire([15, 6], [15, 2]);
    c.wire([15, 18], [15, 22]);
    c.wire([17, 18], [17, 19]);
    c.add('CC', 'cap', [[17, 19], [17, 22]], { c: 10e-9 });
    c.wire([12, 10], [11, 10], [11, 12], [12, 12]); // TRIG = THR = timing capacitor
    c.label('TH', [11, 11]);
    // DIS -> pot wiper; R1 from +12 V; charge through D1 (upper half), discharge through D2 (lower half)
    c.sym('RV1', 'pot', [8, 14], 'd', { r: 100e3, pos: 0.25 }); // a (8,12) b (8,16) wiper (10,14)
    c.wire([10, 14], [12, 14]);
    vert(c, 'R1', 'res', 10, 2, 14, { r: 1000 });
    c.add('D1', 'diode', [[8, 12], [4, 12]], D1N4148, 'signal');
    c.add('D2', 'diode', [[4, 16], [8, 16]], D1N4148, 'signal');
    c.wire([4, 12], [4, 16]);
    c.label('TH', [4, 12]);
    vert(c, 'CT', 'cap', 4, 16, 22, { c: 10e-9 });
    // output stage
    horz(c, 'RG', 'res', 12, 20, 24, { r: 100 });
    c.wire([24, 12], [24, 14], [25, 14]);
    c.sym('M1', 'nmos', [27, 14], 'r', IRLZ44N, 'power'); // d (28,12) g (25,14) s (28,16)
    c.add('RLED', 'res', [[28, 2], [28, 5]], { r: 220 });
    c.add('DL1', 'led', [[28, 5], [28, 7]], { color: 'red' });
    c.add('DL2', 'led', [[28, 7], [28, 9]], { color: 'red' });
    c.add('DL3', 'led', [[28, 9], [28, 12]], { color: 'red' });
    c.wire([28, 16], [28, 22]);
    c.wire([2, 22], [28, 22]);
    c.gnd([20, 22]);
    c.label('OUT', [20, 12]);
    c.v('Timing capacitor', [11, 11]).v('555 out', [20, 12]).i('I LEDs', 'RLED');
  });
}
