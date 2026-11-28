import { sch, NM, NML, PM, OP } from './_an.mjs';
import { cat, SK, A, CMP, NMOSX, PMOSH, G, conv, errAmp, pwm, vmCtl, ctl, steerBlock, dly, drv } from './_reg.mjs';

// Discrete regulators, part 3: inverting / buck-boost family, isolated topologies, interleaving, steps.
const O = { sch: { W: 13, H: 12, gap: 6 } };
const CC = 680e-9;

export default function (def) {
  def({ slug: 'inverting-buck-boost-pmos-regulator', category: cat, name: 'Discrete inverting buck-boost regulator, 12 V to -5 V',
    description: 'A P-channel switch connects 12 V to the inductor, a diode steers its current into the negative output when the switch opens. The output is -5 V from a positive supply. The error amplifier compares the output (through a divider tied to the +2.5 V reference) with ground. The op-amp, sawtooth and comparator close the loop. -5.00 V into 10 Ω.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { abs: true, labels: ['GATE', 'VIN'] });
    S.DC('V1', 'VIN', 12, 8, 22);
    PMOSH(S, 'M1', 15, 20, 'SW', 'GATE', 'VIN');
    S.L('L1', 'SW', 0, 47e-6, 20, 26, 'v', { dcr: 0.03 });
    S.D('D1', 'OUT', 'SW', SK, 25, 22, 'H');
    S.C('C1', 'OUT', 0, 100e-6, 31, 26, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 10, 35, 26, 'v');
    ctl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: -5, neg: true, col: 41, row: 12, cc: 330e-9 });
    S.v('V out', 'OUT').v('V sw', 'SW').v('V comp', 'COMP').i('I L1', 'L1');
    S.note('Output is negative: R1 / R2 tie V out to the +2.5 V reference so that V fb = 0 when V out = -5 V. Inductor current flows to ground.');
  });

  def({ slug: 'cuk-converter-nmos-voltage-mode', category: cat, name: 'Discrete Cuk regulator, 12 V to -5 V',
    description: 'Two inductors, a coupling capacitor and a diode: the Cuk converter has continuous current on both input and output, so both are smooth. The N-channel switch pulls the coupling capacitor\'s left plate to ground, the diode lets L2 freewheel, and the same discrete op-amp / sawtooth / comparator loop holds -5 V. The 10 µF capacitor carries Vin + |Vout| = 17 V.',
    sim: conv(0.012, 18, 4e-7, 5e-4) }, c => {
    const S = sch(c, { abs: true, labels: ['GATE', 'VCC'] });
    S.DC('V1', 'VIN', 12, 8, 26); S.DC('V5', 'VCC', 5, 8, 36);
    S.L('L1', 'VIN', 'A', 47e-6, 14, 22, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 19, 26, 'A', 'GATE', 0, NML);
    S.C('C1', 'A', 'B', 10e-6, 22, 22, 'h', { esr: 0.05 });
    S.D('D1', 'B', 0, SK, 26, 26, 'v');
    S.L('L2', 'B', 'OUT', 47e-6, 30, 22, 'h', { dcr: 0.03 });
    S.C('C2', 'OUT', 0, 100e-6, 36, 26, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 10, 40, 26, 'v');
    ctl(S, { out: 'OUT', gate: 'GATE', sup: 'VCC', vout: -5, neg: true, flip: true, col: 44, row: 12, cc: 330e-9 });
    S.v('V out', 'OUT').v('V a', 'A').v('V b', 'B').i('I L1', 'L1').i('I L2', 'L2');
    S.note('V a jumps between 0 and 17 V, V b between -17 V and 0. Both inductor currents are nearly ripple-free triangles.');
  });

  def({ slug: 'sepic-nmos-voltage-mode-regulator', category: cat, name: 'Discrete SEPIC regulator, 9 V to 5 V',
    description: 'A SEPIC can step a voltage up or down without inverting it: the coupling capacitor passes energy to L2 while the switch is on and to the output through the diode while it is off, so the output holds 5 V from a 9 V supply (and would from 3 V or 15 V too). Op-amp, sawtooth and comparator close the loop. 5.0 V into 5 Ω.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { abs: true, labels: ['GATE', 'VCC', 'VMIN'] });
    S.DC('V1', 'VIN', 9, 8, 26); S.DC('V5', 'VCC', 5, 8, 36); S.DC('VM', 'VMIN', 0.3, 14, 36);
    S.L('L1', 'VIN', 'A', 47e-6, 14, 22, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 19, 26, 'A', 'GATE', 0, NML);
    S.C('C1', 'A', 'B', 10e-6, 22, 22, 'h', { esr: 0.05 });
    S.L('L2', 'B', 0, 47e-6, 26, 26, 'v', { dcr: 0.03 });
    S.D('D1', 'B', 'OUT', SK, 30, 22);
    S.C('C2', 'OUT', 0, 100e-6, 36, 26, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 40, 26, 'v');
    ctl(S, { out: 'OUT', gate: 'GATE', sup: 'VCC', vout: 5, col: 44, row: 22, cc: CC, rails: ['VCC', 'VMIN'] });
    S.v('V out', 'OUT').v('V a', 'A').v('V comp', 'COMP').i('I L1', 'L1').i('I L2', 'L2');
    S.note('The error amplifier is limited to 0.3-5 V (minimum duty) because the L1 / D1 path charges the output to Vin first.',
      'Change V1 (4 V to 15 V): the loop moves the duty (V comp) and V out stays at 5 V.');
  });

  def({ slug: 'zeta-pmos-voltage-mode-regulator', category: cat, name: 'Discrete Zeta regulator, 12 V to 5 V',
    description: 'The Zeta converter is the buck-boost with a high-side switch and a non-inverting output: while the P-channel switch is on, L1 charges and L2 carries current to the output through the coupling capacitor. When it opens the diode clamps the right plate to ground and both inductors freewheel. The loop is the same discrete op-amp / sawtooth / comparator. 5.0 V into 5 Ω from 12 V.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { abs: true, labels: ['GATE', 'VIN'] });
    S.DC('V1', 'VIN', 12, 8, 22);
    PMOSH(S, 'M1', 15, 20, 'X', 'GATE', 'VIN');
    S.L('L1', 'X', 0, 47e-6, 19, 26, 'v', { dcr: 0.03 });
    S.C('C1', 'X', 'Y', 10e-6, 24, 22, 'h', { esr: 0.05 });
    S.D('D1', 0, 'Y', SK, 28, 26, 'V');
    S.L('L2', 'Y', 'OUT', 47e-6, 32, 22, 'h', { dcr: 0.03 });
    S.C('C2', 'OUT', 0, 100e-6, 38, 26, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 42, 26, 'v');
    ctl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: 5, flip: true, col: 46, row: 22, cc: CC });
    S.v('V out', 'OUT').v('V x', 'X').v('V y', 'Y').i('I L1', 'L1').i('I L2', 'L2');
    S.note('V x swings from 12 V to about -5 V, V y from 17 V to -0.4 V: the capacitor C1 holds V out.');
  });

  // ---------------------------------------------------------------------------------------------- isolated
  def({ slug: 'flyback-nmos-voltage-mode-regulator', category: cat, name: 'Discrete flyback regulator with RCD clamp, 24 V to 5 V',
    description: 'The transformer stores energy while the N-channel switch is on and delivers it to the secondary through D1 when it turns off. The leakage spike is caught by the RCD clamp, and a discrete op-amp / sawtooth / comparator loop (feedback taken straight from the output, a real isolated flyback adds a TL431 and an optocoupler here) holds 5.0 V into 10 Ω.',
    sim: conv(0.012, 60, 2e-7, 5e-4) }, c => {
    const S = sch(c, { abs: true, labels: ['GATE', 'VDR'] });
    S.DC('V1', 'VIN', 24, 8, 25); S.DC('VD', 'VDR', 10, 8, 36);
    S.p('T1', 'xfmr', 20, 24, 'r', ['VIN', 'DR', 0, 'SA'], { lp: 50e-6, ratio: 0.5, k: 0.99 });
    NMOSX(S, 'M1', 17, 30, 'DR', 'GATE', 0);
    S.D('D2', 'DR', 'CL', SK, 13, 28, 'H'); S.C('C2', 'CL', 'VIN', 10e-9, 11, 23, 'V'); S.R('R2', 'CL', 'VIN', 1500, 14, 23, 'V');
    S.D('D1', 'SA', 'OUT', SK, 27, 26);
    S.C('C1', 'OUT', 0, 100e-6, 33, 30, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 37, 30, 'v');
    ctl(S, { out: 'OUT', gate: 'GATE', sup: 'VDR', vout: 5, col: 41, row: 26, cc: 680e-9 });
    S.v('V out', 'OUT').v('V drain', 'DR').v('V clamp', 'CL').v('V comp', 'COMP').i('I M1', 'M1');
    S.note('V drain peaks at Vin plus the reflected output plus the clamp voltage; V comp is the duty control.');
  });

  def({ slug: 'forward-converter-voltage-mode-regulator', category: cat, name: 'Discrete forward regulator with reset winding, 48 V to 5 V',
    description: 'During the on-time the transformer passes power straight to the output LC filter through D1. The tertiary winding returns the magnetising energy to the 48 V input through D3 when M1 turns off. The discrete voltage-mode loop adjusts the duty (about 21 %) so that V out = D × 0.5 × 48 V holds 5.0 V into 5 Ω: V out overshoots to 10.1 V at 1 ms, is within 1 % of 5 V after about 6 ms and holds 5.00 V (4.99 to 5.01) from about 8 ms, which is why the run is 12 ms.',
    sim: conv(0.012, 110, 4e-7, 5e-4) }, c => {
    const S = sch(c, { abs: true, labels: ['GATE', 'VDR', 'RS'] });
    S.DC('V1', 'VIN', 48, 8, 25); S.DC('VD', 'VDR', 10, 8, 35);
    S.p('T1', 'xfmr_multi', 20, 24, 'r', ['VIN', 'DR', 'SA', 0, 0, 'RS'], { lp: 2e-3, ratio: 0.5, ratio2: 1, k: 0.9995 }, 'dual');
    S.D('D3', 'RS', 'VIN', SK, 14, 17, 'H');
    NMOSX(S, 'M1', 14, 30, 'DR', 'GATE', 0);
    S.R('RN', 'SA', 'NS', 47, 26, 17); S.C('CN', 'NS', 0, 1e-9, 32, 17, 'h');
    S.D('D1', 'SA', 'X', SK, 26, 21, 'h');
    S.D('D2', 0, 'X', SK, 30, 25, 'V');
    S.L('L1', 'X', 'OUT', 100e-6, 34, 21, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 40, 25, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 5, 44, 25, 'v');
    ctl(S, { out: 'OUT', gate: 'GATE', sup: 'VDR', vout: 5, col: 48, row: 21, cc: 470e-9, soft: 0.8e-3 });
    S.v('V out', 'OUT').v('V drain', 'DR').v('V x', 'X').v('V comp', 'COMP').i('I L1', 'L1');
    S.note('V drain reaches twice Vin during reset (the 1:1 reset winding); V x is the rectified square wave in front of L1.');
  });

  // push-pull / bridges share the PWM -> toggle flip-flop -> AND-with-delayed-PWM steering
  const steer = (S, col, row) => {
    dly(S, 'A', 'PWM', 'PWMD', col, row);
    S.p('FF', 'dff', col + 2, row + 2.4, 'r', ['QN', 'PWM', 'Q', 'QN'], { tpd: 1e-8 });
    G(S, 'GA', 'and2', col + 4.6, row + 2, ['Q', 'PWMD', 'XA']); G(S, 'GB', 'and2', col + 4.6, row + 3.4, ['QN', 'PWMD', 'XB']);
  };
  def({ slug: 'push-pull-voltage-mode-regulator', category: cat, name: 'Discrete push-pull regulator: sawtooth, toggle flip-flop and AND steering',
    description: 'A comparator makes one PWM pulse per sawtooth period (200 kHz). A D flip-flop wired as a toggle alternates the pulses between the two N-channel switches through AND gates fed from a delayed copy of the PWM, so each switch runs at 100 kHz with at most 50 % duty and they never overlap. The centre-tapped 12 V primary and a bridge on the secondary give 5.0 V into 10 Ω.',
    sim: conv(0.0035, 40, 4e-7, 1.5e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['VCC', 'PWM', 'XA', 'XB'] });
    S.DC('V1', 'VCT', 12, 10, 20); S.DC('V5', 'VCC', 5, 10, 34);
    S.p('T1', 'xfmr_multi', 24, 18, 'r', ['DA', 'VCT', 'DB', 'SA', 'SB'], { lp: 200e-6, ratio: 0.75, k: 0.999 }, 'ct_pri');
    NMOSX(S, 'M1', 16, 11, 'DA', 'XA', 0, NML); NMOSX(S, 'M2', 16, 27, 'DB', 'XB', 0, NML);
    S.R('RN1', 'DA', 'NA', 33, 23, 5); S.C('CN1', 'NA', 0, 1e-9, 28, 7, 'v'); S.R('RN2', 'DB', 'NB', 33, 22, 31); S.C('CN2', 'NB', 0, 1e-9, 26, 33, 'v');
    S.D('D1', 'SA', 'P', SK, 33, 16, 'h'); S.D('D2', 'SB', 'P', SK, 33, 26, 'h');
    S.D('D3', 0, 'SA', SK, 28, 21, 'V'); S.D('D4', 0, 'SB', SK, 30, 30, 'V');
    S.L('L1', 'P', 'OUT', 47e-6, 41, 21, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 47, 25, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 51, 25, 'v');
    ctl(S, { out: 'OUT', gate: 'PWM', sup: 'VCC', vout: 5, col: 55, row: 21, cc: 150e-9, soft: 0.8e-3, fsw: 2e5 });
    steerBlock(S, 55, 0);
    S.v('V out', 'OUT').v('V drain A', 'DA').v('V drain B', 'DB').v('V pwm', 'PWM').i('I L1', 'L1');
    S.note('Drain A and drain B pulse alternately (toggle flip-flop); each switch conducts at most half of the 200 kHz PWM periods.');
  });

  def({ slug: 'half-bridge-voltage-mode-regulator', category: cat, name: 'Discrete half-bridge regulator with floating gate drives, 24 V to 5 V',
    description: 'Two capacitors split the 24 V input into a 12 V midpoint. The high- and low-side N-channel switches alternately connect one end of the primary (through a DC-blocking capacitor) to the rails, so the transformer sees ±12 V. The PWM comparator, toggle flip-flop and AND gates steer the pulses, floating 10 V sources drive the gates, and the loop holds 5.0 V into 10 Ω.',
    sim: conv(0.0035, 40, 4e-7, 1.5e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['VCC', 'PWM', 'XA', 'XB'] });
    S.DC('V1', 'VIN', 24, 6, 14); S.DC('V5', 'VCC', 5, 6, 40);
    NMOSX(S, 'M1', 20, 10, 'VIN', 'GH', 'SW'); NMOSX(S, 'M2', 20, 18, 'SW', 'GL', 0);
    drv(S, 'E1', 'GH', 'SW', 'XA', 12, 12); drv(S, 'E2', 'GL', 0, 'XB', 12, 20);
    S.C('C3', 'SW', 'PA', 1e-6, 25, 14);
    S.C('CA', 'VIN', 'MID', 100e-6, 32, 10, 'v'); S.C('CB', 'MID', 0, 100e-6, 32, 14, 'v');
    S.R('RA', 'VIN', 'MID', 1e6, 36, 10, 'v'); S.R('RB', 'MID', 0, 1e6, 36, 14, 'v');
    S.p('T1', 'xfmr_multi', 46, 22, 'r', ['PA', 'MID', 'SA', 0, 'SB'], { lp: 1e-3, ratio: 1, k: 0.999 }, 'ct');
    S.D('D1', 'SA', 'P', SK, 53, 20, 'h'); S.D('D2', 'SB', 'P', SK, 53, 24, 'h');
    S.R('RN1', 'SA', 'NA', 33, 52, 15); S.C('CN1', 'NA', 0, 1e-9, 57, 15, 'h'); S.R('RN2', 'SB', 'NB', 33, 52, 29); S.C('CN2', 'NB', 0, 1e-9, 57, 29, 'h');
    S.L('L1', 'P', 'OUT', 47e-6, 62, 22, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 68, 26, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 72, 26, 'v');
    ctl(S, { out: 'OUT', gate: 'PWM', sup: 'VCC', vout: 5, col: 62, row: 36, cc: 68e-9, soft: 0.8e-3, fsw: 2e5 });
    steerBlock(S, 30, 34);
    S.v('V out', 'OUT').v('V sw', 'SW').v('V primary', 'PA').v('V pwm', 'PWM').i('I L1', 'L1');
    S.note('V sw alternates between 24 V and 0, the primary (V primary) sees +-12 V because C3 blocks the DC.');
  });

  def({ slug: 'full-bridge-voltage-mode-regulator', category: cat, name: 'Discrete full-bridge regulator, diagonal switching, 48 V to 5 V',
    description: 'Four N-channel switches drive the primary in both directions: M1 and M4 conduct on one phase, M2 and M3 on the other, so the 1 µF blocking capacitor and the transformer see ±48 V pulses. The PWM, toggle flip-flop and AND steering make the diagonals alternate with dead time between, floating 10 V sources stand for the gate-drive transformers, and the loop regulates 5.0 V into 10 Ω.',
    sim: conv(0.0035, 60, 4e-7, 1.5e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['VCC', 'PWM', 'XA', 'XB'] });
    S.DC('V1', 'VIN', 48, 6, 14); S.DC('V5', 'VCC', 5, 6, 40);
    NMOSX(S, 'M1', 20, 10, 'VIN', 'G1', 'LA'); NMOSX(S, 'M3', 20, 18, 'LA', 'G3', 0);
    S.p('M2', 'nmos', 34, 10, 'ml', ['VIN', 'G2', 'RA'], NM, 'power'); S.p('M4', 'nmos', 34, 18, 'ml', ['RA', 'G4', 0], NM, 'power');
    drv(S, 'E1', 'G1', 'LA', 'XA', 12, 12); drv(S, 'E3', 'G3', 0, 'XB', 12, 20);
    drv(S, 'E2', 'G2', 'RA', 'XB', 42, 12); drv(S, 'E4', 'G4', 0, 'XA', 42, 20);
    S.C('C3', 'LA', 'PA', 1e-6, 25, 14, 'h');
    S.p('T1', 'xfmr', 50, 17, 'r', ['PA', 'RA', 'SA', 'SB'], { lp: 1e-3, ratio: 0.25, k: 0.999 });
    S.D('D1', 'SA', 'P', SK, 58, 16, 'h'); S.D('D2', 'SB', 'P', SK, 58, 20, 'h');
    S.D('D3', 0, 'SA', SK, 54, 12, 'V'); S.D('D4', 0, 'SB', SK, 54, 24, 'V');
    S.R('RN1', 'SA', 'NA', 33, 58, 11); S.C('CN1', 'NA', 0, 1e-9, 64, 11, 'h');
    S.L('L1', 'P', 'OUT', 47e-6, 70, 18, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 76, 22, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 80, 22, 'v');
    ctl(S, { out: 'OUT', gate: 'PWM', sup: 'VCC', vout: 5, col: 60, row: 32, cc: 150e-9, soft: 0.8e-3, fsw: 2e5 });
    steerBlock(S, 30, 32);
    S.v('V out', 'OUT').v('V left leg', 'LA').v('V right leg', 'RA').v('V pwm', 'PWM').i('I L1', 'L1');
    S.note('V left leg and V right leg are in antiphase; the primary (PA to RA) sees +48 V, 0, -48 V, 0.');
  });
}

const last = (R, net, a, b, want, tol, what = net) => { const w = R.win(net, a, b); return Math.abs(w.mean - want) <= tol ? [] : [`${what} mean ${w.mean.toFixed(3)} V over ${a}..${b}, expected ${want} +- ${tol}`]; };
export const checks = {
  'inverting-buck-boost-pmos-regulator': R => last(R, 'OUT', 0.011, 0.012, -5, 0.15),
  'cuk-converter-nmos-voltage-mode': R => last(R, 'OUT', 0.011, 0.012, -5, 0.15),
  'sepic-nmos-voltage-mode-regulator': R => last(R, 'OUT', 0.011, 0.012, 5, 0.12),
  'zeta-pmos-voltage-mode-regulator': R => last(R, 'OUT', 0.011, 0.012, 5, 0.12),
  'flyback-nmos-voltage-mode-regulator': R => last(R, 'OUT', 0.011, 0.012, 5, 0.12),
  'forward-converter-voltage-mode-regulator': R => last(R, 'OUT', 0.0055, 0.006, 5, 0.12),
  'push-pull-voltage-mode-regulator': R => last(R, 'OUT', 0.003, 0.0035, 5, 0.2),
  'half-bridge-voltage-mode-regulator': R => last(R, 'OUT', 0.003, 0.0035, 5, 0.2),
  'full-bridge-voltage-mode-regulator': R => last(R, 'OUT', 0.003, 0.0035, 5, 0.2),
};
