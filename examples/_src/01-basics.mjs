import { vert, horz } from './_h.mjs';

export default function (def) {
  const cat = 'Basics';

  def({ slug: 'voltage-divider', category: cat, name: 'Voltage divider with load',
    description: 'R1 and R2 halve 10 V. The 10 kΩ load RL pulls VOUT down to 3.3 V. Change RL or make R1 and R2 smaller to see how a stiff divider holds its voltage.',
    sim: { dt: 1e-5, speed: 1e-3, vRange: 10, simulate: { stop: 1e-3, maxStep: 1e-5 } } }, c => {
    c.wire([4, 2], [10, 2]); c.wire([4, 14], [16, 14]);
    vert(c, 'V1', 'vdc', 4, 2, 14, { v: 10 });
    c.add('R1', 'res', [[10, 2], [10, 6]], { r: 10000 });
    c.add('R2', 'res', [[10, 10], [10, 14]], { r: 10000 });
    c.wire([10, 6], [10, 8], [10, 10]);
    c.wire([10, 8], [16, 8]);
    vert(c, 'RL', 'res', 16, 8, 14, { r: 10000 });
    c.gnd([7, 14]);
    c.label('VOUT', [16, 8]);
    c.v('V out', [16, 8]).i('I R1', 'R1').i('I load', 'RL');
  });

  def({ slug: 'rc-charge', category: cat, name: 'RC charge and discharge',
    description: 'A 0/5 V square wave charges C1 through R1 (τ = R·C = 1 ms). Watch V C1 reach 63 % after one τ and the current spike at every edge.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.02, maxStep: 1e-5 } } }, c => {
    c.wire([4, 10], [16, 10]);
    vert(c, 'V1', 'vpulse', 4, 2, 10, { v1: 0, v2: 5, width: 5e-3, period: 1e-2, rise: 1e-6, fall: 1e-6 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 14, { r: 1000 });
    c.wire([14, 2], [16, 2]);
    vert(c, 'C1', 'cap', 16, 2, 10, { c: 1e-6 });
    c.gnd([10, 10]);
    c.v('V in', [4, 2]).v('V C1', [16, 2]).i('I C1', 'C1');
  });

  def({ slug: 'rl-step', category: cat, name: 'RL current rise',
    description: 'A 10 V step drives L1 through R1. The current rises to V/R = 100 mA with τ = L/R = 1 ms, and the inductor voltage swings negative when the source switches off.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 10, simulate: { stop: 0.02, maxStep: 1e-5 } } }, c => {
    c.wire([4, 10], [16, 10]);
    vert(c, 'V1', 'vpulse', 4, 2, 10, { v1: 0, v2: 10, width: 5e-3, period: 1e-2, rise: 1e-6, fall: 1e-6 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 14, { r: 100 });
    c.wire([14, 2], [16, 2]);
    vert(c, 'L1', 'ind', 16, 2, 10, { l: 0.1 });
    c.gnd([10, 10]);
    c.v('V L1', [16, 2]).i('I L1', 'L1');
  });

  def({ slug: 'rlc-series-resonance', category: cat, name: 'RLC series resonance',
    description: 'A 1 V sine at 5.03 kHz drives a series RLC tuned to f0 = 1/(2π√LC) = 5.03 kHz. At resonance the capacitor voltage is Q = √(L/C)/R ≈ 10 times the input. Detune V1 to see it collapse.',
    sim: { dt: 2e-7, speed: 1e-4, vRange: 12, simulate: { stop: 5e-3, maxStep: 1e-6 } } }, c => {
    c.wire([4, 10], [24, 10]);
    vert(c, 'V1', 'vsin', 4, 2, 10, { amp: 1, freq: 5033 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 12, { r: 33 });
    horz(c, 'L1', 'ind', 2, 12, 18, { l: 10e-3 });
    c.wire([18, 2], [24, 2]);
    vert(c, 'C1', 'cap', 24, 2, 10, { c: 100e-9 });
    c.gnd([14, 10]);
    c.label('VC', [24, 2]);
    c.v('V in', [4, 2]).v('V C1', [24, 2]).i('I loop', 'R1');
  });

  def({ slug: 'lc-tank', category: cat, name: 'LC tank ringing',
    description: 'C1 starts charged to 5 V (ic) and trades its energy with L1 at f = 1/(2π√LC) ≈ 5 kHz. R1, the coil resistance, makes the ringing decay. Raise R1 to damp it faster.',
    sim: { dt: 2e-7, speed: 2e-4, vRange: 5, simulate: { stop: 5e-3, maxStep: 1e-6 } } }, c => {
    c.wire([6, 10], [18, 10]);
    c.wire([6, 2], [18, 2]);
    vert(c, 'C1', 'cap', 6, 2, 10, { c: 1e-6, ic: 5 });
    c.add('L1', 'ind', [[18, 2], [18, 6]], { l: 1e-3 });
    c.add('R1', 'res', [[18, 6], [18, 10]], { r: 1 });
    c.gnd([12, 10]);
    c.v('V tank', [6, 2]).i('I L1', 'L1');
  });

  def({ slug: 'led-current-limit', category: cat, name: 'LED with series resistor',
    description: 'R1 sets the LED current to (5 V − V_F) / R1 ≈ 14 mA. Change the source voltage or R1 and watch the LED brightness and current follow.',
    sim: { dt: 1e-5, speed: 1e-3, vRange: 5 } }, c => {
    c.wire([4, 10], [14, 10]);
    vert(c, 'V1', 'vdc', 4, 2, 10, { v: 5 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 14, { r: 220 });
    vert(c, 'D1', 'led', 14, 2, 10, { color: 'red' });
    c.gnd([9, 10]);
    c.v('V LED', [14, 2]).i('I LED', 'D1');
  });

  def({ slug: 'superposition', category: cat, name: 'Two sources, superposition',
    description: 'A 10 V source and a 1 mA current source both feed the middle node. V mid is the sum of each source acting alone: 5 V from V1 plus 2.5 V from I1 = 7.5 V.',
    sim: { dt: 1e-5, speed: 1e-3, vRange: 10 } }, c => {
    c.wire([4, 12], [20, 12]);
    vert(c, 'V1', 'vdc', 4, 2, 12, { v: 10 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 12, { r: 5000 });
    vert(c, 'R2', 'res', 12, 2, 12, { r: 5000 });
    c.wire([12, 2], [14, 2]);
    horz(c, 'R3', 'res', 2, 14, 20, { r: 1000 });
    vert(c, 'I1', 'idc', 20, 2, 12, { i: 1e-3 });
    c.gnd([16, 12]);
    c.v('V mid', [12, 2]).i('I R2', 'R2');
  });

  def({ slug: 'potentiometer-dimmer', category: cat, name: 'Potentiometer as adjustable divider',
    description: 'The wiper of P1 picks any voltage between 0 and 9 V. There is no transistor: the LED is fed through R1 straight from the wiper (pos 0 is the 9 V end, pos 1 the ground end, at the default pos 0.7 the wiper is 2.1 V and the LED gets 0.3 mA). Change P1 pos from 0 to 1 and watch the LED current.',
    sim: { dt: 1e-5, speed: 1e-3, vRange: 9 } }, c => {
    c.wire([4, 12], [18, 12]);
    vert(c, 'V1', 'vdc', 4, 2, 12, { v: 9 });
    c.wire([4, 2], [10, 2], [10, 4]);
    c.add('P1', 'pot', [[10, 4], [10, 8], [12, 6]], { r: 10000, pos: 0.7 });
    c.wire([10, 8], [10, 12]);
    horz(c, 'R1', 'res', 6, 12, 18, { r: 330 });
    vert(c, 'D1', 'led', 18, 6, 12, { color: 'green' });
    c.gnd([7, 12]);
    c.v('V wiper', [12, 6]).i('I LED', 'D1');
  });
}
