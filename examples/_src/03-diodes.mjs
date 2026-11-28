import { vert, horz } from './_h.mjs';
import { D1N4007, D1N4148, zener } from './_models.mjs';

export default function (def) {
  const cat = 'Diode circuits';

  def({ slug: 'half-wave-rectifier', category: cat, name: 'Half-wave rectifier with reservoir cap',
    description: 'D1 conducts only on the positive peaks and tops up C1. Between peaks RL drains it. The result is a 50 Hz sawtooth ripple of about I/(f·C) ≈ 2.7 V. Watch the short, tall diode current pulses.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 15, simulate: { stop: 0.2, maxStep: 2e-5 } } }, c => {
    c.wire([4, 10], [20, 10]);
    vert(c, 'V1', 'vsin', 4, 2, 10, { amp: 15, freq: 50 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'D1', 'diode', 2, 6, 12, D1N4007, { variant: 'rectifier' });
    c.wire([12, 2], [20, 2]);
    vert(c, 'C1', 'cap', 14, 2, 10, { c: 100e-6 });
    vert(c, 'RL', 'res', 20, 2, 10, { r: 1000 });
    c.gnd([9, 10]);
    c.label('VOUT', [20, 2]);
    c.v('V in', [4, 2]).v('V out', [20, 2]).i('I D1', 'D1');
  });

  def({ slug: 'full-wave-center-tap', category: cat, name: 'Full-wave rectifier, centre-tapped winding',
    description: 'V1 and V2 are the two halves of a centre-tapped 2 × 12 V secondary with the centre grounded. D1 and D2 take turns, so C1 is recharged at 100 Hz and the ripple is half that of a half-wave rectifier.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 18, simulate: { stop: 0.2, maxStep: 2e-5 } } }, c => {
    c.add('V1', 'vsin', [[4, 2], [4, 6]], { amp: 17, freq: 50 });
    c.add('V2', 'vsin', [[4, 6], [4, 10]], { amp: 17, freq: 50 });
    c.wire([4, 6], [8, 6]);
    c.gnd([8, 6]);
    c.wire([4, 2], [6, 2]);
    horz(c, 'D1', 'diode', 2, 6, 12, D1N4007, { variant: 'rectifier' });
    c.wire([4, 10], [6, 10]);
    horz(c, 'D2', 'diode', 10, 6, 12, D1N4007, { variant: 'rectifier' });
    c.wire([12, 10], [14, 10], [14, 2]);
    c.wire([12, 2], [22, 2]);
    vert(c, 'C1', 'cap', 18, 2, 8, { c: 470e-6 });
    vert(c, 'RL', 'res', 22, 2, 8, { r: 220 });
    c.wire([18, 8], [22, 8]);
    c.gnd([20, 8]);
    c.label('VOUT', [22, 2]);
    c.v('V top', [4, 2]).v('V out', [22, 2]).i('I D1', 'D1').i('I D2', 'D2');
  });

  def({ slug: 'bridge-rectifier-transformer', category: cat, name: 'Mains transformer, bridge and reservoir cap',
    description: '230 V mains through T1 (17 V peak secondary) into a four-diode bridge. Two diodes drop about 1.6 V. C1 holds VOUT near 15 V with 100 Hz ripple under the 100 Ω load. The load sits inside the bridge drawing so no wires cross.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 20, simulate: { stop: 0.2, maxStep: 2e-5 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 4, 8, { amp: 325, freq: 50 }, { lead: false });
    c.add('T1', 'xfmr', [[6, 4], [6, 8], [10, 4], [10, 8]], { lp: 10, ratio: 0.052, k: 0.999 });
    c.wire([2, 4], [6, 4]); c.wire([2, 8], [6, 8]);
    c.gnd([2, 8]);
    // bridge columns at x=16 (AC node A) and x=28 (AC node B)
    c.add('D1', 'diode', [[16, 10], [16, 4]], D1N4007, 'rectifier');
    c.add('D3', 'diode', [[16, 16], [16, 10]], D1N4007, 'rectifier');
    c.add('D2', 'diode', [[28, 10], [28, 4]], D1N4007, 'rectifier');
    c.add('D4', 'diode', [[28, 16], [28, 10]], D1N4007, 'rectifier');
    c.wire([16, 4], [28, 4]); c.wire([16, 16], [28, 16]);
    c.wire([10, 4], [12, 4], [12, 10], [16, 10]);
    c.wire([10, 8], [10, 18], [30, 18], [30, 10], [28, 10]);
    vert(c, 'C1', 'cap', 20, 4, 16, { c: 1000e-6 });
    vert(c, 'RL', 'res', 24, 4, 16, { r: 100 });
    c.gnd([22, 16]);
    c.label('VOUT', [22, 4]);
    c.v('V out', [22, 4]).v('V A', [16, 10]).i('I C1', 'C1').i('I D1', 'D1');
  });

  def({ slug: 'diode-clipper', category: cat, name: 'Diode clipper (limiter)',
    description: 'Two antiparallel 1N4148 diodes clip a 5 V sine at about ±0.7 V. R1 limits the diode current. Add a DC source in series with a diode to move the clipping level.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5, simulate: { stop: 5e-3, maxStep: 2e-6 } } }, c => {
    c.wire([4, 10], [22, 10]);
    vert(c, 'V1', 'vsin', 4, 2, 10, { amp: 5, freq: 1000 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 12, { r: 1000 });
    c.wire([12, 2], [22, 2]);
    vert(c, 'D1', 'diode', 14, 2, 10, D1N4148, { variant: 'signal' });
    vert(c, 'D2', 'diode', 18, 2, 10, D1N4148, { variant: 'signal', flip: true });
    vert(c, 'RL', 'res', 22, 2, 10, { r: 100000 });
    c.gnd([9, 10]);
    c.v('V in', [4, 2]).v('V out', [22, 2]).i('I D1', 'D1');
  });

  def({ slug: 'diode-clamper', category: cat, name: 'Positive clamper (DC restorer)',
    description: 'C1 charges on the negative half-cycles through D1, so the output sine is lifted to swing from about −0.6 V to +9.4 V: same shape, new DC level.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 10, simulate: { stop: 0.01, maxStep: 2e-6 } } }, c => {
    c.wire([4, 10], [20, 10]);
    vert(c, 'V1', 'vsin', 4, 2, 10, { amp: 5, freq: 1000 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'C1', 'cap', 2, 6, 12, { c: 10e-6 });
    c.wire([12, 2], [20, 2]);
    vert(c, 'D1', 'diode', 14, 2, 10, D1N4148, { variant: 'signal', flip: true });
    vert(c, 'RL', 'res', 20, 2, 10, { r: 100000 });
    c.gnd([9, 10]);
    c.v('V in', [4, 2]).v('V out', [20, 2]);
  });

  def({ slug: 'zener-shunt-regulator', category: cat, name: 'Zener shunt regulator',
    description: 'A 12 V supply with 2 Vpp ripple feeds a 5.1 V zener through R1. The zener current swings while VOUT barely moves. Raise the load (smaller RL) until the zener drops out of regulation.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 13, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    c.wire([4, 10], [20, 10]);
    vert(c, 'V1', 'vsin', 4, 2, 10, { amp: 1, freq: 100, offset: 12 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'R1', 'res', 2, 6, 12, { r: 220 });
    c.wire([12, 2], [20, 2]);
    vert(c, 'D1', 'diode', 14, 2, 10, zener(5.1, 5), { variant: 'zener', flip: true });
    vert(c, 'RL', 'res', 20, 2, 10, { r: 470 });
    c.gnd([9, 10]);
    c.label('VOUT', [20, 2]);
    c.v('V in', [4, 2]).v('V out', [20, 2]).i('I zener', 'D1').i('I load', 'RL');
  });

  def({ slug: 'voltage-doubler', category: cat, name: 'Half-wave voltage doubler',
    description: 'C1 and D1 clamp the input so it swings from 0 to 20 V. D2 peak-detects that into C2. VOUT climbs over a few cycles to about 2 × 10 V minus two diode drops.',
    sim: { dt: 1e-6, speed: 5e-3, vRange: 20, simulate: { stop: 0.02, maxStep: 2e-6 } } }, c => {
    c.wire([4, 10], [26, 10]);
    vert(c, 'V1', 'vsin', 4, 2, 10, { amp: 10, freq: 1000 });
    c.wire([4, 2], [6, 2]);
    horz(c, 'C1', 'cap', 2, 6, 12, { c: 10e-6 });
    vert(c, 'D1', 'diode', 12, 2, 10, D1N4148, { variant: 'signal', flip: true });
    horz(c, 'D2', 'diode', 2, 12, 18, D1N4148, { variant: 'signal' });
    c.wire([18, 2], [26, 2]);
    vert(c, 'C2', 'cap', 20, 2, 10, { c: 10e-6 });
    vert(c, 'RL', 'res', 26, 2, 10, { r: 10000 });
    c.gnd([8, 10]);
    c.label('VOUT', [26, 2]);
    c.v('V in', [4, 2]).v('V clamp', [12, 2]).v('V out', [26, 2]);
  });

  def({ slug: 'cockcroft-walton-x4', category: cat, name: 'Cockcroft-Walton multiplier, ×4',
    description: 'Four diode-capacitor stages pump a 10 V peak, 10 kHz sine up to about 4 × 10 V minus the diode drops (37.6 V measured). Each stage adds 2 × V peak. Watch the stage voltages ramp up one after another.',
    sim: { dt: 2e-7, speed: 2e-3, vRange: 40, simulate: { stop: 0.02, maxStep: 5e-7 } } }, c => {
    c.add('V1', 'vsin', [[2, 2], [2, 6]], { amp: 10, freq: 10000 });
    c.wire([2, 6], [2, 10], [6, 10]);
    c.gnd([4, 10]);
    c.add('C1', 'cap', [[2, 2], [6, 2]], { c: 1e-6 });
    c.wire([6, 2], [10, 2]);
    c.add('C3', 'cap', [[10, 2], [14, 2]], { c: 1e-6 });
    c.wire([14, 2], [18, 2]);
    c.add('C2', 'cap', [[6, 10], [10, 10]], { c: 1e-6 });
    c.wire([10, 10], [14, 10]);
    c.add('C4', 'cap', [[14, 10], [18, 10]], { c: 1e-6 });
    c.add('D1', 'diode', [[6, 10], [6, 2]], D1N4148, 'signal');
    c.add('D2', 'diode', [[10, 2], [10, 10]], D1N4148, 'signal');
    c.add('D3', 'diode', [[14, 10], [14, 2]], D1N4148, 'signal');
    c.add('D4', 'diode', [[18, 2], [18, 10]], D1N4148, 'signal');
    c.wire([18, 10], [22, 10]);
    vert(c, 'RL', 'res', 22, 10, 18, { r: 1e6 });
    c.wire([22, 18], [26, 18]);
    c.gnd([26, 18]);
    c.label('VOUT', [22, 10]);
    c.v('V in', [2, 2]).v('V stage 2', [14, 10]).v('V out', [22, 10]);
  });
}
