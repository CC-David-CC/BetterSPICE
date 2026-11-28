import { sch, SIM, TAU, OP, Q3904, Q3906, D4148, D4007, NM, PM, NS, zen, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Power and drives';
  const N = (S, id, col, row, c, b, e, p = Q3904) => S.p(id, 'npn', col, row, 'r', [c, b, e], p);
  const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 100, cj0: 1e-10 };
  const M = (S, id, col, row, d, g, s, p = NM) => S.p(id, 'nmos', col, row, 'r', [d, g, s], p, 'power');
  const MP = (S, id, col, row, d, g, s, p = PM) => S.p(id, 'pmos', col, row, 'r', [d, g, s], p, 'power');

  def({ slug: 'spwm-full-bridge-inverter', category: cat, name: 'Sine-PWM full-bridge inverter with LC output filter',
    description: 'Two comparators compare a 1 kHz sine (and its inverse) with a 200 kHz triangle and drive two complementary P/N MOSFET legs from 12 V. The legs\' averages differ by 9.6 V peak at 1 kHz. The two 100 µH inductors and the 1 µF capacitor remove the switching, leaving a sine across the 16 Ω load that swings both polarities from a single 12 V rail. The two MOSFETs of a leg share one gate, so their thresholds (6.5 V, adding up to more than the rail) leave a gap where both are off. With ordinary 3 V thresholds both conducted for about 30 ns at every edge and the supply peaked at 42 A for a 2.9 W load.',
    sim: { dt: 2e-8, speed: 4e-4, vRange: 14, simulate: { stop: 4e-3, maxStep: 4e-8 } } }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VCC', 12, 0, 0.5);
    S.V('VS', 'vsin', 'SA', 0, { amp: 2.4, freq: 1000, offset: 6 }, 0, 2.3);
    S.V('VT', 'vfunc', 'TRI', 0, { wave: 'triangle', freq: 200000, vpp: 6, levels: 'custom', offset: 6 }, 1.0, 2.3);
    S.V('VS2', 'vsin', 'SB', 0, { amp: 2.4, freq: 1000, offset: 6, phase: 180 }, 2.0, 2.3);
    S.p('UA', 'comparator', 2.4, -0.3, 'r', ['SA', 'TRI', 'GA', 'VCC', 0], { tpd: 5e-8 });
    S.p('UB', 'comparator', 2.4, 1.4, 'r', ['SB', 'TRI', 'GB', 'VCC', 0], { tpd: 5e-8 });
    const NH = { ...NM, vto: 6.5 }, PH = { ...PM, vto: -6.5 }; // thresholds add up to more than the 12 V rail: no gate voltage turns both on
    MP(S, 'MP1', 4.0, -0.7, 'LA', 'GA', 'VCC', PH); M(S, 'MN1', 4.0, 0.7, 'LA', 'GA', 0, NH);
    MP(S, 'MP2', 4.0, 2.4, 'LB', 'GB', 'VCC', PH); M(S, 'MN2', 4.0, 3.8, 'LB', 'GB', 0, NH);
    S.L('L1', 'LA', 'OA', 100e-6, 5.1, -0.0, 'h'); S.L('L2', 'LB', 'OB', 100e-6, 5.1, 3.1, 'h');
    S.C('C1', 'OA', 'OB', 1e-6, 5.9, 1.5, 'v'); S.R('RL', 'OA', 'OB', 16, 6.6, 1.5, 'v');
    S.v('V sine ref', 'SA').v('V leg A', 'LA').v('V leg B', 'LB');
    S.vd('V out (A-B)', 'OA', 'OB');
  });

  def({ slug: 'three-phase-inverter-six-step', category: cat, name: 'Three-phase inverter, six-step (180° conduction)',
    description: 'Three complementary P/N MOSFET legs from 24 V are driven by 50 % square waves 120° apart (1 kHz here), each switch with its own gate drive and a 10 µs dead time (one shared gate signal would turn both on for about 2 µs at every edge and draw 300 A). The star-connected R-L load sees line-to-line voltages of 24 V in the familiar six-step pattern, and the phase currents lag the voltages by the L/R time constant.',
    sim: SIM(5e-7, 6e-3, 28, 6e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const T = 1e-3;
    S.DC('V1', 'VCC', 24, 0, 1.2);
    ['A', 'B', 'C'].forEach((k, i) => {
      const col = 1.6 + i * 1.7;
      // separate gate drives with a 10 us dead time: one shared gate signal puts both FETs on for about 2 us at every edge (300 A peaks)
      const dt = 10e-6;
      S.V('VGN' + k, 'vpulse', 'GN' + k, 0, { v1: 0, v2: 24, delay: i * T / 3, width: T / 2 - dt, period: T, rise: 3e-6, fall: 3e-6 }, col - 0.6, 3.6);
      S.V('VGP' + k, 'vpulse', 'GP' + k, 0, { v1: 24, v2: 0, delay: i * T / 3 + T / 2, width: T / 2 - dt, period: T, rise: 3e-6, fall: 3e-6 }, col + 0.4, 3.6);
      S.p('MP' + k, 'pmos', col, -0.2, 'r', ['P' + k, 'GP' + k, 'VCC'], PM, 'power');
      S.p('MN' + k, 'nmos', col, 1.2, 'r', ['P' + k, 'GN' + k, 0], NM, 'power');
      S.L('L' + k, 'P' + k, 'Q' + k, 2e-3, 7.2, -0.4 + i * 1.0, 'h');
      S.R('R' + k, 'Q' + k, 'NX', 10, 8.6, -0.4 + i * 1.0, 'h');
    });
    S.R('RN', 'NX', 0, 1e6, 10.2, 0.6, 'v');
    S.v('V leg A', 'PA').v('V leg B', 'PB').v('V star', 'NX').i('I A', 'LA').i('I B', 'LB').i('I C', 'LC');
    S.vd('V AB', 'PA', 'PB');
  });

  def({ slug: 'push-pull-inverter-12v-to-120v', category: cat, name: 'Push-pull inverter: 12 V DC to a 120 V-class AC square wave',
    description: 'Two low-side MOSFETs alternately pull the ends of a centre-tapped primary to ground at 60 Hz (47 % duty each, with a gap). The 60 Hz iron-core transformer (2 H magnetising inductance) steps the ±12 V up by about 10 to a square-ish wave across a 1 kΩ load. A modified-sine inverter works on the same principle.',
    sim: SIM(2e-5, 0.05, 150, 5e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const T = 1 / 60;
    S.DC('V1', 'VCT', 12, 0, 0.5);
    S.p('T1', 'xfmr_multi', 2.4, 0.5, 'r', ['DA', 'VCT', 'DB', 'OUT', 0], { lp: 2, ratio: 5, k: 0.9999 }, 'ct_pri');
    M(S, 'M1', 1.2, 2.5, 'DA', 'GA', 0); M(S, 'M2', 2.6, 2.5, 'DB', 'GB', 0);
    S.V('VGA', 'vpulse', 'GA', 0, { v1: 0, v2: 10, delay: 0, width: 0.47 * T, period: T, rise: 1e-5, fall: 1e-5 }, 0.2, 2.5);
    S.V('VGB', 'vpulse', 'GB', 0, { v1: 0, v2: 10, delay: T / 2, width: 0.47 * T, period: T, rise: 1e-5, fall: 1e-5 }, 3.6, 2.5);
    S.R('RL', 'OUT', 0, 1000, 4.0, 0.5, 'v');
    S.v('V drain A', 'DA').v('V drain B', 'DB').v('V out', 'OUT');
  });

  def({ slug: 'triac-lamp-dimmer', category: cat, name: 'Triac phase-control lamp dimmer',
    description: 'On each half cycle of the 120 V, 60 Hz line, C1 charges through the 100 kΩ resistor until the diac breaks over (32 V rated, 30.3 V on C1 in the simulation) and fires the triac, which then conducts until the current falls to zero. The lamp (144 Ω, 100 W) therefore receives only the end of each half cycle. A smaller resistor triggers earlier and the lamp is brighter.',
    sim: SIM(2e-5, 0.1, 190, 8e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'LINE', 0, { amp: 170, freq: 60 }, 0, 0.5);
    S.p('Q1', 'triac', 2.6, 0.3, 'r', ['LD', 'LINE', 'G'], { igt: 5e-3, ih: 15e-3 });
    S.R('RV', 'LINE', 'NT', 100000, 1.6, -1.5);
    S.C('C1', 'NT', 'LD', 100e-9, 2.8, -1.5);
    S.p('D1', 'diac', 3.8, 1.5, 'h', ['NT', 'G'], {});
    S.R('RLAMP', 'LD', 0, 144, 5.0, 1.0, 'v');
    S.v('V line', 'LINE').v('V lamp', 'LD').v('V cap', 'NT').i('I lamp', 'RLAMP');
  });

  def({ slug: 'scr-half-wave-phase-control', category: cat, name: 'SCR half-wave phase control',
    description: 'The SCR fires when the gate current (set through R1 and D1 from the line) reaches its trigger value, about 100 V into the positive half cycle, and stays on until the anode current falls to zero. The load receives the tail of each positive half cycle. Lower R1 to fire earlier. The negative half cycle is blocked.',
    sim: SIM(2e-5, 0.1, 190, 8e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'LINE', 0, { amp: 170, freq: 60 }, 0, 0.5);
    S.p('Q1', 'scr', 2.6, 0.3, 'r', ['LINE', 'LD', 'G']);
    S.R('R1', 'LINE', 'GA', 470000, 1.5, -1.5);
    S.D('D1', 'GA', 'G', D4007, 2.8, 1.8, 'h');
    S.R('R2', 'G', 'LD', 22000, 3.6, 1.8, 'v');
    S.R('RL', 'LD', 0, 100, 4.6, 1.0, 'v');
    S.v('V line', 'LINE').v('V gate', 'G').v('V load', 'LD').i('I load', 'RL');
  });

  def({ slug: 'high-side-pmos-switch-level-shifter', category: cat, name: 'High-side P-MOSFET load switch driven from 3.3 V logic',
    description: 'A 3.3 V logic signal cannot turn off a P-MOSFET whose source is at 12 V. Q1 (NPN) pulls the gate down through R2 when the input is high, switching the load on. R3 holds the gate at 12 V (off) otherwise. R1 limits the base current.',
    sim: SIM(1e-6, 2e-3, 14, 2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VCC', 12, 0, 0.5);
    S.V('VL', 'vsquare', 'IN', 0, { vlo: 0, vhi: 3.3, freq: 1000 }, 0, 2.3);
    S.R('R1', 'IN', 'B', 1000, 1.4, 2.0);
    N(S, 'Q1', 2.6, 2.0, 'GC', 'B', 0);
    S.R('R2', 'GC', 'G', 4700, 3.6, 0.9, 'v');
    S.R('R3', 'VCC', 'G', 10000, 3.6, -0.4, 'v');
    MP(S, 'M1', 4.9, 0.3, 'OUT', 'G', 'VCC', { vto: -2, kp: 0.5, lambda: 0.01, bodyDiode: 1 });
    S.R('RL', 'OUT', 0, 24, 5.9, 1.3, 'v');
    S.v('V logic', 'IN').v('V gate', 'G').v('V load', 'OUT');
  });

  def({ slug: 'mosfet-gate-resistor-switching-speed', category: cat, name: 'Gate resistor and switching speed (Miller plateau)',
    description: 'The same MOSFET switching a 12 Ω load from 12 V with a 10 Ω (top) and a 220 Ω (bottom) gate resistor. The gate voltage stalls on the Miller plateau while the drain falls. The large resistor stretches the transition from tens of nanoseconds to hundreds, reducing dV/dt and EMI at the price of switching loss.',
    sim: { dt: 1e-9, speed: 2e-7, vRange: 14, simulate: { stop: 1.2e-6, maxStep: 2e-9 } } }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VCC', 12, 0, 1.2);
    ['A', 'B'].forEach((k, i) => {
      const r = i * 2.4;
      const rg = i ? 220 : 10;
      S.V('VG' + k, 'vpulse', 'D' + k, 0, { v1: 0, v2: 10, delay: 1e-7, width: 5e-7, period: 2e-6, rise: 2e-9, fall: 2e-9 }, 1.0, r);
      S.R('RG' + k, 'D' + k, 'G' + k, rg, 2.2, r - 0.6);
      S.p('M' + k, 'nmos', 3.5, r + 0.3, 'r', ['X' + k, 'G' + k, 0], { vto: 3, kp: 8, lambda: 0.01, cgs: 1.5e-9, cgd: 3e-10, bodyDiode: 1 }, 'power');
      S.R('RL' + k, 'VCC', 'X' + k, 12, 4.4, r - 0.8, 'v');
      S.v('V gate Rg=' + rg, 'G' + k).v('V drain Rg=' + rg, 'X' + k);
    });
  });
}

/** CK audit: numeric checks (outside reference: IRF540-class FETs are rated 28 A; shared gates gave 300 A shoot-through). */
export const checks = {
  'three-phase-inverter-six-step': R => {
    const bad = [], i = Math.max(R.win('I(MNA.d)', 2e-3, 6e-3).max, -R.win('I(MNA.d)', 2e-3, 6e-3).min), ab = R.win('LEG_A', 2e-3, 6e-3);
    if (!(i < 3)) bad.push(`switch current peaks at ${i.toFixed(1)} A (shoot-through?), expected under 3 A (24 V / 10 ohm loads)`);
    if (!(ab.max > 24 && ab.max < 25.5)) bad.push(`leg voltage peaks at ${ab.max.toFixed(1)} V, expected 24 V`);
    return bad;
  },
};
