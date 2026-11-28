import { vert, horz } from './_h.mjs';
import { D1N4148, D1N5819, Q2N3904 } from './_models.mjs';

const FAULT = { von: 1, voff: 0, ron: 0.01, roff: 1e9 };
const SK = { ...D1N5819, is: 3e-5, rs: 0.03, bv: 60 };

/** Switched extra load: vswitch S (rotated 'd') in series with R from the rail (x, y1) down to ground y2 (y2 - y1 >= 12). */
function loadStep(c, id, rid, x, y1, y2, r, points) {
  c.sym(id, 'vswitch', [x, y1 + 4], 'd', FAULT); // a (x, y1+2) b (x, y1+6) c+ (x-2, y1+3) c- (x-2, y1+5)
  c.wire([x, y1], [x, y1 + 2]);
  vert(c, rid, 'res', x, y1 + 6, y2, { r });
  c.wire([x - 2, y1 + 3], [x - 3, y1 + 3]);
  c.add('V' + id, 'vpwl', [[x - 3, y1 + 3], [x - 3, y1 + 7]], { points });
  c.wire([x - 2, y1 + 5], [x - 2, y1 + 7]); c.wire([x - 3, y1 + 7], [x - 2, y1 + 7]);
  c.gnd([x - 2, y1 + 7]);
}

export default function (def) {
  // ------------------------------------------------------------------ timing
  let cat = 'Timing';

  def({ slug: 'cd4060-rc-oscillator-divider', category: cat, name: 'CD4060 RC oscillator and ripple divider',
    description: 'The 4060’s built-in inverters, with RT (10 kΩ), CT (2.2 nF) and RS (100 kΩ), form an RC oscillator of about 1/(2.3·RT·CT) ≈ 20 kHz. The 14-stage ripple counter divides it down. Q4 runs at f/16, Q5 at f/32 and so on: each output has half the frequency of the one before. With a 32.768 kHz crystal instead of the RC, Q14 gives the classic 2 Hz clock tick.',
    sim: { dt: 1e-7, speed: 2e-3, vRange: 5, simulate: { stop: 0.01, maxStep: 5e-7 } } }, c => {
    c.sym('U1', 'logic', [14, 16], 'r', { family: 'cd4000' }, '4060');
    // q12 (17,5) q13 (17,7) q14 (17,9) q6 (17,11) q5 (17,13) q7 (17,15) q4 (17,17) vss (14,31) pho (17,19) phob (17,21) phi (11,15) rst (11,17) q9 (17,23) q8 (17,25) q10 (17,27) vdd (14,1)
    c.label('V5', [14, 1]); c.gnd([14, 31]);
    c.wire([11, 17], [9, 17]); c.gnd([9, 17]);
    horz(c, 'RS', 'res', 15, 5, 11, { r: 100e3 });
    c.label('RCN', [5, 15]);
    horz(c, 'CT', 'cap', 19, 17, 23, { c: 2.2e-9 });   // PHO follows PHI: positive feedback through CT
    horz(c, 'RT', 'res', 21, 17, 23, { r: 10e3 });     // PHOB = /PHI: negative feedback through RT
    c.wire([23, 19], [23, 21]);
    c.label('RCN', [23, 19]);
    for (const [n, y] of [['Q4', 17], ['Q5', 13], ['Q6', 11], ['Q7', 15]]) { c.wire([17, y], [20, y]); c.label(n, [20, y]); }
    for (const [n, y] of [['Q12', 5], ['Q13', 7], ['Q14', 9], ['Q9', 23], ['Q8', 25], ['Q10', 27]]) c.label(n, [17, y]);
    vert(c, 'VCC', 'vdc', 28, 4, 12, { v: 5 });
    c.label('V5', [28, 4]); c.gnd([28, 12]);
    c.v('Oscillator (PHO)', [17, 19]).v('Q4 (f/16)', [20, 17]).v('Q5 (f/32)', [20, 13]).v('Q6 (f/64)', [20, 11]).v('Q7 (f/128)', [20, 15]);
  });

  def({ slug: 'xo-clock-divider-74hc74', category: cat, name: 'Oscillator module divided by a 74HC74',
    description: 'X1, an 8 MHz oscillator module, starts 10 µs after power-up (its start-up time) and outputs a square wave. Both flip-flops of the 74HC74 are wired as toggles (D = /Q): the first divides the clock by 2 (4 MHz on Q1), the second by 4 (2 MHz on Q2). Each output changes on the rising edge of the one before, a few ns later.',
    sim: { dt: 1e-9, speed: 2e-6, vRange: 5, simulate: { stop: 1.4e-5, maxStep: 2e-9 } } }, c => {
    c.sym('X1', 'xo', [8, 8], 'r', { freq: 8e6, startup: 1e-5, tr: 2e-9 }, 'xo'); // en (4,8) gnd (8,12) out (12,8) vdd (8,4)
    c.label('V5', [8, 4]); c.gnd([8, 12]);
    c.wire([4, 8], [3, 8]); c.label('V5', [3, 8]);
    c.sym('U1', 'logic', [22, 12], 'r', { family: 'hc' }, '74');
    // 1nclr (19,5) 1d (19,7) 1clk (19,9) 1npre (19,11) 1q (25,9) 1nq (25,11) gnd (22,23) 2nq (25,13) 2q (25,15) 2npre (19,13) 2clk (19,15) 2d (19,17) 2nclr (19,19) vcc (22,1)
    c.label('V5', [22, 1]); c.gnd([22, 23]);
    c.wire([12, 8], [16, 8], [16, 9], [19, 9]);
    for (const y of [5, 11, 13, 19]) { c.wire([19, y], [17, y]); c.label('V5', [17, y]); }
    c.wire([19, 7], [18, 7]); c.label('NQ1', [18, 7]);
    c.wire([19, 15], [18, 15]); c.label('Q1', [18, 15]);
    c.wire([19, 17], [18, 17]); c.label('NQ2', [18, 17]);
    c.wire([25, 9], [28, 9]); c.label('Q1', [28, 9]);
    c.wire([25, 11], [27, 11]); c.label('NQ1', [27, 11]);
    c.wire([25, 13], [27, 13]); c.label('NQ2', [27, 13]);
    c.wire([25, 15], [28, 15]); c.label('Q2', [28, 15]);
    vert(c, 'VCC', 'vdc', 34, 4, 12, { v: 5 });
    c.label('V5', [34, 4]); c.gnd([34, 12]);
    c.label('CLK8M', [14, 8]);
    c.v('8 MHz', [14, 8]).v('Q1 (4 MHz)', [28, 9]).v('Q2 (2 MHz)', [28, 15]);
  });

  // ------------------------------------------------------------------ power management
  cat = 'Power management';

  def({ slug: 'ams1117-from-usb', category: cat, name: 'AMS1117-3.3 from a USB-C port',
    description: 'VUSB stands for the host at the other end of the cable. The two 5.1 kΩ resistors on CC1/CC2 tell the host this is a sink, so it turns on 5 V VBUS. The AMS1117-3.3 (1.1 V dropout) makes 3.3 V with its 10 µF / 22 µF capacitors. At 5 ms S1 adds a second load (100 mA to 320 mA): the 3.3 V rail steps by only 4 mV (3.298 V to 3.294 V, the model\'s output resistance times 0.22 A) and VUSB is a plain 5 V source, the CC resistors do not gate it.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.01, maxStep: 5e-6 } } }, c => {
    c.sym('J1', 'conn', [6, 10], 'ml', {}, 'usb_c'); // vbus (9,3) gnd (9,5) cc1 (9,7) cc2 (9,9) d+ (9,11) d- (9,13) sbu1 (9,15) sbu2 (9,17) shield (6,20)
    c.gnd([9, 5]);
    horz(c, 'RCC1', 'res', 7, 9, 13, { r: 5100 }); c.gnd([13, 7]);
    horz(c, 'RCC2', 'res', 9, 9, 13, { r: 5100 }); c.gnd([13, 9]);
    c.label('DP', [9, 11]).label('DM', [9, 13]).label('SBU1', [9, 15]).label('SBU2', [9, 17]);
    c.wire([6, 20], [6, 21]); c.gnd([6, 21]);
    c.wire([9, 3], [19, 3]);
    vert(c, 'VUSB', 'vdc', 15, 3, 13, { v: 5 }); c.gnd([15, 13]);
    vert(c, 'CIN', 'cap', 19, 3, 13, { c: 10e-6 }); c.gnd([19, 13]);
    c.wire([19, 3], [21, 3]);
    c.sym('U1', 'ldo', [26, 3], 'r', { vset: 3.3, vdo: 1.1, ilim: 1, iq: 5e-3 }, 'ams1117'); // in (21,3) out (31,3) gnd (26,6)
    c.wire([26, 6], [26, 8]); c.gnd([26, 8]);
    c.wire([31, 3], [42, 3]);
    vert(c, 'COUT', 'cap', 33, 3, 13, { c: 22e-6, esr: 0.05 }); c.gnd([33, 13]);
    vert(c, 'RL1', 'res', 36, 3, 13, { r: 33 }); c.gnd([36, 13]);
    loadStep(c, 'S1', 'RL2', 42, 3, 15, 15, [[0, 0], [0.005, 0], [0.00501, 5], [0.01, 5]]);
    c.gnd([42, 15]);
    c.label('VBUS', [9, 3]).label('V3V3', [31, 3]);
    c.v('VBUS', [9, 3]).v('3.3 V rail', [31, 3]).i('I out', 'U1', 'out');
  });

  def({ slug: 'buck-ic-12v-to-3v3-load-step', category: cat, name: 'Buck converter IC 12 V to 3.3 V with a load step',
    description: 'U1 (an MP1584-class buck with internal switch) regulates FB to 0.8 V, so R1/R2 set 0.8 × (1 + 31.6k/10k) = 3.33 V. D1 catches the inductor current while the switch is off. CBST powers the high-side driver. At 4 ms S1 steps the load from 0.5 A to 0.8 A: V out dips while the inductor current ramps up to the new load, and the regulator brings it back to 3.3 V within about 0.5 ms (3.09 V at the lowest, 0.1 ms after the step). The run starts from the regulated DC state, so the 1 ms soft start of U1 is not visible.',
    sim: { dt: 2e-8, speed: 1e-3, vRange: 12, simulate: { stop: 0.008, maxStep: 5e-8 } } }, c => {
    vert(c, 'VIN', 'vdc', 2, 2, 18, { v: 12 });
    c.wire([2, 2], [9, 2], [9, 9], [11, 9]);
    vert(c, 'CIN', 'cap', 6, 2, 18, { c: 22e-6, esr: 0.01 });
    c.sym('U1', 'buckic', [14, 10], 'r', { vref: 0.8, fsw: 5e5, ilim: 3, ss_time: 1e-3, ripple: 1 }, 'async'); // vin (11,9) sw (17,9) gnd (14,15) fb (17,11) en (11,11) bst (14,5)
    c.wire([11, 11], [9, 11], [9, 9]);
    c.wire([14, 15], [14, 18]);
    c.wire([14, 5], [14, 3]);
    horz(c, 'CBST', 'cap', 3, 14, 20, { c: 100e-9 });
    c.wire([20, 3], [20, 9]);
    c.wire([17, 9], [20, 9]);
    vert(c, 'D1', 'diode', 20, 9, 18, SK, { variant: 'schottky', flip: true });
    horz(c, 'L1', 'ind', 9, 20, 26, { l: 10e-6, dcr: 0.02 });
    c.wire([26, 9], [38, 9]);
    vert(c, 'COUT', 'cap', 26, 9, 18, { c: 47e-6, esr: 0.005 });
    vert(c, 'R1', 'res', 29, 9, 13, { r: 31.6e3, }, { len: 4 });
    vert(c, 'R2', 'res', 29, 13, 18, { r: 10e3 });
    c.label('FB', [29, 13]);
    c.wire([17, 11], [18, 11]); c.label('FB', [18, 11]);
    vert(c, 'RL1', 'res', 32, 9, 18, { r: 6.6 });
    loadStep(c, 'S1', 'RL2', 38, 9, 21, 11, [[0, 0], [0.004, 0], [0.004001, 5], [0.008, 5]]);
    c.wire([2, 18], [32, 18]);
    c.gnd([38, 21]);
    c.gnd([24, 18]);
    c.label('SW', [20, 9]).label('VOUT', [32, 9]);
    c.v('V out', [32, 9]).v('SW', [20, 9]).v('FB', [29, 13]).i('I L1', 'L1');
  });

  def({ slug: 'load-switch-soft-start', category: cat, name: 'Load switch with controlled turn-on',
    description: 'At 2 ms the ON signal turns on U1, a TPS22918-class load switch. Instead of slamming 5 V onto the 100 µF load capacitor (amps of inrush), it ramps V out over its 1 ms rise time, so the inrush is only C·dV/dt = 100 µF × 5 V / 1 ms = 0.5 A on top of the load (0.75 A peak as simulated). When ON goes low at 6 ms V out falls through the 10 Ω load (τ = RL × COUT = 1 ms: 4.99 V to 0.37 V in 2.5 ms). No separate quick-discharge path shows.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.009, maxStep: 5e-6 } } }, c => {
    vert(c, 'VIN', 'vdc', 2, 2, 16, { v: 5 });
    c.wire([2, 2], [7, 2], [7, 7]);
    c.sym('U1', 'loadsw', [10, 8], 'r', { ron: 0.03, t_rise: 1e-3 }, 'loadsw'); // vin (7,7) vout (13,8) on (7,9) gnd (10,13)
    c.wire([7, 9], [5, 9]);
    c.add('VON', 'vpulse', [[5, 9], [5, 13]], { v1: 0, v2: 3.3, delay: 2e-3, rise: 1e-6, fall: 1e-6, width: 4e-3, period: 1 });
    c.wire([5, 13], [5, 16]);
    c.wire([10, 13], [10, 16]);
    c.wire([13, 8], [20, 8]);
    vert(c, 'COUT', 'cap', 16, 8, 16, { c: 100e-6 });
    vert(c, 'RL', 'res', 20, 8, 16, { r: 10 });
    c.wire([2, 16], [20, 16]);
    c.gnd([8, 16]);
    c.label('ON', [5, 9]).label('VOUT', [20, 8]);
    c.v('ON', [5, 9]).v('V out', [20, 8]).i('I in', 'U1', 'vin');
  });

  def({ slug: 'ideal-diode-oring', category: cat, name: 'Ideal-diode OR-ing: adapter and battery',
    description: 'U1 and U2 (LM66100-class ideal diodes) each connect their source to the output while it is the higher one, with only a few mV drop instead of a Schottky’s 0.4 V, and block reverse current. The 12 V adapter powers the load until it is unplugged at 10 ms. The 11.1 V battery takes over at once (U2 turns on, U1 blocks so the battery cannot back-feed the adapter). At 20 ms the adapter returns.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 12, simulate: { stop: 0.03, maxStep: 5e-6 } } }, c => {
    c.add('VAD', 'vpwl', [[2, 5], [2, 9]], { points: [[0, 12], [0.01, 12], [0.0101, 0], [0.02, 0], [0.0201, 12], [0.03, 12]] });
    c.wire([2, 9], [2, 23]);
    c.wire([2, 5], [7, 5]);
    c.sym('U1', 'loadsw', [10, 6], 'r', {}, 'ideal_diode'); // in (7,5) out (13,6) ce (7,7) gnd (10,11)
    c.wire([7, 7], [5, 7], [5, 5]);
    c.gnd([10, 11]);
    c.add('B1', 'battery', [[4, 15], [4, 19]], { v: 11.1, r: 0.05, capacity_ah: 2 });
    c.wire([4, 15], [7, 15]);
    c.wire([4, 19], [4, 23]);
    c.sym('U2', 'loadsw', [10, 16], 'r', {}, 'ideal_diode'); // in (7,15) out (13,16) ce (7,17) gnd (10,21)
    c.wire([7, 17], [5, 17], [5, 15]);
    c.wire([10, 21], [10, 23]);
    c.wire([13, 6], [16, 6]); c.wire([13, 16], [16, 16]); c.wire([16, 6], [16, 16]);
    c.wire([16, 16], [22, 16]);
    vert(c, 'COUT', 'cap', 19, 16, 23, { c: 47e-6 });
    vert(c, 'RL', 'res', 22, 16, 23, { r: 12 });
    c.wire([2, 23], [22, 23]);
    c.gnd([14, 23]);
    c.label('VADAPT', [7, 5]).label('VBAT', [7, 15]).label('VOUT', [22, 16]);
    c.v('Adapter', [7, 5]).v('Battery', [7, 15]).v('V out', [22, 16]).i('I adapter', 'U1', 'in').i('I battery', 'U2', 'in');
  });

  def({ slug: 'ldo-power-good-sequencing', category: cat, name: 'LDO power-good sequencing (3.3 V then 1.8 V)',
    description: 'EN1 turns on U1 at 1 ms. Its 3.3 V output rises (limited by its 0.5 A current limit charging C1) and, once it passes 92 % of 3.3 V, the open-drain PG1 is released and pulled up by RPG1. PG1 is U2’s enable, so the 1.8 V rail starts only after the 3.3 V rail is good (core-after-I/O sequencing). PG2 then reports that both rails are up.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.012, maxStep: 5e-6 } } }, c => {
    vert(c, 'V5', 'vdc', 2, 5, 22, { v: 5 });
    c.wire([2, 5], [7, 5]);
    c.wire([4, 5], [4, 15], [7, 15]);
    c.sym('U1', 'ldo', [10, 6], 'r', { vset: 3.3, vdo: 0.2, ilim: 0.5 }, 'en_pg'); // in (7,5) out (13,5) en (7,7) pg (13,7) gnd (10,10)
    c.wire([7, 7], [6, 7]); c.label('EN1', [6, 7]);
    c.gnd([10, 10]);
    c.wire([13, 5], [20, 5]);
    c.add('RPG1', 'res', [[15, 5], [15, 7]], { r: 10e3 });
    c.wire([13, 7], [15, 7], [17, 7]); c.label('PG1', [17, 7]);
    vert(c, 'RL1', 'res', 20, 5, 11, { r: 33 }); c.gnd([20, 11]);
    c.wire([20, 5], [23, 5]);
    vert(c, 'C1', 'cap', 23, 5, 11, { c: 470e-6 }); c.gnd([23, 11]);
    c.sym('U2', 'ldo', [10, 16], 'r', { vset: 1.8, vdo: 0.2, ilim: 0.5 }, 'en_pg'); // in (7,15) out (13,15) en (7,17) pg (13,17) gnd (10,20)
    c.wire([7, 17], [6, 17]); c.label('PG1', [6, 17]);
    c.gnd([10, 20]);
    c.wire([13, 15], [20, 15]);
    c.add('RPG2', 'res', [[15, 15], [15, 17]], { r: 10e3 });
    c.wire([13, 17], [15, 17], [17, 17]); c.label('PG2', [17, 17]);
    vert(c, 'RL2', 'res', 20, 15, 21, { r: 18 }); c.gnd([20, 21]);
    c.wire([20, 15], [23, 15]);
    vert(c, 'C2', 'cap', 23, 15, 21, { c: 470e-6 }); c.gnd([23, 21]);
    c.gnd([2, 22]);
    vert(c, 'VEN', 'vpulse', 28, 5, 13, { v1: 0, v2: 3.3, delay: 1e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 });
    c.label('EN1', [28, 5]); c.gnd([28, 13]);
    c.label('V3V3', [20, 5]).label('V1V8', [20, 15]);
    c.v('3.3 V rail', [20, 5]).v('1.8 V rail', [20, 15]).v('PG1', [17, 7]).v('PG2', [17, 17]).v('EN1', [28, 5]);
  });

  // ------------------------------------------------------------------ drives, audio, logic
  cat = 'Power and drives';

  def({ slug: 'servo-pwm-sweep', category: cat, name: 'RC servo driven by a 50 Hz PWM',
    description: 'The PWM modulator turns V ctrl into 50 Hz pulses: 0.25 V gives 1 ms (0°), 0.5 V gives 2 ms (180°). V ctrl sweeps from 1 ms to 2 ms and back, and the servo horn follows at its 600 °/s slew rate. Watch the servo’s supply current jump while it moves and drop to its idle current when it arrives.',
    sim: { dt: 1e-5, speed: 0.2, vRange: 5, simulate: { stop: 1.6, maxStep: 2e-5 } } }, c => {
    c.add('VCTRL', 'vpwl', [[4, 8], [4, 12]], { points: [[0, 0.25], [0.2, 0.25], [0.7, 0.5], [1.0, 0.5], [1.2, 0.25], [1.6, 0.25]] });
    c.wire([4, 8], [8, 8]);
    c.wire([4, 12], [4, 16]);
    c.sym('U1', 'pwmgen', [12, 8], 'r', { freq: 50, vramp_lo: 0, vramp_hi: 5, vhi: 5, tr: 1e-6 }); // ctrl (8,8) out (16,8) gnd (12,11)
    c.wire([12, 11], [12, 16]);
    c.wire([16, 8], [20, 8]);
    c.sym('M1', 'servo', [24, 8], 'r', { range: 180, speed: 600, pw_min: 1e-3, pw_max: 2e-3, angle: 0 }, 'analog'); // sig (20,8) vcc (24,4) gnd (24,12)
    c.wire([24, 12], [24, 16]);
    c.wire([24, 4], [24, 2], [30, 2]);
    vert(c, 'VS', 'vdc', 30, 2, 16, { v: 5 });
    c.wire([4, 16], [30, 16]);
    c.gnd([18, 16]);
    c.label('CTRL', [8, 8]).label('SIG', [20, 8]);
    c.v('V ctrl', [8, 8]).v('Servo signal', [20, 8]).i('I servo', 'M1', 'vcc');
  });

  def({ slug: 'stepper-uln2003', category: cat, name: 'Unipolar stepper driven by a ULN2003',
    description: 'Four phase signals energise the windings A1, B1, A2, B2 of a 28BYJ-48-style unipolar stepper one at a time (wave drive, 5 ms per step) through ULN2003 Darlington sinks. The common wire sits at +5 V. The ULN2003’s COM clamp diodes catch each winding’s turn-off spike at about 5.7 V. Watch the phase currents take turns and the outputs flick up to the clamp.',
    sim: { dt: 1e-6, speed: 0.02, vRange: 6, simulate: { stop: 0.06, maxStep: 5e-6 } } }, c => {
    c.sym('U1', 'darr', [14, 14], 'r', {}, 'uln2003');
    // in1..in7 (9, 8..20) gnd (14,24) com (14,4) out7 (19,8) out6 (19,10) out5 (19,12) out4 (19,14) out3 (19,16) out2 (19,18) out1 (19,20)
    c.label('V5', [14, 4]); c.gnd([14, 24]);
    for (const [n, y] of [['PB2', 10], ['PA2', 12], ['PB1', 14], ['PA1', 16]]) { c.wire([9, y], [7, y]); c.label(n, [7, y]); }
    c.wire([9, 8], [6, 8]); c.wire([9, 18], [6, 18]); c.wire([9, 20], [6, 20]);
    c.wire([6, 8], [6, 10]); c.wire([6, 10], [6, 12]); c.wire([6, 12], [6, 14]); c.wire([6, 14], [6, 16]); c.wire([6, 16], [6, 18]); c.wire([6, 18], [6, 20]);
    c.gnd([6, 20]);
    c.label('OUT7', [19, 8]).label('OUT6', [19, 10]).label('OUT1', [19, 20]);
    c.sym('M1', 'stepper', [28, 14], 'r', { r_phase: 50, i_rated: 0.1 }, 'unipolar5'); // com (25,10) a1 (25,12) b1 (25,14) a2 (25,16) b2 (25,18)
    for (const y of [12, 14, 16, 18]) c.wire([19, y], [25, y]);
    c.wire([25, 10], [23, 10]); c.label('V5', [23, 10]);
    const T = 0.02;
    [['PA1', 0], ['PB1', 1], ['PA2', 2], ['PB2', 3]].forEach(([n, k], i) => {
      const x = 34 + 4 * i;
      vert(c, 'V' + n, 'vpulse', x, 4, 12, { v1: 0, v2: 5, delay: k * T / 4, rise: 1e-6, fall: 1e-6, width: T / 4, period: T });
      c.label(n, [x, 4]); c.gnd([x, 12]);
    });
    vert(c, 'VCC', 'vdc', 34, 16, 24, { v: 5 });
    c.label('V5', [34, 16]); c.gnd([34, 24]);
    c.label('A1', [22, 12]).label('B1', [22, 14]).label('A2', [22, 16]).label('B2', [22, 18]);
    c.v('A1', [22, 12]).v('B1', [22, 14]).i('I A1', 'M1', 'a1').i('I B1', 'M1', 'b1').i('I A2', 'M1', 'a2').i('I B2', 'M1', 'b2');
  });

  cat = 'Audio';

  def({ slug: 'lm386-audio-amp', category: cat, name: 'LM386 audio amplifier into an 8 Ω speaker',
    description: 'A 15 mV, 1 kHz signal enters the LM386 through C1. CG (10 µF) across the gain pins raises the gain from 20 to 200, so (measured gain about 180 into the 8 Ω speaker) the speaker swings about ±2.7 V around half the 9 V supply. COUT blocks that DC from the 8 Ω speaker. RZ/CZ (Zobel) keep the amplifier stable. Remove CG to see the gain drop to 20. The AC sweep shows the gain and the COUT low-cut.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 9, simulate: { stop: 0.03, maxStep: 5e-6 } } }, c => {
    c.add('VIN', 'vsin', [[3, 11], [3, 15]], { amp: 0.015, freq: 1000 });
    c.wire([3, 15], [3, 20]);
    horz(c, 'C1', 'cap', 11, 3, 8, { c: 1e-6 });
    c.wire([8, 11], [10, 11]);
    vert(c, 'RIN', 'res', 8, 11, 20, { r: 10e3 });
    c.sym('U1', 'audioamp', [14, 10], 'r', {}, 'lm386'); // gain1 (12,5) in- (10,9) in+ (10,11) gnd (13,15) out (18,10) vs (14,5) byp (15,15) gain8 (16,5)
    c.wire([10, 9], [9, 9], [9, 7]); c.gnd([9, 7]);
    c.wire([12, 5], [12, 3]); c.wire([16, 5], [16, 3]);
    c.add('CG', 'cap', [[12, 3], [16, 3]], { c: 10e-6 });
    c.wire([14, 5], [14, 4]); c.label('V9', [14, 4]);
    c.wire([13, 15], [13, 20]);
    vert(c, 'CBYP', 'cap', 15, 15, 20, { c: 10e-6 });
    horz(c, 'COUT', 'cap', 10, 18, 24, { c: 220e-6 });
    c.wire([18, 10], [18, 13]);
    vert(c, 'RZ', 'res', 18, 13, 16, { r: 10 }, { len: 3 });
    vert(c, 'CZ', 'cap', 18, 16, 20, { c: 47e-9 });
    c.wire([24, 10], [27, 10]);
    vert(c, 'LS1', 'speaker', 27, 10, 20, {});
    vert(c, 'VCC', 'vdc', 31, 4, 20, { v: 9 });
    c.label('V9', [31, 4]);
    c.wire([3, 20], [31, 20]);
    c.gnd([6, 20]);
    c.label('AMPOUT', [18, 10]).label('SPK', [27, 10]);
    c.v('V in', [3, 11]).v('Amplifier out', [18, 10]).v('Speaker', [27, 10]).i('I speaker', 'LS1');
  });

  def({ slug: 'active-buzzer-driver', category: cat, name: 'Active buzzer switched by a transistor',
    description: 'An active buzzer has its own oscillator: it only needs DC. A 5 V logic pin cannot supply its 30 mA, so Q1 switches it from the 12 V rail when BEEP goes high (three 100 ms beeps). D1 protects Q1 from the buzzer coil’s turn-off spike. Watch the buzzer current switch on and off with BEEP.',
    sim: { dt: 1e-5, speed: 0.1, vRange: 12, simulate: { stop: 0.6, maxStep: 5e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 12 });
    c.wire([2, 2], [14, 2]);
    c.add('BZ1', 'buzzer', [[14, 2], [14, 8]], { v_rated: 12, i_rated: 0.03 }, 'active');
    c.add('D1', 'diode', [[11, 8], [11, 2]], D1N4148, 'signal');
    c.wire([11, 8], [14, 8]);
    c.wire([14, 8], [14, 10]);
    c.sym('Q1', 'npn', [13, 12], 'r', Q2N3904); // c (14,10) b (11,12) e (14,14)
    c.wire([14, 14], [14, 18]);
    horz(c, 'RB', 'res', 12, 6, 11, { r: 2200 });
    c.add('VBEEP', 'vpulse', [[6, 12], [6, 16]], { v1: 0, v2: 5, delay: 0.05, rise: 1e-5, fall: 1e-5, width: 0.1, period: 0.2 });
    c.wire([6, 16], [6, 18]);
    c.wire([2, 18], [14, 18]);
    c.gnd([9, 18]);
    c.label('BEEP', [6, 12]).label('BZNEG', [14, 9]);
    c.v('BEEP', [6, 12]).v('Q1 collector', [14, 9]).i('I buzzer', 'BZ1');
  });

  cat = 'Digital and mixed';

  def({ slug: 'cd4017-led-chaser', category: cat, name: 'CD4017 decade counter LED chaser',
    description: 'Each rising clock edge moves the single high output of the CD4017 Johnson counter to the next of Q0–Q9, so the ten LEDs light one after another (a running light) and start again after Q9. CO is high for the first five counts. One shared resistor is enough because only one LED is ever on. Use a 555 astable as the clock on a real board.',
    sim: { dt: 1e-6, speed: 0.05, vRange: 9, simulate: { stop: 0.12, maxStep: 2e-5 } } }, c => {
    c.sym('U1', 'logic', [12, 16], 'r', { family: 'cd4000' }, '4017');
    // q5 (17,6) q1 (17,8) q0 (17,10) q2 (17,12) q6 (17,14) q7 (17,16) q3 (17,18) vss (12,30) q8 (17,20) q4 (17,22) q9 (17,24) co (17,26) clk_inh (7,14) clk (7,16) rst (7,18) vdd (12,2)
    c.label('V9', [12, 2]); c.gnd([12, 30]);
    c.wire([7, 14], [5, 14]); c.wire([7, 18], [5, 18]); c.wire([5, 14], [5, 18]); c.gnd([5, 18]);
    c.label('CLK', [7, 16]);
    const qs = { q5: 6, q1: 8, q0: 10, q2: 12, q6: 14, q7: 16, q3: 18, q8: 20, q4: 22, q9: 24 };
    for (const [q, y] of Object.entries(qs)) {
      c.add('D' + q.slice(1), 'led', [[17, y], [21, y]], { color: 'red' });
      c.wire([21, y], [23, y]);
    }
    for (let y = 6; y < 24; y += 2) c.wire([23, y], [23, y + 2]);
    c.wire([23, 24], [23, 26]);
    vert(c, 'R1', 'res', 23, 26, 30, { r: 680 });
    c.gnd([23, 30]);
    c.wire([17, 26], [19, 26]); c.label('CO', [19, 26]);
    vert(c, 'VCC', 'vdc', 30, 4, 12, { v: 9 });
    c.label('V9', [30, 4]); c.gnd([30, 12]);
    vert(c, 'VCLK', 'vpulse', 34, 4, 12, { v1: 0, v2: 9, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 5e-3, period: 1e-2 });
    c.label('CLK', [34, 4]); c.gnd([34, 12]);
    c.v('Clock', [34, 4]).v('Q0', [17, 10]).v('Q1', [17, 8]).v('Q9', [17, 24]).v('CO', [19, 26]).i('I LED Q0', 'D0');
  });

  cat = 'Electromechanical';

  def({ slug: 'ssr-zero-cross-lamp', category: cat, name: 'Zero-cross solid-state relay switching a mains lamp',
    description: 'A 5 V logic signal drives the SSR’s input LED through R1 at 9 ms, on the falling side of the 230 V half cycle (+100 V, the peak was at 5 ms), but the zero-cross SSR waits for the next zero crossing (10 ms) before its triac turns on, so the 60 W lamp starts without a current spike from the switch. The cold filament still draws an inrush of several times its running current for the first cycles. At 50 ms the input goes low and the triac turns off at the next current zero.',
    sim: { dt: 1e-5, speed: 0.05, vRange: 330, simulate: { stop: 0.08, maxStep: 2e-5 } } }, c => {
    c.add('VCTRL', 'vpulse', [[2, 7], [2, 11]], { v1: 0, v2: 5, delay: 9e-3, rise: 1e-6, fall: 1e-6, width: 0.041, period: 1 });
    horz(c, 'R1', 'res', 7, 2, 7, { r: 330 });
    c.sym('K1', 'ssr', [10, 8], 'r', { if_on: 5e-3, imax: 5 }, 'ac'); // in+ (7,7) in- (7,9) out1 (13,7) out2 (13,9)
    c.wire([7, 9], [7, 11], [2, 11]);
    c.gnd([5, 11]);
    c.wire([13, 7], [16, 7], [16, 3]);
    horz(c, 'LP1', 'lamp', 3, 16, 22, { v_rated: 230, p_rated: 60 }, { variant: 'lamp' });
    c.wire([22, 3], [22, 7]);
    c.add('VAC', 'vsin', [[22, 7], [22, 13]], { amp: 325, freq: 50 });
    c.wire([22, 13], [13, 13], [13, 9]);
    c.gnd([17, 13]);
    c.label('CTRL', [2, 7]).label('LAMPN', [16, 7]);
    c.v('Control', [2, 7]).v('Mains', [22, 7]).i('I lamp', 'LP1');
  });

  def({ slug: 'rotary-encoder-direction', category: cat, name: 'Rotary encoder with a direction flip-flop',
    description: 'The encoder turns continuously at 60 rpm (parameter rpm), opening and closing its A and B contacts to the common pin 90° apart. RA/RB pull them up to 5 V. A D flip-flop samples A on every rising edge of B: turning clockwise A leads, so DIR stays high. Set rpm to −60 to turn the other way and DIR goes low. Count the B edges for position.',
    sim: { dt: 1e-5, speed: 0.1, vRange: 5, simulate: { stop: 0.3, maxStep: 5e-5 } } }, c => {
    c.sym('SW1', 'encoder', [6, 10], 'l', { ppr: 20, rpm: 60 }, '3pin'); // b (9,8) c (9,10) a (9,12)
    c.wire([9, 10], [11, 10], [11, 11]); c.gnd([11, 11]);
    c.wire([9, 8], [14, 8]);
    c.wire([9, 12], [9, 14], [17, 14]);
    vert(c, 'RA', 'res', 14, 2, 8, { r: 10e3 });
    vert(c, 'RB', 'res', 17, 2, 14, { r: 10e3 });
    c.wire([14, 2], [17, 2]); c.label('V5', [14, 2]);
    c.wire([22, 9], [21, 9]); c.label('A', [21, 9]);
    c.wire([22, 11], [21, 11]); c.label('B', [21, 11]);
    c.sym('U1', 'dff', [25, 10], 'r', { vdd: 5 }); // d (22,9) clk (22,11) q (28,9) qn (28,11)
    c.wire([28, 9], [30, 9]); c.label('DIR', [30, 9]);
    c.label('NDIR', [28, 11]);
    vert(c, 'VCC', 'vdc', 34, 2, 10, { v: 5 });
    c.label('V5', [34, 2]); c.gnd([34, 10]);
    c.label('B', [14, 8]).label('A', [17, 14]);
    c.v('A', [17, 14]).v('B', [14, 8]).v('DIR', [30, 9]);
  });

  cat = 'Interface';

  def({ slug: 'analog-switch-4066-gate', category: cat, name: '4066 analog switch gating a signal',
    description: 'One switch of a CD4066 passes the 1 kHz sine (2.5 V ± 2 V) from Y0 to Z0 while its control C0 is high and opens while C0 is low, chopping the signal into 2.5 ms bursts at 200 Hz. In the on-state the about 100 Ω switch and the 10 kΩ load form a divider, so V out is about 1 % smaller than V in. The other three switches are off (control tied low).',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5, simulate: { stop: 0.012, maxStep: 5e-6 } } }, c => {
    c.sym('U1', 'amux', [14, 12], 'r', { ron: 100, family: 'cd4000' }, 'spst_quad');
    // y0 (8,9) z0 (20,9) c0 (10,19) y1 (8,11) z1 (20,11) c1 (12,19) y2 (8,13) z2 (20,13) c2 (14,19) y3 (8,15) z3 (20,15) c3 (16,19) vdd (14,5) vss (18,19)
    c.label('V5', [14, 5]);
    for (const x of [12, 14, 16, 18]) c.wire([x, 19], [x, 21]);
    c.wire([12, 21], [14, 21]); c.wire([14, 21], [16, 21]); c.wire([16, 21], [18, 21]); c.gnd([18, 21]);
    c.wire([10, 19], [10, 23]); c.label('GATE', [10, 23]);
    for (const [n, x, y] of [['Y1', 8, 11], ['Y2', 8, 13], ['Y3', 8, 15], ['Z1', 20, 11], ['Z2', 20, 13], ['Z3', 20, 15]]) c.label(n, [x, y]);
    c.wire([8, 9], [4, 9]);
    c.add('VIN', 'vsin', [[4, 9], [4, 13]], { amp: 2, freq: 1000, offset: 2.5 });
    c.gnd([4, 13]);
    c.wire([20, 9], [24, 9]);
    vert(c, 'RL', 'res', 24, 9, 15, { r: 10e3 }); c.gnd([24, 15]);
    vert(c, 'VCC', 'vdc', 30, 3, 11, { v: 5 });
    c.label('V5', [30, 3]); c.gnd([30, 11]);
    vert(c, 'VG', 'vpulse', 34, 3, 11, { v1: 0, v2: 5, rise: 1e-7, fall: 1e-7, width: 2.5e-3, period: 5e-3 });
    c.label('GATE', [34, 3]); c.gnd([34, 11]);
    c.v('V in', [4, 9]).v('V out', [24, 9]).v('Gate', [34, 3]);
  });
}
