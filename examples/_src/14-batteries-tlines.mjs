import { vert, horz } from './_h.mjs';
import { D1N5819, OPA, zener } from './_models.mjs';

const SK = { ...D1N5819, is: 3e-5, rs: 0.03, bv: 40 };

/** Lumped LC transmission line: n sections of series L and shunt C between (x0, y) and (x0 + 4n, y), shunt caps to yGnd. */
function ladder(c, x0, y, yGnd, n, L, C, prefix = '') {
  for (let k = 0; k < n; k++) {
    const x = x0 + 4 * k;
    c.add(prefix + 'L' + (k + 1), 'ind', [[x, y], [x + 4, y]], { l: L });
    c.add(prefix + 'C' + (k + 1), 'cap', [[x + 4, y], [x + 4, y + 3]], { c: C });
    c.wire([x + 4, y + 3], [x + 4, yGnd]);
  }
  return [x0 + 4 * n, y];
}

export default function (def) {
  // ------------------------------------------------------------------ batteries and charging
  let cat = 'Batteries and charging';

  def({ slug: 'battery-internal-resistance', category: cat, name: 'Battery internal resistance under pulsed load',
    description: 'A Li-ion cell (3.7 V, 50 mΩ internal resistance) feeds a 10 Ω standby load. Every 50 ms a 1 Ω load is added for 20 ms. The terminal voltage drops by I·R ≈ 0.2 V during the pulses: the drop you see when a phone transmits.',
    sim: { dt: 1e-5, speed: 0.05, vRange: 4, simulate: { stop: 0.2, maxStep: 2e-5 } } }, c => {
    vert(c, 'B1', 'battery', 2, 2, 14, { v: 3.7, r: 0.05, capacity_ah: 2 });
    c.wire([2, 2], [14, 2]);
    vert(c, 'R1', 'res', 8, 2, 14, { r: 10 });
    c.add('R2', 'res', [[14, 2], [14, 6]], { r: 1 });
    c.add('S1', 'vswitch', [[14, 6], [14, 10], [12, 7], [12, 9]], { von: 2.5, voff: 2.4, ron: 0.005 });
    c.wire([14, 10], [14, 14]);
    c.add('VP', 'vpulse', [[18, 8], [18, 12]], { v1: 0, v2: 5, delay: 0.01, width: 0.02, period: 0.05, rise: 1e-5, fall: 1e-5 });
    c.wire([12, 7], [11, 7]); c.label('LOADON', [11, 7]); c.label('LOADON', [18, 8]);
    c.wire([12, 9], [12, 12]); c.gnd([12, 12]);
    c.wire([18, 12], [18, 14]);
    c.wire([2, 14], [18, 14]);
    c.gnd([5, 14]);
    c.label('VBAT', [8, 2]);
    c.v('V terminal', [8, 2]).i('I battery', 'B1');
  });

  def({ slug: 'linear-cccv-charger', category: cat, name: 'Linear CC/CV charger for a Li-ion cell',
    description: 'A current-limited 4.2 V regulator is the simplest CC/CV charger: while the cell is low the 0.5 A limit sets the current (CC). As the cell voltage approaches 4.2 V the current tapers (CV). The cell is shown as a 3.6 V battery with 0.15 Ω internal resistance. Raise its voltage to see the taper.',
    sim: { dt: 1e-5, speed: 0.05, vRange: 5.5, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    vert(c, 'VUSB', 'vdc', 2, 2, 12, { v: 5 });
    c.wire([2, 2], [6, 2]);
    c.sym('U1', 'reg', [10, 2], 'r', { kind: 'ldo', vset: 4.2, vdo: 0.3, ilim: 0.5, iq: 1e-3, rout: 0.02 });
    c.wire([10, 5], [10, 12]);
    c.wire([14, 2], [18, 2]);
    horz(c, 'RS', 'res', 2, 18, 22, { r: 0.1 }, { len: 4 });
    c.wire([22, 2], [26, 2]);
    vert(c, 'B1', 'battery', 26, 2, 12, { v: 3.6, r: 0.15, capacity_ah: 1 });
    c.wire([2, 12], [26, 12]);
    c.gnd([16, 12]);
    c.label('VCHG', [18, 2]).label('VCELL', [26, 2]);
    c.v('V charger', [18, 2]).v('V cell', [26, 2]).i('I charge', 'RS');
  });

  def({ slug: 'diode-or-power-path', category: cat, name: 'Diode-OR power path: USB or battery',
    description: 'D1 and D2 pass whichever source is higher to the 3.3 V LDO. When USB (5 V) is present the battery supplies nothing. When USB disappears at 20 ms the battery (3.9 V) takes over without a gap and the 3.3 V rail never drops.',
    sim: { dt: 1e-5, speed: 0.02, vRange: 5.5, simulate: { stop: 0.06, maxStep: 2e-5 } } }, c => {
    vert(c, 'VUSB', 'vpwl', 2, 2, 16, { points: [[0, 5], [0.02, 5], [0.0201, 0], [0.04, 0], [0.0401, 5], [0.06, 5]] });
    vert(c, 'B1', 'battery', 6, 8, 16, { v: 3.9, r: 0.08, capacity_ah: 2 });
    c.wire([2, 2], [4, 2]);
    horz(c, 'D1', 'diode', 2, 4, 12, SK, { variant: 'schottky' });
    c.wire([6, 8], [6, 6], [8, 6]);
    horz(c, 'D2', 'diode', 6, 8, 12, SK, { variant: 'schottky' });
    c.wire([12, 6], [12, 2]);
    c.wire([12, 2], [16, 2]);
    vert(c, 'C1', 'cap', 14, 2, 16, { c: 10e-6 });
    c.sym('U1', 'reg', [20, 2], 'r', { kind: 'ldo', vset: 3.3, vdo: 0.25, iq: 55e-6, ilim: 0.6, rout: 0.05 });
    c.wire([20, 5], [20, 16]);
    c.wire([24, 2], [30, 2]);
    vert(c, 'C2', 'cap', 27, 2, 16, { c: 10e-6 });
    vert(c, 'RL', 'res', 30, 2, 16, { r: 33 });
    c.wire([2, 16], [30, 16]);
    c.gnd([10, 16]);
    c.label('VSYS', [16, 2]).label('V3V3', [30, 2]);
    c.v('USB', [2, 2]).v('V sys', [16, 2]).v('3.3 V rail', [30, 2]).i('I battery', 'B1');
  });

  def({ slug: 'solar-blocking-diode', category: cat, name: 'Solar panel charging through a blocking diode',
    description: 'The "panel" is a 20 V source behind 15 Ω whose output follows a day: 0 V at night, full in the middle. D1 lets it charge the 12.6 V battery only while the panel is above battery voltage plus one diode drop, and stops the battery from discharging back into the panel at night.',
    sim: { dt: 1e-4, speed: 1, vRange: 20, simulate: { stop: 10, maxStep: 1e-3 } } }, c => {
    vert(c, 'VPV', 'vpwl', 2, 2, 14, { points: [[0, 0], [2, 0], [5, 20], [8, 0], [10, 0]] });
    horz(c, 'RPV', 'res', 2, 2, 8, { r: 15 });
    horz(c, 'D1', 'diode', 2, 8, 14, SK, { variant: 'schottky' });
    c.wire([14, 2], [18, 2]);
    vert(c, 'B1', 'battery', 18, 2, 14, { v: 12.6, r: 0.05, capacity_ah: 7 });
    c.wire([2, 14], [18, 14]);
    c.gnd([10, 14]);
    c.label('VPANEL', [8, 2]).label('VBAT', [18, 2]);
    c.v('V panel', [8, 2]).v('V battery', [18, 2]).i('I charge', 'D1');
  });

  def({ slug: 'low-battery-monitor', category: cat, name: 'Low-battery monitor with a comparator',
    description: 'R1/R2 divide the battery voltage by 3. The comparator compares it with a 1.2 V reference and lights the warning LED (through R3, to ground) when the battery falls below about 3.6 V. Above it the comparator output is low and the LED stays dark. V1 imitates a discharging cell going from 4.2 V to 3.0 V.',
    sim: { dt: 1e-4, speed: 1, vRange: 4.5, simulate: { stop: 10, maxStep: 1e-3 } } }, c => {
    vert(c, 'V1', 'vpwl', 2, 2, 18, { points: [[0, 4.2], [10, 3.0]] });
    c.wire([2, 2], [17, 2]);
    c.add('R1', 'res', [[8, 2], [8, 8]], { r: 20000 });
    c.add('R2', 'res', [[8, 8], [8, 14]], { r: 10000 });
    c.wire([8, 14], [8, 18]);
    c.sym('U1', 'comparator', [17, 9], 'r', { hyst: 0.02, tpd: 1e-6 }); // in+ (14,10) in- (14,8) out (20,9) v+ (17,7) v- (17,11)
    c.wire([8, 8], [14, 8]);
    c.wire([14, 10], [12, 10], [12, 12]);
    c.add('VR', 'vref', [[12, 12], [12, 16]], { v: 1.2, rout: 0.1 });
    c.wire([12, 16], [12, 18]);
    c.wire([17, 7], [17, 2]); c.wire([17, 11], [17, 18]);
    c.wire([20, 9], [22, 9]);
    c.add('R3', 'res', [[22, 9], [26, 9]], { r: 1000 });
    c.add('D1', 'led', [[28, 9], [28, 13]], { color: 'red' }); // lit while the comparator output is high, i.e. while SENSE is below the 1.2 V reference (battery under 3.6 V)
    c.wire([26, 9], [28, 9]);
    c.wire([28, 13], [28, 18]);
    c.wire([2, 18], [28, 18]);
    c.gnd([5, 18]);
    c.label('VBAT', [2, 2]).label('SENSE', [8, 8]);
    c.v('V battery', [2, 2]).v('V sense', [8, 8]).i('I LED', 'D1');
  });

  def({ slug: 'powerbank-boost', category: cat, name: 'Power bank: Li-ion cell to 5 V with a boost block',
    description: 'A behavioural boost module (92 % efficient) makes 5 V for a 1 A USB load from a 3.7 V cell. The cell supplies P_out / (η·V_cell) ≈ 1.5 A, so the cell current is 50 % higher than the load current. Watch both.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5.5, simulate: { stop: 0.01, maxStep: 2e-6 } } }, c => {
    vert(c, 'B1', 'battery', 2, 2, 12, { v: 3.7, r: 0.05, capacity_ah: 5 });
    c.wire([2, 2], [6, 2]);
    c.sym('U1', 'reg', [10, 2], 'r', { kind: 'boost', vset: 5, eff: 0.92, fsw: 1e6, ripple: 0.01, tau: 5e-5, ilim: 2.5, iq: 1e-4 });
    c.wire([10, 5], [10, 12]);
    c.wire([14, 2], [20, 2]);
    vert(c, 'C1', 'cap', 17, 2, 12, { c: 22e-6, esr: 0.01 });
    vert(c, 'RL', 'res', 20, 2, 12, { r: 5 });
    c.wire([2, 12], [20, 12]);
    c.gnd([6, 12]);
    c.label('VUSB', [20, 2]);
    c.v('V cell', [2, 2]).v('V USB', [20, 2]).i('I cell', 'B1').i('I load', 'RL');
  });

  // ------------------------------------------------------------------ transmission lines
  cat = 'Transmission lines';
  const LINE = { L: 25e-9, C: 10e-12 }; // per section: Z0 = sqrt(L/C) = 50 ohm, delay 0.5 ns per section
  const TL_SIM = { dt: 1e-11, speed: 2e-9, vRange: 2, simulate: { stop: 4e-8, maxStep: 2e-11 } };

  const lineCircuit = (c, rLoad, loadKind) => {
    vert(c, 'V1', 'vpulse', 2, 4, 12, { v1: 0, v2: 2, delay: 1e-9, rise: 2e-10, fall: 2e-10, width: 1.5e-8, period: 4e-8 });
    c.wire([2, 4], [4, 4]);
    horz(c, 'RS', 'res', 4, 4, 10, { r: 50 });
    const end = ladder(c, 10, 4, 12, 10, LINE.L, LINE.C);
    if (loadKind === 'res') {
      c.wire(end, [end[0] + 3, 4]);
      vert(c, 'RL', 'res', end[0] + 3, 4, 12, { r: rLoad });
    } else if (loadKind === 'short') {
      c.wire(end, [end[0] + 3, 4], [end[0] + 3, 12]);
    }
    c.wire([2, 12], [end[0] + (loadKind === 'open' ? 0 : 3), 12]);
    c.gnd([6, 12]);
    c.label('NEAR', [10, 4]).label('FAR', end);
    c.v('Near end', [10, 4]).v('Far end', end).i('I source', 'RS');
  };

  def({ slug: 'tline-matched', category: cat, name: 'Matched 50 Ω line: no reflection',
    description: 'Ten LC sections (25 nH, 10 pF each) make a 50 Ω line with 5 ns delay. With 50 Ω at both ends the step travels down once: the near end jumps to 1 V (half of 2 V), the far end follows 5 ns later, and nothing comes back.',
    sim: TL_SIM }, c => lineCircuit(c, 50, 'res'));

  def({ slug: 'tline-open-end', category: cat, name: 'Open-ended line: the step doubles',
    description: 'Same 50 Ω line, far end open. The 1 V wave reflects with the same sign, so the far end jumps straight to 2 V and the reflection reaches the near end after 10 ns, lifting it from 1 V to 2 V. A long PCB trace into a CMOS input behaves like this.',
    sim: TL_SIM }, c => lineCircuit(c, 0, 'open'));

  def({ slug: 'tline-shorted-end', category: cat, name: 'Shorted line: the reflection cancels the wave',
    description: 'With the far end shorted the wave reflects inverted: the near end sits at 1 V for the 10 ns round trip and then collapses to almost 0 V, while the current doubles. A shorted stub looks like an open circuit only for the round-trip time.',
    sim: TL_SIM }, c => lineCircuit(c, 0, 'short'));

  def({ slug: 'tline-series-termination', category: cat, name: 'Series termination of a fast driver',
    description: 'A driver with 10 Ω output resistance drives an unterminated 50 Ω line into a 5 pF input. Without termination (R1 = 0.1 Ω, edit it) the far end rings far above 3.3 V. With R1 = 39 Ω the source looks like 49 Ω, the half-amplitude wave doubles at the open end to exactly 3.3 V and nothing rings.',
    sim: TL_SIM }, c => {
    vert(c, 'V1', 'vpulse', 2, 4, 12, { v1: 0, v2: 3.3, delay: 1e-9, rise: 3e-10, fall: 3e-10, width: 1.5e-8, period: 4e-8 });
    c.wire([2, 4], [4, 4]);
    c.add('RDRV', 'res', [[4, 4], [7, 4]], { r: 10 });
    c.add('R1', 'res', [[7, 4], [10, 4]], { r: 39 });
    const end = ladder(c, 10, 4, 12, 10, LINE.L, LINE.C);
    c.wire(end, [end[0] + 3, 4]);
    vert(c, 'CIN', 'cap', end[0] + 3, 4, 12, { c: 5e-12 });
    c.wire([2, 12], [end[0] + 3, 12]);
    c.gnd([6, 12]);
    c.label('NEAR', [10, 4]).label('FAR', end);
    c.v('Near end', [10, 4]).v('Far end', end);
  });
}

/** DK: a low-battery warning. V1 falls 4.2 V -> 3.0 V in 10 s (0.12 V/s), so SENSE = V/3 meets the 1.2 V reference at 3.6 V, t = 5.0 s: the LED must be dark before and lit after (about 1.3 mA at 3.06 V: (3.06 - 1.7 V)/1 k). */
export const checks = {
  'low-battery-monitor': R => [...R.in('I(D1)', 0.5, -1e-5, 1e-5, 'LED current at 4.14 V'), ...R.in('I(D1)', 4.5, -1e-5, 1e-5, 'LED current at 3.66 V'), ...R.in('I(D1)', 5.5, 0.5e-3, 3e-3, 'LED current at 3.54 V'), ...R.in('I(D1)', 9.5, 0.8e-3, 2e-3, 'LED current at 3.06 V')],
};
