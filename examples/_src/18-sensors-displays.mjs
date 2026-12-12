import { vert, horz } from './_h.mjs';

const LM393 = { hyst: 0.05, tpd: 1e-6 };
const OA = { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.05, rout: 50 };

export default function (def) {
  // ------------------------------------------------------------------ sensors
  let cat = 'Sensors';

  def({ slug: 'hall-switch-and-linear', category: cat, name: 'Hall switch and linear Hall sensor',
    description: 'Both sensors see a 15 mT magnet (parameter b). U1, a unipolar Hall switch, turns on above its 10 mT operate point: its open-drain output pulls OUT low and the LED lights. It only releases below 7 mT. U2, a linear sensor (14 mV/mT), outputs 2.5 V + 0.21 V = 2.71 V. Change b on both parts to move the magnet.',
    sim: { dt: 1e-5, speed: 0.01, vRange: 5, simulate: { stop: 0.01, maxStep: 1e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 16, { v: 5 });
    c.wire([2, 2], [30, 2]);
    c.label('V5', [2, 2]);
    c.sym('U1', 'hall', [10, 8], 'r', { b: 15, bop: 10, brp: 7 }, 'switch'); // vcc (10,4) gnd (10,12) out (14,8)
    c.wire([10, 4], [10, 2]); c.wire([10, 12], [10, 16]);
    vert(c, 'RPU', 'res', 14, 2, 8, { r: 10e3 });
    c.wire([14, 8], [18, 8]);
    vert(c, 'RL', 'res', 21, 2, 7, { r: 1000 });
    vert(c, 'D1', 'led', 21, 7, 12, { color: 'red' });
    c.wire([21, 12], [18, 12], [18, 8]);
    c.sym('U2', 'hall', [30, 8], 'r', { b: 15, sens: 14 }, 'linear'); // vcc (30,4) gnd (30,12) out (34,8)
    c.wire([30, 4], [30, 2]); c.wire([30, 12], [30, 16]);
    c.wire([34, 8], [37, 8]);
    vert(c, 'RLD', 'res', 37, 8, 16, { r: 100e3 });
    c.wire([2, 16], [37, 16]);
    c.gnd([24, 16]);
    c.label('OUT', [18, 8]).label('VLIN', [37, 8]);
    c.v('Switch out', [18, 8]).v('Linear out', [37, 8]).i('I LED', 'D1');
  });

  def({ slug: 'ldr-night-light', category: cat, name: 'LDR night light',
    description: 'The LDR (15 kΩ at 10 lux, γ 0.7) and R1 divide 5 V. At night (lux = 2) the LDR is about 44 kΩ (46 kΩ from the power law, less the 1 MΩ dark resistance in parallel) and V light falls to 0.92 V, below the 2 V reference, so the comparator output goes high and the LED turns on. Set the LDR’s lux to 100 (daylight, about 3 kΩ): V light rises to 3.8 V and the light goes off.',
    sim: { dt: 1e-5, speed: 0.01, vRange: 5, simulate: { stop: 0.05, maxStep: 5e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 4, 22, { v: 5 });
    c.label('V5', [2, 4]);
    c.wire([2, 4], [8, 4]);
    vert(c, 'LDR1', 'ldr', 8, 4, 11, { r10: 15e3, gamma: 0.7, r_dark: 1e6, lux: 2 });
    vert(c, 'R1', 'res', 8, 11, 22, { r: 10e3 });
    vert(c, 'R2', 'res', 5, 4, 13, { r: 15e3 });
    vert(c, 'R3', 'res', 5, 13, 22, { r: 10e3 });
    c.label('VREF', [5, 13]);
    c.sym('U1', 'comparator', [15, 12], 'r', LM393); // in+ (12,13) in- (12,11) out (18,12) v+ (15,10) v- (15,14)
    c.wire([8, 11], [12, 11]);
    c.wire([12, 13], [11, 13]); c.label('VREF', [11, 13]);
    c.wire([15, 10], [15, 8]); c.label('V5', [15, 8]);
    c.wire([15, 14], [15, 16]); c.gnd([15, 16]);
    horz(c, 'R4', 'res', 12, 18, 24, { r: 330 });
    vert(c, 'D1', 'led', 24, 12, 22, { color: 'yellow' });
    c.wire([2, 22], [24, 22]);
    c.gnd([12, 22]);
    c.label('LIGHT', [8, 11]);
    c.v('V light', [8, 11]).v('Comparator out', [18, 12]).i('I lamp LED', 'D1');
  });

  def({ slug: 'thermocouple-k-amplifier', category: cat, name: 'Type K thermocouple with ×101 amplifier',
    description: 'TC1 is a type K thermocouple with its hot junction at 200 °C and the cold (reference) junction at 25 °C: it produces about 41 µV/K × 175 K ≈ 7.1 mV. The non-inverting amplifier (1 + 100 k / 1 k = 101) turns that into about 0.72 V. Change t_hot to see 41 mV per 10 °C at the output. A real design adds cold-junction compensation for t_cold.',
    sim: { dt: 1e-5, speed: 0.01, vRange: 5, simulate: { stop: 0.01, maxStep: 1e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 5 });
    c.label('V5', [2, 2]);
    c.add('TC1', 'tcouple', [[8, 10], [8, 14]], { t_hot: 200, t_cold: 25, r: 10 }, 'K');
    c.wire([8, 14], [8, 18]);
    c.sym('U1', 'opamp', [16, 9], 'r', OA, '5pin'); // in- (13,8) top, in+ (13,10), out (19,9), v+ (16,7) top, v- (16,11)
    c.wire([8, 10], [13, 10]);
    c.wire([16, 7], [16, 6]); c.label('V5', [16, 6]);
    c.wire([16, 11], [16, 12]); c.gnd([16, 12]);
    // the gain network over the top: RF from OUT to the - input, RG from there to ground
    c.wire([13, 8], [13, 3]);
    horz(c, 'RF', 'res', 3, 13, 21, { r: 100e3 });
    c.add('RG', 'res', [[11, 3], [7, 3]], { r: 1000 });
    c.wire([13, 3], [11, 3]);
    c.gnd([7, 3]);
    c.wire([19, 9], [21, 9], [21, 3]);
    c.wire([21, 9], [24, 9]);
    vert(c, 'RL', 'res', 24, 9, 18, { r: 10e3 });
    c.wire([2, 18], [24, 18]);
    c.gnd([5, 18]);
    c.label('VTC', [8, 10]).label('VOUT', [24, 9]);
    c.v('Thermocouple', [8, 10]).v('V out', [24, 9]);
  });

  def({ slug: 'slot-interrupter-schmitt', category: cat, name: 'Slotted photo-interrupter with Schmitt trigger',
    description: 'The IR LED of the slotted interrupter U1 shines across the gap onto its phototransistor, which pulls the collector low (CTR 20 %). The Schmitt inverter U2 turns that into a clean high on OUT. Click U1 or set blocked = 1 to put a vane in the slot: the phototransistor turns off, the collector rises through RC and OUT goes low, as in a shaft encoder or paper sensor.',
    sim: { dt: 1e-6, speed: 1e-3, vRange: 5, simulate: { stop: 1e-3, maxStep: 2e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 16, { v: 5 });
    c.wire([2, 2], [16, 2]);
    c.label('V5', [2, 2]);
    vert(c, 'RF', 'res', 7, 2, 7, { r: 220 });
    c.sym('U1', 'opto', [10, 8], 'r', { ctr: 0.2, vf: 1.2, blocked: 0 }, 'slot'); // anode (7,7) cathode (7,9) collector (13,7) emitter (13,9)
    c.wire([7, 9], [7, 16]);
    c.wire([13, 9], [13, 16]);
    c.wire([13, 7], [16, 7]);
    vert(c, 'RC', 'res', 16, 2, 7, { r: 10e3 });
    c.wire([16, 7], [18, 7]);
    c.sym('U2', 'gate', [21, 7], 'r', { vcc: 5 }, 'inv_st'); // in (18,7) out (24,7)
    c.wire([24, 7], [27, 7]);
    vert(c, 'RL', 'res', 27, 7, 16, { r: 100e3 });
    c.wire([2, 16], [27, 16]);
    c.gnd([20, 16]);
    c.label('COLL', [16, 7]).label('OUT', [27, 7]);
    c.v('Collector', [16, 7]).v('OUT', [27, 7]).i('I IR LED', 'RF');
  });

  // ------------------------------------------------------------------ displays
  cat = 'Displays';

  def({ slug: 'seven-segment-counter', category: cat, name: '7-segment decade counter (74HC161 + 4511)',
    description: 'A 100 Hz clock steps the 74HC161. The NAND loads 0 when the count reaches 9 (QA and QD high), so it counts 0–9. The CD4511 decodes the BCD code into segments a–g and drives the common-cathode display through 330 Ω resistors. Watch QA–QD count in the logic analyzer and the display digit change every 10 ms.',
    sim: { dt: 1e-6, speed: 0.02, vRange: 5, simulate: { stop: 0.12, maxStep: 2e-5 } } }, c => {
    c.sym('U1', 'logic', [10, 16], 'r', { family: 'hc' }, '161');
    // nclr (5,8) clk (5,10) a..d (5,12..18) enp (5,20) nload (5,22) ent (5,24) gnd (10,28) vcc (10,4) qd (15,12) qc (15,14) qb (15,16) qa (15,18) rco (15,20)
    c.wire([5, 8], [4, 8]); c.label('V5', [4, 8]);
    c.wire([5, 10], [4, 10]); c.label('CLK', [4, 10]);
    for (const y of [12, 14, 16, 18]) c.wire([5, y], [3, y]);
    c.wire([3, 12], [3, 14]); c.wire([3, 14], [3, 16]); c.wire([3, 16], [3, 18]);
    c.gnd([3, 18]);
    c.wire([5, 20], [4, 20]); c.label('V5', [4, 20]);
    c.wire([5, 22], [4, 22]); c.label('NLOAD', [4, 22]);
    c.wire([5, 24], [4, 24]); c.label('V5', [4, 24]);
    c.label('V5', [10, 4]); c.gnd([10, 28]);
    for (const [n, y] of [['QD', 12], ['QC', 14], ['QB', 16], ['QA', 18]]) { c.wire([15, y], [17, y]); c.label(n, [17, y]); }
    c.label('RCO', [15, 20]);
    // decade reset: NLOAD = NAND(QA, QD)
    c.sym('U2', 'gate', [10, 33], 'r', { vcc: 5 }, 'nand2'); // in1 (7,32) in2 (7,34) out (13,33)
    c.wire([7, 32], [6, 32]); c.label('QA', [6, 32]);
    c.wire([7, 34], [6, 34]); c.label('QD', [6, 34]);
    c.wire([13, 33], [15, 33]); c.label('NLOAD', [15, 33]);
    // BCD to 7-segment decoder
    c.sym('U3', 'logic', [28, 16], 'r', { family: 'cd4000' }, '4511');
    // b (24,10) c (24,12) nlt (24,14) nbl (24,16) le (24,18) d (24,20) a (24,22) vss (28,26) e..f (32, 10..22) vdd (28,6)
    for (const [n, y] of [['QB', 10], ['QC', 12], ['QD', 20], ['QA', 22]]) { c.wire([24, y], [22, y]); c.label(n, [22, y]); }
    c.wire([24, 14], [22, 14]); c.wire([24, 16], [22, 16]); c.wire([22, 14], [22, 16]);
    c.wire([22, 14], [21, 14]); c.label('V5', [21, 14]);
    c.wire([24, 18], [23, 18]); c.label('LE', [23, 18]);
    c.label('V5', [28, 6]); c.gnd([28, 26]);
    const segOut = { e: 10, d: 12, c: 14, b: 16, a: 18, g: 20, f: 22 };
    for (const [s, y] of Object.entries(segOut)) {
      c.add('R' + s.toUpperCase(), 'res', [[32, y], [36, y]], { r: 330 });
      c.wire([36, y], [37, y]); c.label('S' + s.toUpperCase(), [37, y]);
    }
    c.sym('U4', 'seg7', [46, 16], 'r', { vf: 2, color: 'red' }, 'cc'); // a..g, dp (43, 9..23) com (49,16)
    'abcdefg'.split('').forEach((s, k) => { c.wire([43, 9 + 2 * k], [41, 9 + 2 * k]); c.label('S' + s.toUpperCase(), [41, 9 + 2 * k]); });
    c.label('DP', [43, 23]);
    c.wire([49, 16], [49, 18]); c.gnd([49, 18]);
    // supplies and clock
    vert(c, 'VCC', 'vdc', 54, 4, 12, { v: 5 });
    c.label('V5', [54, 4]); c.gnd([54, 12]);
    vert(c, 'VCLK', 'vpulse', 54, 16, 24, { v1: 0, v2: 5, delay: 5e-3, rise: 1e-7, fall: 1e-7, width: 5e-3, period: 1e-2 });
    c.label('CLK', [54, 16]); c.gnd([54, 24]);
    c.gnd([23, 18]);
    c.v('QA', [17, 18]).v('QB', [17, 16]).v('QC', [17, 14]).v('QD', [17, 12]).v('Segment a', [37, 18]).v('Clock', [54, 16]);
  });

  def({ slug: '595-shift-register-led-bar', category: cat, name: '74HC595 shift register walking an LED bar',
    description: 'A single 1 on SER is clocked into the 74HC595 and shifted one place on every rising clock edge (1 kHz). RCLK is tied to SRCLK, so the output latch shows the shift register one clock late. The lit LED walks down the 8-segment bar and starts again every 8 ms. Change the SER pulse width to shift in two or more ones.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5, simulate: { stop: 0.02, maxStep: 2e-5 } } }, c => {
    c.sym('U1', 'logic', [12, 14], 'r', { family: 'hc' }, '595');
    // nsrclr (7,10) srclk (7,12) rclk (7,14) noe (7,16) ser (7,18) qb..qh (17, 6..18) qh' (17,20) qa (17,22) gnd (12,26) vcc (12,2)
    c.wire([7, 10], [5, 10]); c.label('V5', [5, 10]);
    c.wire([7, 12], [5, 12]); c.label('CLK', [5, 12]);
    c.wire([7, 14], [5, 14]); c.label('CLK', [5, 14]);
    c.wire([7, 16], [5, 16]); c.gnd([5, 16]);
    c.wire([7, 18], [5, 18]); c.label('SER', [5, 18]);
    c.label('V5', [12, 2]); c.gnd([12, 26]);
    c.sym('U2', 'led_bar', [28, 11], 'r', { vf: 2, color: 'green' }, '8'); // a1..a8 (26, 4..18) k1..k8 (30, 4..18)
    for (let k = 1; k < 8; k++) horz(c, 'R' + (k + 1), 'res', 4 + 2 * k, 17, 26, { r: 470 });
    c.label('QH_', [17, 20]);
    c.wire([17, 22], [19, 22]); c.label('Q0', [19, 22]);
    c.label('Q0', [19, 4]);
    horz(c, 'R1', 'res', 4, 19, 26, { r: 470 });
    for (let k = 0; k < 8; k++) c.wire([30, 4 + 2 * k], [32, 4 + 2 * k]);
    for (let k = 0; k < 7; k++) c.wire([32, 4 + 2 * k], [32, 6 + 2 * k]);
    c.wire([32, 18], [32, 20]); c.gnd([32, 20]);
    vert(c, 'VCC', 'vdc', 38, 4, 12, { v: 5 });
    c.label('V5', [38, 4]); c.gnd([38, 12]);
    vert(c, 'VCLK', 'vpulse', 42, 4, 12, { v1: 0, v2: 5, delay: 5e-4, rise: 1e-7, fall: 1e-7, width: 5e-4, period: 1e-3 });
    c.label('CLK', [42, 4]); c.gnd([42, 12]);
    vert(c, 'VSER', 'vpulse', 46, 4, 12, { v1: 0, v2: 5, delay: 2e-4, rise: 1e-7, fall: 1e-7, width: 1e-3, period: 8e-3 });
    c.label('SER', [46, 4]); c.gnd([46, 12]);
    c.v('SER', [46, 4]).v('Clock', [42, 4]).v('QA', [19, 22]).v('QD', [17, 10]).v('QH', [17, 18]).i('I LED 1', 'R1');
  });

  def({ slug: 'rgb-led-pwm-mixing', category: cat, name: 'RGB LED colour mixing with PWM',
    description: 'Three 1 kHz PWM signals drive the red, green and blue dies of a common-cathode RGB LED at 80 %, 30 % and 10 % duty: the eye averages them to orange. Each die has its own resistor because the forward voltages differ (red about 2 V, green and blue about 3 V). Change a source’s width to mix another colour. I R / I G / I B show each die’s current pulses.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5, simulate: { stop: 5e-3, maxStep: 5e-6 } } }, c => {
    c.add('VR', 'vpulse', [[4, 8], [4, 12]], { v1: 0, v2: 5, rise: 1e-7, fall: 1e-7, width: 8e-4, period: 1e-3 });
    c.add('VG', 'vpulse', [[8, 10], [8, 14]], { v1: 0, v2: 5, rise: 1e-7, fall: 1e-7, width: 3e-4, period: 1e-3 });
    c.add('VB', 'vpulse', [[12, 12], [12, 16]], { v1: 0, v2: 5, rise: 1e-7, fall: 1e-7, width: 1e-4, period: 1e-3 });
    horz(c, 'RR', 'res', 8, 4, 18, { r: 150 });
    horz(c, 'RG', 'res', 10, 8, 18, { r: 100 });
    horz(c, 'RB', 'res', 12, 12, 18, { r: 100 });
    c.sym('D1', 'led_rgb', [20, 10], 'r', {}, 'cc'); // r (18,8) g (18,10) b (18,12) com (22,10)
    c.wire([4, 12], [4, 18]); c.wire([8, 14], [8, 18]); c.wire([12, 16], [12, 18]);
    c.wire([22, 10], [22, 18]);
    c.wire([4, 18], [22, 18]);
    c.gnd([16, 18]);
    c.label('PWM_R', [4, 8]).label('PWM_G', [8, 10]).label('PWM_B', [12, 12]);
    c.v('PWM red', [4, 8]).i('I R', 'RR').i('I G', 'RG').i('I B', 'RB');
  });
}
