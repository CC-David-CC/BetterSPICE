import { vert, horz } from './_h.mjs';
import { D1N5819, D1N4148, zener } from './_models.mjs';

const SK = D1N5819;

export default function (def) {
  const cat = 'Charge pumps';

  def({ slug: 'dickson-4-stage', category: cat, name: 'Dickson charge pump, 4 stages',
    description: 'Two opposite 100 kHz clocks (PHI1, PHI2) push charge along the diode chain. Each stage adds about 5 V minus a Schottky drop (0.3 V), so 5 V in becomes about 24 V (5 + 4 × 4.7). Watch the node voltages step up from left to right.',
    sim: { dt: 2e-8, speed: 2e-4, vRange: 22, simulate: { stop: 2e-3, maxStep: 5e-8 } } }, c => {
    c.add('V1', 'vdc', [[2, 6], [2, 10]], { v: 5 });
    c.wire([2, 10], [2, 12]);
    c.gnd([2, 12]);
    c.wire([2, 6], [2, 4], [4, 4]);
    const xs = [4, 8, 12, 16, 20, 24];
    for (let k = 0; k < 5; k++) c.add('D' + (k + 1), 'diode', [[xs[k], 4], [xs[k + 1], 4]], SK, 'schottky');
    for (let k = 1; k <= 4; k++) {
      const x = xs[k];
      c.add('C' + k, 'cap', [[x, 4], [x, 8]], { c: 100e-9 });
      c.wire([x, 8], [x, 9]);
      c.label(k % 2 ? 'PHI1' : 'PHI2', [x, 9]);
    }
    c.wire([24, 4], [28, 4]);
    vert(c, 'CO', 'cap', 28, 4, 12, { c: 1e-6 });
    c.wire([28, 4], [32, 4]);
    vert(c, 'RL', 'res', 32, 4, 12, { r: 100000 });
    c.wire([28, 12], [32, 12]);
    c.gnd([30, 12]);
    // clocks
    c.add('V2', 'vpulse', [[8, 14], [8, 18]], { v1: 0, v2: 5, width: 4.9e-6, period: 1e-5, rise: 5e-8, fall: 5e-8 });
    c.add('V3', 'vpulse', [[16, 14], [16, 18]], { v1: 0, v2: 5, delay: 5e-6, width: 4.9e-6, period: 1e-5, rise: 5e-8, fall: 5e-8 });
    c.wire([8, 14], [8, 13]); c.label('PHI1', [8, 13]);
    c.wire([16, 14], [16, 13]); c.label('PHI2', [16, 13]);
    c.wire([8, 18], [16, 18]);
    c.gnd([12, 18]);
    c.label('VOUT', [32, 4]);
    c.v('V stage 2', [12, 4]).v('V out', [32, 4]).v('PHI1', [8, 14]);
  });

  def({ slug: 'diode-inverter-pump', category: cat, name: 'Inverting charge pump (negative supply)',
    description: 'A 10 V square wave drives C1. On the high half D1 charges C1. On the low half C1 pulls node X negative and D2 moves the charge into CO. CO charges to about −9.7 V (10 V minus the diode drops) from a positive-only drive.',
    sim: { dt: 1e-7, speed: 1e-3, vRange: 10, simulate: { stop: 0.01, maxStep: 2e-7 } } }, c => {
    c.wire([4, 10], [24, 10]);
    vert(c, 'V1', 'vpulse', 4, 2, 10, { v1: 0, v2: 10, width: 4.9e-5, period: 1e-4, rise: 1e-7, fall: 1e-7 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'C1', 'cap', 2, 6, 12, { c: 10e-6 });
    vert(c, 'D1', 'diode', 12, 2, 10, SK, { variant: 'schottky' });
    horz(c, 'D2', 'diode', 2, 12, 18, SK, { variant: 'schottky', flip: true });
    c.wire([18, 2], [24, 2]);
    vert(c, 'CO', 'cap', 18, 2, 10, { c: 10e-6 });
    vert(c, 'RL', 'res', 24, 2, 10, { r: 4700 });
    c.gnd([8, 10]);
    c.label('VNEG', [24, 2]);
    c.v('V drive', [4, 2]).v('V X', [12, 2]).v('V out', [24, 2]);
  });

  def({ slug: 'diode-doubler-pump', category: cat, name: 'Charge-pump doubler from a logic clock',
    description: 'D1 charges the flying cap C1 to 5 V. When the clock goes high it stacks C1 on top of the 5 V rail and D2 delivers about 9.5 V (9.54 V measured) into CO. The output ripple depends on the 1 kΩ load and the 100 kHz clock.',
    sim: { dt: 2e-8, speed: 2e-4, vRange: 10, simulate: { stop: 2e-3, maxStep: 5e-8 } } }, c => {
    c.add('V1', 'vdc', [[2, 4], [2, 8]], { v: 5 });
    c.wire([2, 8], [2, 14]);
    c.wire([2, 4], [2, 2], [4, 2]);
    horz(c, 'D1', 'diode', 2, 4, 10, SK, { variant: 'schottky' });
    horz(c, 'D2', 'diode', 2, 10, 16, SK, { variant: 'schottky' });
    c.add('C1', 'cap', [[10, 2], [10, 6]], { c: 1e-6 });
    c.wire([10, 6], [10, 8]);
    c.add('V2', 'vpulse', [[10, 8], [10, 12]], { v1: 0, v2: 5, width: 4.9e-6, period: 1e-5, rise: 2e-8, fall: 2e-8 });
    c.wire([10, 12], [10, 14]);
    c.wire([16, 2], [22, 2]);
    vert(c, 'CO', 'cap', 16, 2, 14, { c: 10e-6 });
    vert(c, 'RL', 'res', 22, 2, 14, { r: 1000 });
    c.wire([2, 14], [22, 14]);
    c.gnd([6, 14]);
    c.label('VOUT', [22, 2]);
    c.v('V flying', [10, 2]).v('V out', [22, 2]).i('I D2', 'D2');
  });

  def({ slug: 'regulated-pump-zener', category: cat, name: 'Charge-pump doubler with zener regulation',
    description: 'The doubler makes about 9 V with clock-rate ripple. R1 and the 6.2 V zener D3 clean it into a steady 6.2 V rail. Compare the ripple on V pump and V reg.',
    sim: { dt: 2e-8, speed: 2e-4, vRange: 10, simulate: { stop: 3e-3, maxStep: 5e-8 } } }, c => {
    c.add('V1', 'vdc', [[2, 4], [2, 8]], { v: 5 });
    c.wire([2, 8], [2, 14]);
    c.wire([2, 4], [2, 2], [4, 2]);
    horz(c, 'D1', 'diode', 2, 4, 10, SK, { variant: 'schottky' });
    horz(c, 'D2', 'diode', 2, 10, 16, SK, { variant: 'schottky' });
    c.add('C1', 'cap', [[10, 2], [10, 6]], { c: 1e-6 });
    c.wire([10, 6], [10, 8]);
    c.add('V2', 'vpulse', [[10, 8], [10, 12]], { v1: 0, v2: 5, width: 4.9e-6, period: 1e-5, rise: 2e-8, fall: 2e-8 });
    c.wire([10, 12], [10, 14]);
    c.wire([16, 2], [18, 2]);
    vert(c, 'C2', 'cap', 16, 2, 14, { c: 10e-6 });
    horz(c, 'R1', 'res', 2, 18, 24, { r: 220 });
    vert(c, 'D3', 'diode', 24, 2, 14, zener(6.2, 4), { variant: 'zener', flip: true });
    c.wire([24, 2], [30, 2]);
    vert(c, 'C3', 'cap', 27, 2, 14, { c: 4.7e-6 });
    vert(c, 'RL', 'res', 30, 2, 14, { r: 1000 });
    c.wire([2, 14], [30, 14]);
    c.gnd([6, 14]);
    c.label('VREG', [30, 2]);
    c.v('V pump', [16, 2]).v('V reg', [30, 2]).i('I zener', 'D3');
  });

  def({ slug: 'chargepump-block-inverter', category: cat, name: 'Charge-pump IC block: 5 V to −5 V',
    description: 'A behavioural charge-pump inverter (ICL7660 style, R_OUT 50 Ω): the output is −V_IN minus I·R_OUT. Change RL to see the output sag with load.',
    sim: { dt: 1e-6, speed: 1e-2, vRange: 6 } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 10, { v: 5 });
    c.wire([2, 2], [6, 2]);
    c.sym('U1', 'reg', [10, 2], 'r', { kind: 'chargepump', mode: -1, vset: -5, rout: 50, iq: 1e-4, ilim: 0.1, fsw: 1e4 });
    c.wire([14, 2], [20, 2]);
    vert(c, 'CO', 'cap', 17, 2, 10, { c: 10e-6 });
    vert(c, 'RL', 'res', 20, 2, 10, { r: 1000 });
    c.wire([2, 10], [20, 10]);
    c.wire([10, 5], [10, 10]);
    c.gnd([6, 10]);
    c.label('VNEG', [20, 2]);
    c.v('V in', [2, 2]).v('V out', [20, 2]);
  });
}
