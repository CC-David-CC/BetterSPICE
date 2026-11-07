import { sch, SIM, OP, Q3904, zen } from './_an.mjs';

// More op-amp circuits, part 4 (agent AN, 2026-11-04).
const cat = 'Op-amp circuits';
const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');

export default function (def) {
  def({ slug: 'bootstrapped-zener-reference-10v-opamp', category: cat, name: 'Precision 10 V reference: bootstrapped zener and a gain-1.6 op-amp',
    description: 'A 6.2 V zener is biased from the amplifier\'s own, stable, 10 V output instead of the raw supply, so its current (3.8 mA) hardly changes when the supply moves; the op-amp multiplies the zener voltage by 1 + 6.1k / 10k = 1.61 to make 10 V. The op-amp runs from the same supply (output limited to 0 V and up) and a start-up resistor takes the loop away from its dead state at 0 V. The supply is swept from 12 V to 18 V and the output (9.997 V) moves by only 1.5 mV, 0.015 %.',
    sim: SIM(1e-5, 6e-3, 14, 0.0006) }, c => {
    const S = sch(c, { W: 13, H: 12, names: ['ZN'] });
    S.V('V1', 'vpwl', 'VS', 0, { points: [[0, 15], [1e-3, 15], [1.5e-3, 12], [3e-3, 12], [4.5e-3, 18], [1, 18]] }, 0, 0);
    S.R('RSU', 'VS', 'ZN', 100000, 1.4, -1.4, 'v'); S.D('DZ', 0, 'ZN', zen(6.2, 5), 2.2, 0.6, 'v');
    S.R('RB', 'OUT', 'ZN', 1000, 3.0, -1.4);
    S.p('U1', 'opamp', 4.2, 0.2, 'r', ['ZN', 'N', 'OUT', 'VS', 0], OP, '5pin'); S.R('R2', 'N', 'OUT', 6100, 4.2, -1.8); S.R('R1', 'N', 0, 10000, 3.4, 1.8, 'v');
    S.v('V out', 'OUT').v('V zener', 'ZN').v('V supply', 'VS');
    S.note('Vout = Vz x (1 + R2 / R1). The zener current comes from Vout through RB, not from the supply: V out hardly follows the supply sweep.');
  });

  def({ slug: 'comparator-sine-to-pulse-adjustable-duty', category: cat, name: 'Comparator turns a sine into a pulse train whose duty follows a threshold',
    description: 'A comparator compares a 1 kHz, 2 V peak sine with a DC threshold: the output is high while the sine is above it, so the duty cycle is 1/2 - asin(Vth / 2 V) / π. The threshold steps from 0 V (50 %) to +1 V (33.3 %) to -1 V (66.7 %): the same idea as the PWM modulator, with a sine instead of a triangle, and the basis of phase-cut and slicer circuits.',
    sim: SIM(2e-6, 0.012, 6, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.V('V1', 'vsin', 'IN', 0, { amp: 2, freq: 1000, offset: 2.5 }, 0, 0); S.DC('VC', 'VCC', 5, 0, 1.4);
    S.V('VT', 'vpwl', 'TH', 0, { points: [[0, 2.5], [4e-3, 2.5], [4.0001e-3, 3.5], [8e-3, 3.5], [8.0001e-3, 1.5], [1, 1.5]] }, 0, 2.8);
    S.p('U1', 'comparator', 2.4, 0.4, 'r', ['IN', 'TH', 'OUT', 'VCC', 0], { tpd: 1e-7 }); S.R('RL', 'OUT', 0, 10000, 3.6, 1.6, 'v');
    S.v('V in', 'IN').v('V thr', 'TH').v('V out', 'OUT');
    S.note('Sine 0.5 V to 4.5 V (offset 2.5 V). Threshold 2.5 V: 50 %; 3.5 V: 33.3 %; 1.5 V: 66.7 %.');
  });

  def({ slug: 'led-current-sink-opamp-npn', category: cat, name: 'LED driver: op-amp and NPN current sink set by a control voltage',
    description: 'The op-amp drives an NPN transistor until the voltage across the 100 Ω emitter resistor equals the control voltage, so the LED current is Vctl / 100 Ω whatever the LED\'s forward voltage or the supply: 5, 10 and 20 mA for 0.5, 1 and 2 V. At 20 mA it needs 2 V (RE) + about 1.9 V (LED) + 3 V (150 ohm) + 0.2 V (transistor) = 7.1 V, so the supply is 9 V; from 5 V the current would stop near 7.7 mA. The collector current differs from the emitter current only by the base current (under 1 %).',
    sim: SIM(1e-5, 0.009, 6, 0.0009) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vpwl', 'CTL', 0, { points: [[0, 0.5], [3e-3, 0.5], [3.0001e-3, 1], [6e-3, 1], [6.0001e-3, 2], [1, 2]] }, 0, 0); S.DC('VS', 'VS', 9, 0, 1.6);
    S.R('RLED', 'VS', 'A', 150, 2.6, -2.0, 'v'); S.p('LD', 'led', 2.6, -0.2, 'v', ['A', 'C'], { color: 'red' });
    A(S, 'U1', 2.0, 1.6, ['CTL', 'E', 'B']); S.p('Q1', 'npn', 3.8, 1.2, 'r', ['C', 'B', 'E'], Q3904); S.R('RE', 'E', 0, 100, 4.6, 2.8, 'v');
    S.v('V ctl', 'CTL').v('V sense', 'E').v('V led', 'C');
    S.note('LED current = V(sense) / 100 ohm: 5 mA, 10 mA, 20 mA. The 150 ohm resistor from the 9 V supply only limits the transistor\'s dissipation.');
  });
}

export const checks = {
  'bootstrapped-zener-reference-10v-opamp': R => {
    const a = R.v('OUT', 0.9e-3), b = R.v('OUT', 2.9e-3), d = R.v('OUT', 5.9e-3), z = R.v('ZN', 5.9e-3);
    R.logs.push(`Vout ${a.toFixed(4)} V at 15 V supply, ${b.toFixed(4)} V at 12 V, ${d.toFixed(4)} V at 18 V; zener ${z.toFixed(4)} V, Vz x 1.61 = ${(z * 1.61).toFixed(4)} V; supply sweep effect ${((d - b) * 1e3).toFixed(3)} mV`);
    return [...(Math.abs(d - z * 1.61) < 0.002 ? [] : [`gain ${d / z}`]), ...(d > 9.5 && d < 10.5 ? [] : [`Vout ${d}`]), ...(Math.abs(d - b) < 0.003 ? [] : [`line regulation ${d - b}`])];
  },
  'comparator-sine-to-pulse-adjustable-duty': R => [[1e-3, 3e-3, 2.5], [5e-3, 7e-3, 3.5], [9e-3, 11e-3, 1.5]].flatMap(([a, b, th]) => { const v = th - 2.5, want = 0.5 - Math.asin(v / 2) / Math.PI, got = R.duty('OUT', a, b); return Math.abs(got - want) < 0.02 ? [] : [`threshold ${th}: duty ${got.toFixed(3)}, expected ${want.toFixed(3)}`]; }),
  'led-current-sink-opamp-npn': R => [[2.9e-3, 5], [5.9e-3, 10], [8.9e-3, 20]].flatMap(([t, mA]) => { const i = R.v('SENSE', t) / 100 * 1e3; R.logs.push(`${i.toFixed(3)} mA (target ${mA})`); return Math.abs(i / mA - 1) < 0.01 ? [] : [`current ${i} mA, expected ${mA}`]; }),
};
