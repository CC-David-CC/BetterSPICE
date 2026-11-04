import { sch, NM, NML, PM, OP } from './_an.mjs';
import { cat, SK, A, CMP, NMOSX, PMOSH, G, conv, errAmp, pwm, vmCtl, dly, drv } from './_reg.mjs';

// Discrete regulators, part 3: inverting / buck-boost family, isolated topologies, interleaving, steps.
const O = { sch: { W: 13, H: 12, gap: 6 } };
const CC = 680e-9;

export default function (def) {
  def({ slug: 'inverting-buck-boost-pmos-regulator', category: cat, name: 'Discrete inverting buck-boost regulator, 12 V to -5 V',
    description: 'A P-channel switch connects 12 V to the inductor, a diode steers its current into the negative output when the switch opens, giving -5 V from a positive supply. The error amplifier compares the output (through a divider tied to the +2.5 V reference) with ground; the op-amp, sawtooth and comparator close the loop. -5.00 V into 10 Ω.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'GATE'] });
    S.DC('V1', 'VIN', 12, 0, 0);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.L('L1', 'SW', 0, 47e-6, 2.6, 0.6, 'v', { dcr: 0.03 });
    S.D('D1', 'OUT', 'SW', SK, 3.4, -0.8, 'h');
    S.C('C1', 'OUT', 0, 100e-6, 4.4, 0.6, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 10, 5.1, 0.6, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: -5, neg: true, col: 0.2, row: 3.4, cc: 330e-9 });
    S.v('V out', 'OUT').v('V sw', 'SW').v('V comp', 'COMP').i('I L1', 'L1');
    S.note('Output is negative: R1 / R2 tie V out to the +2.5 V reference so that V fb = 0 when V out = -5 V. Inductor current flows to ground.');
  });

  def({ slug: 'cuk-converter-nmos-voltage-mode', category: cat, name: 'Discrete Cuk regulator, 12 V to -5 V',
    description: 'Two inductors, a coupling capacitor and a diode: the Cuk converter has continuous current on both input and output, so both are smooth. The N-channel switch pulls the coupling capacitor\'s left plate to ground, the diode lets L2 freewheel, and the same discrete op-amp / sawtooth / comparator loop holds -5 V. The 10 µF capacitor carries Vin + |Vout| = 17 V.',
    sim: conv(0.012, 18, 4e-7, 5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'GATE', 'VCC'] });
    S.DC('V1', 'VIN', 12, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.L('L1', 'VIN', 'A', 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.2, 0.5, 'A', 'GATE', 0, NML);
    S.C('C1', 'A', 'B', 10e-6, 3.2, -0.9, 'h', { esr: 0.05 });
    S.D('D1', 'B', 0, SK, 3.8, 0.5, 'v');
    S.L('L2', 'B', 'OUT', 47e-6, 4.6, -0.9, 'h', { dcr: 0.03 });
    S.C('C2', 'OUT', 0, 100e-6, 5.6, 0.5, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 10, 6.3, 0.5, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VCC', vout: -5, neg: true, flip: true, col: 0.2, row: 3.6, cc: 330e-9 });
    S.v('V out', 'OUT').v('V a', 'A').v('V b', 'B').i('I L1', 'L1').i('I L2', 'L2');
    S.note('V a jumps between 0 and 17 V, V b between -17 V and 0. Both inductor currents are nearly ripple-free triangles.');
  });

  def({ slug: 'sepic-nmos-voltage-mode-regulator', category: cat, name: 'Discrete SEPIC regulator, 9 V to 5 V',
    description: 'A SEPIC can step a voltage up or down without inverting it: the coupling capacitor passes energy to L2 while the switch is on and to the output through the diode while it is off, so the output holds 5 V from a 9 V supply (and would from 3 V or 15 V too). Op-amp, sawtooth and comparator close the loop; 5.0 V into 5 Ω.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'GATE', 'VCC'] });
    S.DC('V1', 'VIN', 9, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6); S.DC('VM', 'VMIN', 0.3, 0.8, 1.6);
    S.L('L1', 'VIN', 'A', 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.2, 0.5, 'A', 'GATE', 0, NML);
    S.C('C1', 'A', 'B', 10e-6, 3.2, -0.9, 'h', { esr: 0.05 });
    S.L('L2', 'B', 0, 47e-6, 3.8, 0.5, 'v', { dcr: 0.03 });
    S.D('D1', 'B', 'OUT', SK, 4.6, -0.9);
    S.C('C2', 'OUT', 0, 100e-6, 5.4, 0.5, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 6.1, 0.5, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VCC', vout: 5, col: 0.2, row: 3.6, cc: CC, rails: ['VCC', 'VMIN'] });
    S.v('V out', 'OUT').v('V a', 'A').v('V comp', 'COMP').i('I L1', 'L1').i('I L2', 'L2');
    S.note('The error amplifier is limited to 0.3-5 V (minimum duty) because the L1 / D1 path charges the output to Vin first.',
      'Change V1 (4 V to 15 V): the loop moves the duty (V comp) and V out stays at 5 V.');
  });

  def({ slug: 'zeta-pmos-voltage-mode-regulator', category: cat, name: 'Discrete Zeta regulator, 12 V to 5 V',
    description: 'The Zeta converter is the buck-boost with a high-side switch and a non-inverting output: while the P-channel switch is on, L1 charges and L2 carries current to the output through the coupling capacitor; when it opens the diode clamps the right plate to ground and both inductors freewheel. The loop is the same discrete op-amp / sawtooth / comparator; 5.0 V into 5 Ω from 12 V.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'GATE'] });
    S.DC('V1', 'VIN', 12, 0, 0);
    PMOSH(S, 'M1', 1.6, -0.8, 'X', 'GATE', 'VIN');
    S.L('L1', 'X', 0, 47e-6, 2.6, 0.6, 'v', { dcr: 0.03 });
    S.C('C1', 'X', 'Y', 10e-6, 3.4, -0.8, 'h', { esr: 0.05 });
    S.D('D1', 0, 'Y', SK, 4.0, 0.6, 'v');
    S.L('L2', 'Y', 'OUT', 47e-6, 4.8, -0.8, 'h', { dcr: 0.03 });
    S.C('C2', 'OUT', 0, 100e-6, 5.8, 0.6, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 6.5, 0.6, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: 5, flip: true, col: 0.2, row: 3.6, cc: CC });
    S.v('V out', 'OUT').v('V x', 'X').v('V y', 'Y').i('I L1', 'L1').i('I L2', 'L2');
    S.note('V x swings from 12 V to about -5 V, V y from 17 V to -0.4 V: the capacitor C1 holds V out.');
  });

  // ---------------------------------------------------------------------------------------------- isolated
  def({ slug: 'flyback-nmos-voltage-mode-regulator', category: cat, name: 'Discrete flyback regulator with RCD clamp, 24 V to 5 V',
    description: 'The transformer stores energy while the N-channel switch is on and delivers it to the secondary through D1 when it turns off. The leakage spike is caught by the RCD clamp, and a discrete op-amp / sawtooth / comparator loop (feedback taken straight from the output; a real isolated flyback adds a TL431 and an optocoupler here) holds 5.0 V into 10 Ω.',
    sim: conv(0.012, 60, 2e-7, 5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'GATE', 'VDR'] });
    S.DC('V1', 'VIN', 24, 0, 0); S.DC('VD', 'VDR', 10, 0, 1.6);
    S.p('T1', 'xfmr', 2.0, 0.3, 'r', ['VIN', 'DR', 0, 'SA'], { lp: 50e-6, ratio: 0.5, k: 0.99 });
    NMOSX(S, 'M1', 1.2, 2.0, 'DR', 'GATE', 0);
    S.D('D2', 'DR', 'CL', SK, 2.2, -1.6); S.C('C2', 'CL', 'VIN', 10e-9, 3.2, -0.9, 'v'); S.R('R2', 'CL', 'VIN', 1500, 3.9, -0.9, 'v');
    S.D('D1', 'SA', 'OUT', SK, 3.4, 0.3);
    S.C('C1', 'OUT', 0, 100e-6, 4.4, 1.8, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 5.1, 1.8, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VDR', vout: 5, col: 0.2, row: 4.4, cc: 680e-9 });
    S.v('V out', 'OUT').v('V drain', 'DR').v('V clamp', 'CL').v('V comp', 'COMP').i('I M1', 'M1');
    S.note('V drain peaks at Vin plus the reflected output plus the clamp voltage; V comp is the duty control.');
  });

  def({ slug: 'forward-converter-voltage-mode-regulator', category: cat, name: 'Discrete forward regulator with reset winding, 48 V to 5 V',
    description: 'During the on-time the transformer passes power straight to the output LC filter through D1; the tertiary winding returns the magnetising energy to the 48 V input through D3 when M1 turns off. The discrete voltage-mode loop adjusts the duty (about 21 %) so that V out = D × 0.5 × 48 V holds 5.0 V into 5 Ω.',
    sim: conv(0.006, 110, 4e-7, 2.5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'GATE', 'VDR'] });
    S.DC('V1', 'VIN', 48, 0, 0); S.DC('VD', 'VDR', 10, 0, 1.6);
    S.p('T1', 'xfmr_multi', 2.0, 0.5, 'r', ['VIN', 'DR', 'SA', 0, 0, 'RS'], { lp: 2e-3, ratio: 0.5, ratio2: 1, k: 0.9995 }, 'dual');
    S.D('D3', 'RS', 'VIN', SK, 2.2, -1.6, 'h');
    NMOSX(S, 'M1', 1.0, 2.2, 'DR', 'GATE', 0);
    S.R('RN', 'SA', 'NS', 47, 3.0, -1.6); S.C('CN', 'NS', 0, 1e-9, 3.8, -1.6, 'v');
    S.D('D1', 'SA', 'X', SK, 3.3, -0.3, 'h');
    S.D('D2', 0, 'X', SK, 3.8, 1.4, 'v');
    S.L('L1', 'X', 'OUT', 100e-6, 4.4, -0.3, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 5.2, 1.4, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 5, 5.9, 1.4, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VDR', vout: 5, col: 0.2, row: 4.6, cc: 470e-9, soft: 0.8e-3 });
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
    description: 'A comparator makes one PWM pulse per sawtooth period (200 kHz); a D flip-flop wired as a toggle alternates the pulses between the two N-channel switches through AND gates fed from a delayed copy of the PWM, so each switch runs at 100 kHz with at most 50 % duty and they never overlap. The centre-tapped 12 V primary and a bridge on the secondary give 5.0 V into 10 Ω.',
    sim: conv(0.0035, 40, 4e-7, 1.5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VCT', 'VCC', 'PWM', 'PWMD'] });
    S.DC('V1', 'VCT', 12, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.p('T1', 'xfmr_multi', 2.2, 0.5, 'r', ['DA', 'VCT', 'DB', 'SA', 'SB'], { lp: 200e-6, ratio: 0.75, k: 0.999 }, 'ct_pri');
    NMOSX(S, 'M1', 1.0, 2.4, 'DA', 'XA', 0, NML); NMOSX(S, 'M2', 2.4, 2.4, 'DB', 'XB', 0, NML);
    S.D('D1', 'SA', 'P', SK, 3.5, -0.9, 'h'); S.D('D2', 'SB', 'P', SK, 3.5, 1.9, 'h');
    S.D('D3', 0, 'SA', SK, 4.3, 0.2, 'v'); S.D('D4', 0, 'SB', SK, 4.9, 0.2, 'v');
    S.R('RN1', 'DA', 'NA', 33, 1.0, -1.2); S.C('CN1', 'NA', 0, 1e-9, 0.3, -1.2, 'v'); S.R('RN2', 'DB', 'NB', 33, 2.4, -1.2); S.C('CN2', 'NB', 0, 1e-9, 3.0, -1.2, 'v');
    S.L('L1', 'P', 'OUT', 47e-6, 5.4, -0.9, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 6.0, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 6.7, 1.0, 'v');
    errAmp(S, { out: 'OUT', vout: 5, col: 0.2, row: 5.2, cc: 150e-9, soft: 0.8e-3 });
    pwm(S, { gate: 'PWM', sup: 'VCC', col: 3.6, row: 5.2, fsw: 2e5 });
    steer(S, 7, 4.6);
    S.v('V out', 'OUT').v('V drain A', 'DA').v('V drain B', 'DB').v('V pwm', 'PWM').i('I L1', 'L1');
    S.note('Drain A and drain B pulse alternately (toggle flip-flop); each switch conducts at most half of the 200 kHz PWM periods.');
  });

  def({ slug: 'half-bridge-voltage-mode-regulator', category: cat, name: 'Discrete half-bridge regulator with floating gate drives, 24 V to 5 V',
    description: 'Two capacitors split the 24 V input into a 12 V midpoint; the high- and low-side N-channel switches alternately connect one end of the primary (through a DC-blocking capacitor) to the rails, so the transformer sees ±12 V. The PWM comparator, toggle flip-flop and AND gates steer the pulses, floating 10 V sources drive the gates, and the loop holds 5.0 V into 10 Ω.',
    sim: conv(0.0035, 40, 4e-7, 1.5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'VCC', 'PWM', 'PWMD', 'MID'] });
    S.DC('V1', 'VIN', 24, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.C('CA', 'VIN', 'MID', 100e-6, 1.0, -0.8, 'v'); S.C('CB', 'MID', 0, 100e-6, 1.0, 2.2, 'v');
    S.R('RA', 'VIN', 'MID', 1e6, 0.4, -0.8, 'v'); S.R('RB', 'MID', 0, 1e6, 0.4, 2.2, 'v');
    NMOSX(S, 'M1', 2.2, -0.5, 'VIN', 'GH', 'SW'); NMOSX(S, 'M2', 2.2, 2.7, 'SW', 'GL', 0);
    drv(S, 'E1', 'GH', 'SW', 'XA', 3.4, -1.6); drv(S, 'E2', 'GL', 0, 'XB', 3.4, 3.8);
    S.C('C3', 'SW', 'PA', 1e-6, 3.1, 0.5);
    S.p('T1', 'xfmr_multi', 4.0, 0.5, 'r', ['PA', 'MID', 'SA', 0, 'SB'], { lp: 1e-3, ratio: 1, k: 0.999 }, 'ct');
    S.D('D1', 'SA', 'P', SK, 5.0, -0.9, 'h'); S.D('D2', 'SB', 'P', SK, 5.0, 1.9, 'h');
    S.R('RN1', 'SA', 'NA', 33, 4.6, -2.2); S.C('CN1', 'NA', 0, 1e-9, 4.0, -2.2, 'v'); S.R('RN2', 'SB', 'NB', 33, 4.6, 3.2); S.C('CN2', 'NB', 0, 1e-9, 4.0, 3.2, 'v');
    S.L('L1', 'P', 'OUT', 47e-6, 5.7, -0.9, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 6.3, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 7.0, 1.0, 'v');
    errAmp(S, { out: 'OUT', vout: 5, col: 0.2, row: 5.6, cc: 68e-9, soft: 0.8e-3 });
    pwm(S, { gate: 'PWM', sup: 'VCC', col: 3.6, row: 5.6, fsw: 2e5 });
    steer(S, 7, 5.0);
    S.v('V out', 'OUT').v('V sw', 'SW').v('V primary', 'PA').v('V pwm', 'PWM').i('I L1', 'L1');
    S.note('V sw alternates between 24 V and 0, the primary (V primary) sees +-12 V because C3 blocks the DC.');
  });

  def({ slug: 'full-bridge-voltage-mode-regulator', category: cat, name: 'Discrete full-bridge regulator, diagonal switching, 48 V to 5 V',
    description: 'Four N-channel switches drive the primary in both directions: M1 and M4 conduct on one phase, M2 and M3 on the other, so the 1 µF blocking capacitor and the transformer see ±48 V pulses. The PWM, toggle flip-flop and AND steering make the diagonals alternate with dead time between, floating 10 V sources stand for the gate-drive transformers, and the loop regulates 5.0 V into 10 Ω.',
    sim: conv(0.0035, 60, 4e-7, 1.5e-4) }, c => {
    const S = sch(c, { ...O.sch, labels: ['VIN', 'VCC', 'PWM', 'PWMD', 'XA', 'XB'] });
    S.DC('V1', 'VIN', 48, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    NMOSX(S, 'M1', 1.6, -0.6, 'VIN', 'G1', 'LA'); NMOSX(S, 'M3', 1.6, 2.6, 'LA', 'G3', 0);
    NMOSX(S, 'M2', 3.2, -0.6, 'VIN', 'G2', 'RA'); NMOSX(S, 'M4', 3.2, 2.6, 'RA', 'G4', 0);
    drv(S, 'E1', 'G1', 'LA', 'XA', 0.4, -1.8); drv(S, 'E3', 'G3', 0, 'XB', 0.4, 4.2);
    drv(S, 'E2', 'G2', 'RA', 'XB', 3.2, -1.8); drv(S, 'E4', 'G4', 0, 'XA', 3.2, 4.2);
    S.C('C3', 'LA', 'PA', 1e-6, 4.6, -0.7, 'h');
    S.p('T1', 'xfmr', 5.6, 0.5, 'r', ['PA', 'RA', 'SA', 'SB'], { lp: 1e-3, ratio: 0.25, k: 0.999 });
    S.D('D1', 'SA', 'P', SK, 6.6, -0.9, 'h'); S.D('D2', 'SB', 'P', SK, 6.6, 1.9, 'h');
    S.D('D3', 0, 'SA', SK, 7.3, 0.2, 'v'); S.D('D4', 0, 'SB', SK, 7.9, 0.2, 'v');
    S.R('RN1', 'SA', 'NA', 33, 6.4, -2.2); S.C('CN1', 'NA', 0, 1e-9, 5.8, -2.2, 'v');
    S.L('L1', 'P', 'OUT', 47e-6, 8.1, -0.9, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 8.8, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 9.5, 1.0, 'v');
    errAmp(S, { out: 'OUT', vout: 5, col: 0.2, row: 5.8, cc: 150e-9, soft: 0.8e-3 });
    pwm(S, { gate: 'PWM', sup: 'VCC', col: 3.6, row: 5.8, fsw: 2e5 });
    steer(S, 7, 5.2);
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
