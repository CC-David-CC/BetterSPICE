import { sch, NM, NML, PM, OP } from './_an.mjs';
import { cat, SK, A, CMP, NMOSX, PMOSH, G, conv, errAmp, pwm, vmCtl, dly, drv } from './_reg.mjs';

// Discrete regulators, part 4: transients, interleaving, lockout, peak-current flyback, ripple injection.
const OPT = { W: 13, H: 12, gap: 6 };

export default function (def) {
  def({ slug: 'buck-regulator-line-and-load-step', category: cat, name: 'Discrete buck regulator: response to a line step and a load step',
    description: 'The P-channel voltage-mode buck of the first example, now with two disturbances: at 4 ms the input steps from 12 V to 15 V and at 8 ms a second 5 Ω load (a switch and a resistor) doubles the output current from 1 A to 2 A. The integrating loop pulls the 5 V output back after each step, but a plain voltage-mode loop has no input feed-forward: the 20 % line step makes the output overshoot to about 7 V for a moment, while the load step only pulls it down to 4.45 V; both recover to 5.00 V within about 1.5 ms. (A peak current-mode loop, like the flyback in this folder, rejects line steps at once.)',
    sim: conv(0.012, 18, 2e-7, 5e-4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VIN', 'GATE'] });
    S.V('V1', 'vpwl', 'VIN', 0, { points: [[0, 12], [4e-3, 12], [4.02e-3, 15], [1, 15]] }, 0, 0);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.D('D1', 0, 'SW', SK, 2.4, 0.6, 'v');
    S.L('L1', 'SW', 'OUT', 47e-6, 3.2, -0.8, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.6, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 4.9, 0.6, 'v');
    S.p('SL', 'vswitch', 5.6, -0.8, 'r', ['OUT', 'L2', 'LD', 0], { von: 2.5, voff: 2.0, ron: 0.01, roff: 1e12 }); S.R('RL2', 'L2', 0, 5, 6.4, 0.6, 'v');
    S.V('VL', 'vpwl', 'LD', 0, { points: [[0, 0], [8e-3, 0], [8.0001e-3, 5], [1, 5]] }, 5.6, 2.6);
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: 5, col: 0.2, row: 3.4, flip: true });
    S.v('V out', 'OUT').v('V in', 'VIN').v('V load', 'LD').i('I L1', 'L1');
    S.note('Line step 12 V to 15 V at 4 ms, load step 1 A to 2 A at 8 ms. V out jumps to about 7 V after the line step (no feed-forward) and dips to 4.45 V after the load step, then the integrator restores 5.0 V.');
  });

  def({ slug: 'boost-regulator-load-step', category: cat, name: 'Discrete boost regulator: response to a load step',
    description: 'The 5 V to 12 V voltage-mode boost with a 24 Ω load (0.5 A) gets a second 24 Ω load at 8 ms (1 A in total). The boost converter\'s right-half-plane zero makes its reply to a load step slower than a buck\'s: the output dips by a few hundred millivolts and the slow integrator brings it back to 12.0 V within a few milliseconds.',
    sim: { dt: 4e-7, speed: 5e-4, vRange: 16, simulate: { stop: 0.012, maxStep: 4e-7 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VIN', 'GATE', 'VCC'] });
    S.DC('V1', 'VIN', 5, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.L('L1', 'VIN', 'SW', 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.4, 0.5, 'SW', 'GATE', 0, NML);
    S.D('D1', 'SW', 'OUT', SK, 3.2, -0.9);
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.5, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 24, 4.9, 0.5, 'v');
    S.p('SL', 'vswitch', 5.6, -0.9, 'r', ['OUT', 'L2', 'LD', 0], { von: 2.5, voff: 2.0, ron: 0.01, roff: 1e12 }); S.R('RL2', 'L2', 0, 24, 6.4, 0.5, 'v');
    S.V('VL', 'vpwl', 'LD', 0, { points: [[0, 0], [8e-3, 0], [8.0001e-3, 5], [1, 5]] }, 5.6, 2.6);
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VCC', vout: 12, col: 0.2, row: 3.4, cc: 680e-9 });
    S.v('V out', 'OUT').v('V load', 'LD').i('I L1', 'L1');
    S.note('Load step 0.5 A to 1 A at 8 ms. V out sags and recovers to 12 V; I L1 doubles from about 1.2 A to 2.4 A.');
  });

  def({ slug: 'interleaved-two-phase-buck-pmos', category: cat, name: 'Two-phase interleaved buck from discrete parts (sawtooth shifted by 180 degrees)',
    description: 'Two P-channel buck legs share one error amplifier and one output capacitor, but their PWM comparators see sawtooth waves 180 degrees apart, so the two 22 µH inductor currents are staggered by half a period and their ripples partly cancel at the output: the output ripple is far lower and its frequency doubles. 12 V to 5 V into 2.5 Ω (2 A), about 1 A per phase.',
    sim: conv(0.012, 14, 4e-7, 5e-4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VIN', 'GATE', 'GATE2'] });
    S.DC('V1', 'VIN', 12, 0, 0);
    PMOSH(S, 'M1', 1.6, -1.6, 'SW1', 'GATE', 'VIN'); S.D('D1', 0, 'SW1', SK, 2.4, -0.4, 'v'); S.L('L1', 'SW1', 'OUT', 22e-6, 3.2, -1.6, 'h', { dcr: 0.03 });
    PMOSH(S, 'M2', 1.6, 1.4, 'SW2', 'GATE2', 'VIN'); S.D('D2', 0, 'SW2', SK, 2.4, 2.6, 'v'); S.L('L2', 'SW2', 'OUT', 22e-6, 3.2, 1.4, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.4, 0.4, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 2.5, 5.1, 0.4, 'v');
    errAmp(S, { out: 'OUT', vout: 5, col: 0.2, row: 4.6, cc: 150e-9 });
    pwm(S, { gate: 'GATE', sup: 'VIN', col: 3.6, row: 4.6, flip: true });
    pwm(S, { gate: 'GATE2', sup: 'VIN', col: 3.6, row: 6.6, flip: true, id: '2', phase: 180 });
    S.v('V out', 'OUT').v('V sw1', 'SW1').v('V sw2', 'SW2').i('I L1', 'L1').i('I L2', 'L2');
    S.note('RAMP and RAMP2 are 180 degrees apart. I L1 and I L2 are staggered by 5 us; their sum, the load current, has a much smaller ripple.');
  });

  def({ slug: 'buck-undervoltage-lockout-comparator', category: cat, name: 'Discrete buck with an undervoltage-lockout comparator',
    description: 'A divider and a comparator with 0.3 V of hysteresis watch the input: below about 8 V the comparator holds the error-amplifier output at ground through a switch, the duty is zero and the output stays off even though the reference is already ramping. The input rises from 0 to 12 V over 6 ms; the regulator starts only after 8 V is reached (at about 4 ms) and then the output rises to 5.0 V.',
    sim: conv(0.014, 14, 2e-7, 7e-4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VIN', 'GATE', 'VCC', 'UV'] });
    S.V('V1', 'vpwl', 'VIN', 0, { points: [[0, 0], [6e-3, 12], [1, 12]] }, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.D('D1', 0, 'SW', SK, 2.4, 0.6, 'v');
    S.L('L1', 'SW', 'OUT', 47e-6, 3.2, -0.8, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.6, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 4.9, 0.6, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: 5, col: 0.2, row: 3.4, flip: true, soft: 10e-3 });
    S.R('RU1', 'VIN', 'VD', 22000, 7.0, -0.8, 'v'); S.R('RU2', 'VD', 0, 10000, 7.0, 1.2, 'v'); S.DC('VU', 'REFU', 2.5, 7.8, 1.6);
    S.p('UUV', 'comparator', 8.4, 0.2, 'r', ['REFU', 'VD', 'UV', 'VCC', 0], { hyst: 0.3, tpd: 1e-6 });
    S.p('SUV', 'vswitch', 9.8, 1.4, 'r', ['COMP', 0, 'UV', 0], { von: 2.5, voff: 2.0, ron: 0.01, roff: 1e12 });
    S.v('V out', 'OUT').v('V in', 'VIN').v('V uv', 'UV').v('V comp', 'COMP');
    S.note('UV is high while VIN < 8 V (VD < 2.5 V): the switch holds V comp at 0 V, no pulses reach the P-channel switch.');
  });

  // peak current mode flyback: clock sets the NOR latch, the sense comparator resets it
  def({ slug: 'flyback-peak-current-mode-sr-latch', category: cat, name: 'Discrete peak current-mode flyback: clock, NOR latch, sense resistor and comparators',
    description: 'Each 100 kHz clock pulse sets a NOR latch and turns the N-channel switch on; the primary current ramps up through a 0.2 Ω sense resistor until its voltage reaches a threshold set by the error amplifier (COMP / 10) and a comparator resets the latch. The energy per cycle is therefore controlled directly, the loop needs only an integrator, and the line variation is rejected at once. 24 V to 5.0 V into 10 Ω (RCD clamp on the primary).',
    sim: conv(0.012, 60, 2e-7, 5e-4) }, c => {
    const S = sch(c, { ...OPT, labels: ['VIN', 'GATE', 'VCC', 'CLK', 'QB', 'RST'] });
    S.DC('V1', 'VIN', 24, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.p('T1', 'xfmr', 2.0, 0.3, 'r', ['VIN', 'DR', 0, 'SA'], { lp: 50e-6, ratio: 0.5, k: 0.99 });
    NMOSX(S, 'M1', 1.2, 2.0, 'DR', 'GATE', 'SNS', NML); S.R('RS', 'SNS', 0, 0.2, 1.2, 3.4, 'v');
    S.D('D2', 'DR', 'CL', SK, 2.2, -1.6); S.C('C2', 'CL', 'VIN', 10e-9, 3.2, -0.9, 'v'); S.R('R2', 'CL', 'VIN', 1500, 3.9, -0.9, 'v');
    S.D('D1', 'SA', 'OUT', SK, 3.4, 0.3);
    S.C('C1', 'OUT', 0, 100e-6, 4.4, 1.8, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 10, 5.1, 1.8, 'v');
    errAmp(S, { out: 'OUT', vout: 5, col: 0.2, row: 5.0, cc: 220e-9 });
    S.R('RC1', 'COMP', 'CP', 9000, 3.8, 4.2); S.R('RC2', 'CP', 0, 1000, 3.8, 5.8, 'v');
    CMP(S, 'U1', 5.6, 5.2, ['SNS', 'CP', 'RST', 'VCC', 0]);
    S.V('VCLK', 'vpulse', 'CLK', 0, { v1: 0, v2: 5, delay: 5e-7, width: 3e-7, period: 1e-5, rise: 1e-8, fall: 1e-8 }, 0.4, 7.0);
    G(S, 'N1', 'nor2', 7.6, 4.6, ['RST', 'QB', 'GATE']); G(S, 'N2', 'nor2', 7.6, 6.0, ['CLK', 'GATE', 'QB']);
    S.v('V out', 'OUT').v('V sense', 'SNS').v('V cp', 'CP').v('V drain', 'DR').i('I M1', 'M1');
    S.note('V sense (0.2 ohm x primary current) rising to V cp ends each on-time. The clamp D2 / C2 / R2 absorbs the leakage spike.');
  });

  def({ slug: 'interleaved-two-phase-boost-nmos', category: cat, name: 'Two-phase interleaved boost from discrete parts',
    description: 'Two boost legs (47 µH, logic-level N-channel switch and Schottky diode each) share the 100 µF output capacitor and one voltage-mode loop; their sawtooth waves are 180 degrees apart, so the input current ripple and the output ripple are smaller than with a single phase and each leg handles only half of the 1 A load current. 5 V to 12 V into 12 Ω.',
    sim: { dt: 4e-7, speed: 5e-4, vRange: 16, simulate: { stop: 0.012, maxStep: 4e-7 } } }, c => {
    const S = sch(c, { ...OPT, labels: ['VIN', 'GATE', 'GATE2', 'VCC'] });
    S.DC('V1', 'VIN', 5, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.L('L1', 'VIN', 'SW1', 47e-6, 1.6, -1.8, 'h', { dcr: 0.03 }); NMOSX(S, 'M1', 2.4, -0.6, 'SW1', 'GATE', 0, NML); S.D('D1', 'SW1', 'OUT', SK, 3.2, -1.8);
    S.L('L2', 'VIN', 'SW2', 47e-6, 1.6, 1.4, 'h', { dcr: 0.03 }); NMOSX(S, 'M2', 2.4, 2.8, 'SW2', 'GATE2', 0, NML); S.D('D2', 'SW2', 'OUT', SK, 3.2, 1.4);
    S.C('C1', 'OUT', 0, 100e-6, 4.4, 0.4, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 12, 5.1, 0.4, 'v');
    errAmp(S, { out: 'OUT', vout: 12, col: 0.2, row: 5.0, cc: 680e-9 });
    pwm(S, { gate: 'GATE', sup: 'VCC', col: 3.6, row: 5.0 });
    pwm(S, { gate: 'GATE2', sup: 'VCC', col: 3.6, row: 7.0, id: '2', phase: 180 });
    S.v('V out', 'OUT').v('V sw1', 'SW1').v('V sw2', 'SW2').i('I L1', 'L1').i('I L2', 'L2');
    S.note('The two inductor currents are staggered by half a period; each carries about 0.6 A of the 1.2 A input current.');
  });
}

const last = (R, net, a, b, want, tol, what = net) => { const w = R.win(net, a, b); return Math.abs(w.mean - want) <= tol ? [] : [`${what} mean ${w.mean.toFixed(3)} V over ${a}..${b}, expected ${want} +- ${tol}`]; };
export const checks = {
  'buck-regulator-line-and-load-step': R => {
    const a = R.win('OUT', 3.5e-3, 4e-3), b = R.win('OUT', 4.02e-3, 6e-3), c = R.win('OUT', 7.5e-3, 8e-3), d = R.win('OUT', 8.0e-3, 10e-3), e = R.win('OUT', 11.5e-3, 12e-3);
    R.logs.push(`before the line step ${a.mean.toFixed(3)} V; after it: peak ${b.max.toFixed(3)} V; settled ${c.mean.toFixed(3)} V; load step: lowest ${d.min.toFixed(3)} V; final ${e.mean.toFixed(3)} V`);
    return [...(Math.abs(a.mean - 5) < 0.15 ? [] : [`before step ${a.mean}`]), ...(b.max > 5.5 && b.max < 7.5 ? [] : [`line step overshoot ${b.max}`]), ...(Math.abs(c.mean - 5) < 0.1 ? [] : [`after line ${c.mean}`]), ...(d.min > 4.3 && d.min < 4.7 ? [] : [`load dip ${d.min}`]), ...(Math.abs(e.mean - 5) < 0.12 ? [] : [`final ${e.mean}`])];
  },
  'boost-regulator-load-step': R => { const a = R.win('OUT', 7.5e-3, 8e-3), d = R.win('OUT', 8.0e-3, 10e-3), e = R.win('OUT', 11.5e-3, 12e-3); R.logs.push(`before ${a.mean.toFixed(3)} V; load step lowest ${d.min.toFixed(3)} V; final ${e.mean.toFixed(3)} V`); return [...(Math.abs(a.mean - 12) < 0.3 ? [] : [`before ${a.mean}`]), ...(d.min > 10 ? [] : [`dip ${d.min}`]), ...(Math.abs(e.mean - 12) < 0.35 ? [] : [`final ${e.mean}`])]; },
  'interleaved-two-phase-buck-pmos': R => { const o = R.win('OUT', 0.011, 0.012), a = R.win('I(L1)', 0.011, 0.012), b = R.win('I(L2)', 0.011, 0.012); R.logs.push(`Vout ${o.mean.toFixed(3)} V ripple ${(o.max - o.min).toFixed(4)} V p-p; I L1 mean ${a.mean.toFixed(3)} A, I L2 mean ${b.mean.toFixed(3)} A`); return [...(Math.abs(o.mean - 5) < 0.12 ? [] : [`Vout ${o.mean}`]), ...(Math.abs(a.mean - b.mean) < 0.15 ? [] : [`unbalanced ${a.mean} ${b.mean}`]), ...(a.mean + b.mean > 1.8 && a.mean + b.mean < 2.2 ? [] : [`total current ${a.mean + b.mean}`])]; },
  'buck-undervoltage-lockout-comparator': R => { const a = R.win('OUT', 0.003, 0.0035), e = R.win('OUT', 0.0135, 0.014); const up = R.edges('UV', 'fall', 2.5); R.logs.push(`OUT before lockout release ${a.max.toFixed(3)} V max; UV releases at t = ${up.map(t => (t * 1e3).toFixed(2)).join(', ')} ms (VIN = ${up.map(t => (12 * t / 6e-3).toFixed(2)).join(', ')} V); final ${e.mean.toFixed(3)} V`); return [...(a.max < 0.15 ? [] : [`output ${a.max} V while locked out`]), ...(up.length && Math.abs(12 * up[0] / 6e-3 - 8) < 0.5 ? [] : ['lockout release not near 8 V']), ...(Math.abs(e.mean - 5) < 0.15 ? [] : [`final ${e.mean}`])]; },
  'flyback-peak-current-mode-sr-latch': R => last(R, 'OUT', 0.011, 0.012, 5, 0.15),
  'interleaved-two-phase-boost-nmos': R => { const o = R.win('OUT', 0.011, 0.012), a = R.win('I(L1)', 0.011, 0.012), b = R.win('I(L2)', 0.011, 0.012); R.logs.push(`Vout ${o.mean.toFixed(3)} V ripple ${(o.max - o.min).toFixed(4)} V p-p; I L1 mean ${a.mean.toFixed(3)} A, I L2 mean ${b.mean.toFixed(3)} A`); return [...(Math.abs(o.mean - 12) < 0.3 ? [] : [`Vout ${o.mean}`]), ...(Math.abs(a.mean - b.mean) < 0.2 ? [] : [`unbalanced ${a.mean} ${b.mean}`])]; },
};
