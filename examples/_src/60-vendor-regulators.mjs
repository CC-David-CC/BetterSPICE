// Vendor-chip regulators: complete switching regulators built around a real vendor controller model from the model library
// (a `subckt` part: Simulate runs the vendor's model in ngspice). The power stage is discrete. Every design is worked out in the
// notes (examples/_notes/vendor-chip-regulators.json) and checked below against the numbers measured from the run.
import { sch, NM, eng } from './_k.mjs';
import { chip } from './_vendor.mjs';
import { CAT, TAGS, HVFET, FET100, ZEN12, FRD, SK100, SK60, RECT, wd, CONV, arr, stat, want, below, above, mul, freq, duty, widths, pf, galvanic, loopAt, loopMargins } from './_vh.mjs';
export const acChecks = {};

export const checks = {};

/** Isolated feedback: divider, TL431 (vendor model), type 2 network Rz/Cz, LED resistor and the SFH615A-4 optocoupler (vendor model).
 *  Places them at (c0, r0); the LED side lives on `out` / `sg` (secondary ground), the transistor pulls `comp` to primary ground. */
function isoFb(S, o) {
  const { out, sg, comp, c0, r0, rtop = 9.53e3, rbot = 2.49e3, rz = 4.7e3, cz = 47e-9, rled = 470, rb = 1e3 } = o;
  S.R('RS1', out, 'FB2', rtop, c0, r0 - 1.4, 'v'); S.R('RS2', 'FB2', sg, rbot, c0, r0 + 3.4, 'v');
  chip(S, 'U2', 'TL431', c0 + 1.4, r0 + 1.8, [['K', 'KN', 'l'], ['A', sg, 'b'], ['REF', 'FB2', 'r']]);
  S.R('RZ', 'FB2', 'KZ', rz, c0 + 3.4, r0 + 1.8, 'h'); S.C('CZ', 'KZ', 'KN', cz, c0 + 3.4, r0 + 3.0, 'h', { esr: 0.05 });
  S.R('RLED', out, 'OA', rled, c0 + 1.8, r0 - 1.2, 'h');
  chip(S, 'OPT', 'SFH615A_4', c0 + 1.4, r0 - 0.4, [['A', 'OA', 'l'], ['K', 'KN', 'b'], ['COL', comp, 'r'], ['E', 0, 'r']]);
  S.R('RB', out, 'KN', rb, c0 + 2.2, r0 + 4.2, 'v');
}


// ---- checks (run by tools/validate-examples/behave.mjs on the headless Simulate result: the vendor model in ngspice)
checks['sepic-uc3843-12v-slope-compensation'] = (R) => {
  const t0 = 4e-3, t1 = 5e-3, out = arr(R, 'OUT'), vin = arr(R, 'VIN'), gate = arr(R, 'GATE'), sw = arr(R, 'SW');
  const iin = R.get('I(V1)'), vo = stat(R, out, t0, t1), vi = stat(R, vin, t0, t1);
  const pin = -stat(R, mul(vin, iin), t0, t1).mean, pout = vo.rms ** 2 / 12;
  const d = duty(R, gate, 5, t0, t1), ws = widths(R, gate, 5, 4.6e-3, t1), mean = ws.reduce((a, b) => a + b, 0) / ws.length;
  const alt = Math.max(...ws.map((w, i) => i ? Math.abs(w - ws[i - 1]) : 0));
  return [
    ...want(R, 'output voltage', vo.mean, 12.0, 0.25, ' V'),
    ...below(R, 'output ripple p-p', vo.pp, 0.6, ' V'),
    ...want(R, 'switching frequency', freq(R, gate, 5, t0, t1) / 1e3, 101, 8, ' kHz'),
    ...want(R, 'duty', d, 0.527, 0.04),
    ...want(R, 'efficiency', pout / pin, 0.92, 0.05),
    ...below(R, 'switch node peak', stat(R, sw, t0, t1).max, 100, ' V (the 100 V rating)'),
    ...below(R, 'largest pulse-width change from one cycle to the next', alt * 1e9, 300, ' ns'),
    ...below(R, 'input voltage error', Math.abs(vi.mean - 12), 0.05, ' V'),
  ];
};


checks['buck-tps40195-type3-loop-measured'] = (R) => {
  const out = arr(R, 'OUT'), pre = stat(R, out, 1.0e-3, 1.45e-3), dip = stat(R, out, 1.5e-3, 1.8e-3), late = stat(R, out, 2.7e-3, 3.0e-3), rel = stat(R, out, 2.5e-3, 2.7e-3);
  return [
    ...want(R, 'output voltage before the step', pre.mean, 3.3, 0.03, ' V'),
    ...want(R, 'dip after the 2.5 to 5 A step', pre.mean - dip.min, 0.08, 0.04, ' V'),
    ...below(R, 'settled error 1.2 ms after the step', Math.abs(late.mean - 3.3), 0.005, ' V'),
    ...below(R, 'release overshoot', rel.max - pre.mean, 0.15, ' V'),
  ];
};
acChecks['buck-tps40195-type3-loop-measured'] = (A) => {
  const m = loopMargins(A, 'OUT', 'N'), [g200] = loopAt(A, 'OUT', 'N', 200);
  A.logs.push(`crossover ${(m.fx / 1e3).toFixed(1)} kHz, phase margin ${m.pm.toFixed(1)} deg, gain margin ${m.gm.toFixed(1)} dB, gain at 200 Hz ${g200.toFixed(1)} dB`);
  return [
    ...(m.fx > 35e3 && m.fx < 60e3 ? [] : [`crossover ${m.fx} Hz, expected 35 to 60 kHz`]),
    ...(m.pm > 50 && m.pm < 75 ? [] : [`phase margin ${m.pm} deg, expected 50 to 75`]),
    ...(m.gm > 8 ? [] : [`gain margin ${m.gm} dB, expected above 8`]),
    ...(g200 > 28 ? [] : [`gain at 200 Hz ${g200} dB, expected above 28`]),
  ];
};


checks['boost-uc3843-12v-24v-current-limit'] = (R) => {
  const t0 = 8e-3, t1 = 10e-3, out = arr(R, 'OUT'), vin = arr(R, 'VIN'), gate = arr(R, 'GATE'), sw = arr(R, 'SW');
  const vo = stat(R, out, t0, t1), pin = -stat(R, mul(vin, R.get('I(V1)')), t0, t1).mean, il = stat(R, R.get('I(L1)'), t0, t1);
  const pout = vo.rms ** 2 / 24;
  return [
    ...want(R, 'output voltage', vo.mean, 24.1, 0.4, ' V'),
    ...below(R, 'output ripple p-p', vo.pp, 0.5, ' V'),
    ...want(R, 'switching frequency', freq(R, gate, 5, t0, t1) / 1e3, 101.4, 8, ' kHz'),
    ...want(R, 'duty', duty(R, gate, 5, t0, t1), 0.53, 0.04),
    ...want(R, 'efficiency', pout / pin, 0.93, 0.05),
    ...below(R, 'switch node peak', stat(R, sw, t0, t1).max, 100, ' V (the 100 V rating)'),
    ...below(R, 'peak inductor current', il.max, 3.3, ' A (3 A limit plus the leading-edge overshoot)'),
  ];
};

export default function (def) {
  // ---------------------------------------------------------------------------------------------------------------------
  // 1. Offline flyback, 230 V AC to 12 V / 2 A, UC3843 + TL431 + optocoupler
  def({ slug: 'offline-flyback-uc3843-230vac-12v', category: CAT, tags: TAGS, name: 'Isolated offline flyback, 230 V AC to 12 V 2 A (UC3843, TL431, optocoupler)',
    description: 'A complete mains flyback: bridge and bulk capacitor, a UC3843 current-mode controller (vendor model) at about 100 kHz, an 8:1 transformer with a bias winding, a 650 V MOSFET with an RCD clamp, a Schottky output stage with an LC filter, and TL431 plus optocoupler feedback with a type 2 compensation. The secondary ground is joined to the primary ground only through a Y capacitor.',
    sim: { ...CONV(450, 40e-3, 2e-7), simulate: { stop: 40e-3, maxStep: 2e-7, options: 'reltol=3e-3 abstol=1e-9 vntol=1e-4' } } }, c => {
    const S = sch(c, { W: 14, H: 12, names: ['DR', 'OUT', 'SGND', 'VCC', 'HV', 'COMP', 'GATE', 'CS', 'VREF', 'KN', 'FB2'], labels: ['KN', 'FB2', 'VREF', 'COMP', 'GATE', 'CS', 'RTCT', 'VCC', 'SGND', 'OUT'], gap: 5 });
    S.V('VAC', 'vsin', 'ACL', 'ACN', { amp: 325.3, freq: 50 }, 0, 1);
    S.R('RIN', 'ACL', 'AC1', 4.7, 1.2, 0, 'h');
    S.C('CX', 'AC1', 'ACN', 100e-9, 1.2, 2, 'v');
    S.R('RN', 'ACN', 0, 10e6, 0.4, 2.6, 'v');
    S.D('D1', 'AC1', 'HV', RECT, 2.0, 0, 'h'); S.D('D2', 'ACN', 'HV', RECT, 2.4, 0.6, 'h');
    S.D('D3', 0, 'AC1', RECT, 2.0, 2, 'h'); S.D('D4', 0, 'ACN', RECT, 2.4, 2.6, 'h');
    S.C('CB', 'HV', 0, 68e-6, 3.6, 2, 'v', { esr: 0.4 });
    S.R('RST', 'HV', 'VCC', 47e3, 3.6, 0, 'v');
    S.C('CV', 'VCC', 0, 6.8e-6, 4.6, 2, 'v', { esr: 0.3 });
    S.p('T1', 'xfmr_wdg', 5.6, 1, 'r', ['HV', 'DR', 'SGND', 'SA', 0, 'BA'], {
      windings: [wd('Pri', ['P1', 'P2'], [64], { side: 'l', r: 0.9, llk: 9e-6 }), wd('Sec', ['S1', 'S2'], [8], { side: 'r', r: 0.012, llk: 0.14e-6 }), wd('Bias', ['B1', 'B2'], [10], { side: 'r', r: 0.15, llk: 0.22e-6 })],
      lp: 900e-6, ae: 40e-6 });
    S.D('DB', 'BA', 'VCC', SK100, 6.8, 0, 'h');
    S.D('DCL', 'DR', 'CLP', FRD, 5.6, -1.2, 'h');
    S.C('CCL', 'CLP', 'HV', 4.7e-9, 6.6, -1.2, 'v'); S.R('RCL', 'CLP', 'HV', 27e3, 7.4, -1.2, 'v');
    S.p('M1', 'nmos', 7.0, 3.2, 'r', ['DR', 'G', 'CSN'], HVFET, 'power');
    S.C('COSS', 'DR', 'CSN', 60e-12, 8.0, 3.2, 'v');
    S.R('RG', 'GATE', 'G', 10, 6.0, 4.4, 'h'); S.R('RGS', 'G', 'CSN', 10e3, 6.8, 4.4, 'v');
    S.R('RCS', 'CSN', 0, 1.0, 8.0, 5, 'v');
    S.R('RF', 'CSN', 'CS', 1e3, 8.6, 4, 'h'); S.C('CF', 'CS', 0, 220e-12, 9.4, 5, 'v', { esr: 0.05 });
    chip(S, 'U1', 'uc3843', 4, 4.2, [['Err', 'COMP', 'l'], ['Vfb', 0, 'l'], ['Ifb', 'CS', 'l'], ['Osc', 'RTCT', 'l'], ['Com', 0, 'b'], ['Out', 'GATE', 'r'], ['Vcc', 'VCC', 't'], ['Ref', 'VREF', 'r']]);
    S.R('RT', 'VREF', 'RTCT', 10e3, 2.2, 5.6, 'v'); S.C('CT', 'RTCT', 0, 1.5e-9, 3.0, 5.6, 'v', { esr: 0.02 });
    S.C('CR', 'VREF', 0, 100e-9, 4.0, 5.6, 'v', { esr: 0.05 });
    S.R('RPU', 'VREF', 'COMP', 4.7e3, 1.4, 4.8, 'v'); S.C('CC', 'COMP', 0, 1e-9, 0.6, 5.6, 'v', { esr: 0.05 });
    // secondary
    S.D('DO', 'SA', 'OUTR', SK100, 8.2, 0, 'h');
    S.C('CO', 'OUTR', 'SGND', 1000e-6, 9.4, 1.6, 'v', { esr: 0.03 });
    S.L('LF', 'OUTR', 'OUT', 2.2e-6, 10.2, 0, 'h', { dcr: 0.005 });
    S.C('CF2', 'OUT', 'SGND', 220e-6, 11.2, 1.6, 'v', { esr: 0.05 });
    S.R('RL', 'OUT', 'SGND', 6, 12.2, 1.6, 'v');
    isoFb(S, { out: 'OUT', sg: 'SGND', comp: 'COMP', c0: 11.2, r0: 1.6 });
    S.C('CY', 'SGND', 0, 2.2e-9, 12, 7, 'v');
    S.v('V bulk', 'HV').v('V drain', 'DR').vd('V out', 'OUT', 'SGND').v('V gate', 'GATE').v('V VCC', 'VCC').v('V COMP', 'COMP').i('I primary', 'T1', 'p1');
  });
  // ---------------------------------------------------------------------------------------------------------------------
  // 3. SEPIC, 9 V to 16 V in, 12 V / 1 A out, UC3843 with slope compensation
  def({ slug: 'sepic-uc3843-12v-slope-compensation', category: CAT, tags: TAGS, name: 'SEPIC 9 to 16 V in, 12 V 1 A out, with slope compensation (UC3843)',
    description: 'A SEPIC that works above and below its output: a UC3843 current-mode controller (vendor model) at about 107 kHz drives a low-side MOSFET, two 100 uH inductors and a 10 uF coupling capacitor carry the energy, and a Schottky diode feeds the output. RSL adds a ramp from the oscillator to the current-sense signal. Without it a SEPIC at 9 V in runs above 50 % duty and the current loop alternates between a long and a short pulse.',
    sim: CONV(30, 5e-3, 2e-7) }, c => {
    const S = sch(c, { W: 14, H: 12, names: ['SW', 'OUT', 'VIN', 'COMP', 'GATE'], labels: ['FB', 'VREF', 'COMP', 'GATE', 'CS', 'RTCT', 'VIN'], gap: 4, gapY: 2 });
    S.DC('V1', 'VIN', 12, 0, 1); S.C('CIN', 'VIN', 0, 100e-6, 1, 2, 'v', { esr: 0.05 });
    S.L('L1', 'VIN', 'SW', 100e-6, 2.4, 0, 'h', { dcr: 0.04 });
    S.p('M1', 'nmos', 3.4, 2.2, 'r', ['SW', 'G', 'CSN'], FET100, 'power');
    S.R('RG', 'GATE', 'G', 10, 2.6, 3.4, 'h'); S.R('RGS', 'G', 'CSN', 10e3, 3.4, 3.4, 'v');
    S.R('RCS', 'CSN', 0, 0.33, 4.4, 3.6, 'v');
    S.C('CS1', 'SW', 'B', 10e-6, 4.6, 0, 'h', { esr: 0.01 });
    S.L('L2', 'B', 0, 100e-6, 5.4, 2.2, 'v', { dcr: 0.04 });
    S.D('D1', 'B', 'OUT', SK60, 6.2, 0, 'h');
    S.C('CO', 'OUT', 0, 220e-6, 7.2, 2.2, 'v', { esr: 0.05 }); S.R('RL', 'OUT', 0, 12, 8, 2.2, 'v');
    S.R('R1', 'OUT', 'FB', 38.3e3, 9, 0, 'v'); S.R('R2', 'FB', 0, 10e3, 9, 2.4, 'v');
    chip(S, 'U1', 'uc3843', 3, 5.4, [['Err', 'COMP', 'l'], ['Vfb', 'FB', 'l'], ['Ifb', 'CS', 'l'], ['Osc', 'RTCT', 'l'], ['Com', 0, 'b'], ['Out', 'GATE', 'r'], ['Vcc', 'VIN', 't'], ['Ref', 'VREF', 'r']]);
    S.R('RT', 'VREF', 'RTCT', 10e3, 1.4, 7, 'v'); S.C('CT', 'RTCT', 0, 1.5e-9, 2.2, 7, 'v', { esr: 0.02 }); S.C('CR', 'VREF', 0, 100e-9, 3.0, 7, 'v', { esr: 0.05 });
    S.R('RCP', 'COMP', 'KC', 47e3, 4.4, 5.6, 'h'); S.C('CCP', 'KC', 'FB', 2.2e-9, 5.2, 5.6, 'h', { esr: 0.05 }); S.C('CHF', 'COMP', 'FB', 100e-12, 4.6, 7, 'h', { esr: 0.05 });
    S.R('RSL', 'RTCT', 'KS', 4.7e3, 6, 7, 'h'); S.C('CSL', 'KS', 'CS', 1e-9, 6.4, 8, 'h', { esr: 0.05 }); S.R('RF', 'CSN', 'CS', 1e3, 6.8, 6, 'h'); S.C('CF', 'CS', 0, 220e-12, 7.4, 7, 'v', { esr: 0.05 });
    S.v('V sw', 'SW').v('V out', 'OUT').v('V gate', 'GATE').v('V CS', 'CS').v('V COMP', 'COMP').i('I L1', 'L1').i('I L2', 'L2').i('I in', 'V1');
  });

  // ---------------------------------------------------------------------------------------------------------------------
  // 4. Voltage-mode buck with a type III compensator and its loop gain measured (TPS40195 averaged model)
  def({ slug: 'buck-tps40195-type3-loop-measured', category: CAT, tags: TAGS, name: 'Voltage-mode buck 12 V to 3.3 V 5 A with a type III compensator and its measured loop (TPS40195)',
    description: 'The TPS40195 averaged vendor model supplies the modulator and error amplifier of a voltage-mode synchronous buck, so Simulate can sweep the loop with an AC analysis. L1 and the two output capacitors are discrete, the type III network (R2 C1 C2, R3 C3) puts two zeros at the LC resonance and two poles near 300 kHz. VINJ breaks the loop at the top of the feedback divider: the loop gain is minus V(OUT) over V(N). A load step shows the same loop in the time domain.',
    sim: CONV(5, 3e-3, 2e-7), ac: ['VINJ', 100, 1e6] }, c => {
    const S = sch(c, { W: 14, H: 12, names: ['OUT', 'N', 'FB', 'COMP', 'SWA', 'VIN'], labels: ['FB', 'COMP', 'N', 'VIN', 'GL'], gap: 4, gapY: 2 });
    S.DC('V1', 'VIN', 12, 0, 1); S.C('CIN', 'VIN', 0, 47e-6, 1, 2, 'v', { esr: 0.01 });
    chip(S, 'U1', 'TPS40195AVG', 3, 3, [['FB', 'FB', 'l'], ['COMP', 'COMP', 'l'], ['VIN', 'VIN', 't'], ['VOUT', 'SWA', 'r'], ['GND', 0, 'b']], { accurateOnly: true });
    S.L('L1', 'SWA', 'OUT', 2.2e-6, 5, 2, 'h', { dcr: 0.005 });
    S.C('CO1', 'OUT', 0, 47e-6, 6, 3.4, 'v', { esr: 0.006 }); S.C('CO2', 'OUT', 0, 47e-6, 6.8, 3.4, 'v', { esr: 0.006 });
    S.R('RL', 'OUT', 0, 1.32, 7.6, 3.4, 'v');
    S.R('RLS', 'OUT', 'LD', 1.32, 8.4, 2, 'h'); S.p('M2', 'nmos', 9.4, 3.2, 'r', ['LD', 'GL', 0], FET100, 'power'); S.V('VL', 'vpulse', 'GL', 0, { v1: 0, v2: 10, delay: 1.5e-3, width: 1e-3, period: 1, rise: 1e-7, fall: 1e-7 }, 10.4, 3.4);
    S.V('VINJ', 'vdc', 'OUT', 'N', { v: 0 }, 1.4, 5.4, 'v');
    S.R('RT', 'N', 'FB', 10e3, 2.4, 5.4, 'h'); S.R('RB', 'FB', 0, 2.18e3, 3.4, 6.4, 'v');
    S.R('RZ3', 'N', 'K3', 130, 2.4, 7.4, 'h'); S.C('CZ3', 'K3', 'FB', 2.7e-9, 3.4, 7.4, 'h', { esr: 0.01 });
    S.R('RZ2', 'FB', 'K2', 1.74e3, 4.4, 5.4, 'h'); S.C('CZ1', 'K2', 'COMP', 22e-9, 5.4, 5.4, 'h', { esr: 0.01 }); S.C('CP2', 'FB', 'COMP', 180e-12, 4.4, 7.4, 'h', { esr: 0.01 });
    S.v('V out', 'OUT').v('V N', 'N').v('V COMP', 'COMP').v('V FB', 'FB').i('I L1', 'L1');
  });

  // ---------------------------------------------------------------------------------------------------------------------
  // 4. Boost, 12 V in, 24 V / 1 A out, UC3843 with slope compensation and pulse-by-pulse current limit
  def({ slug: 'boost-uc3843-12v-24v-current-limit', category: CAT, tags: TAGS, name: 'Boost converter 12 V to 24 V 1 A with slope compensation and current limit (UC3843)',
    description: 'A classic peak-current-mode boost: a UC3843 (vendor model) drives a low-side MOSFET at about 100 kHz, L1 stores the energy and D1 delivers it to the output. The sense resistor RCS sets a 3 A pulse-by-pulse limit through the chip 1 V threshold and RSL with CSL add slope compensation, because a boost from 12 V to 24 V runs at 50 % duty. A heavier load shows the current limit working: the output falls instead of the switch burning.',
    sim: CONV(40, 10e-3, 2e-7) }, c => {
    const S = sch(c, { W: 14, H: 12, names: ['SW', 'OUT', 'VIN', 'COMP', 'GATE'], labels: ['FB', 'VREF', 'COMP', 'GATE', 'CS', 'RTCT', 'VIN'], gap: 4, gapY: 2 });
    S.DC('V1', 'VIN', 12, 0, 1); S.C('CIN', 'VIN', 0, 100e-6, 1, 2, 'v', { esr: 0.05 });
    S.L('L1', 'VIN', 'SW', 100e-6, 2.4, 0, 'h', { dcr: 0.03 });
    S.p('M1', 'nmos', 3.4, 2.2, 'r', ['SW', 'G', 'CSN'], FET100, 'power');
    S.R('RG', 'GATE', 'G', 10, 2.6, 3.4, 'h'); S.R('RGS', 'G', 'CSN', 10e3, 3.4, 3.4, 'v');
    S.R('RCS', 'CSN', 0, 0.33, 4.4, 3.6, 'v');
    S.D('D1', 'SW', 'OUT', SK60, 5.2, 0, 'h');
    S.C('CO', 'OUT', 0, 220e-6, 6.2, 2.2, 'v', { esr: 0.05 }); S.R('RL', 'OUT', 0, 24, 7, 2.2, 'v');
    S.R('R1', 'OUT', 'FB', 86.6e3, 8, 0, 'v'); S.R('R2', 'FB', 0, 10e3, 8, 2.4, 'v');
    chip(S, 'U1', 'uc3843', 3, 5.4, [['Err', 'COMP', 'l'], ['Vfb', 'FB', 'l'], ['Ifb', 'CS', 'l'], ['Osc', 'RTCT', 'l'], ['Com', 0, 'b'], ['Out', 'GATE', 'r'], ['Vcc', 'VIN', 't'], ['Ref', 'VREF', 'r']]);
    S.R('RT', 'VREF', 'RTCT', 10e3, 1.4, 7, 'v'); S.C('CT', 'RTCT', 0, 1.5e-9, 2.2, 7, 'v', { esr: 0.02 }); S.C('CR', 'VREF', 0, 100e-9, 3.0, 7, 'v', { esr: 0.05 });
    S.R('RCP', 'COMP', 'KC', 47e3, 4.4, 5.6, 'h'); S.C('CCP', 'KC', 'FB', 2.2e-9, 5.2, 5.6, 'h', { esr: 0.05 }); S.C('CHF', 'COMP', 'FB', 100e-12, 4.6, 7, 'h', { esr: 0.05 });
    S.R('RSL', 'RTCT', 'KS', 4.7e3, 6, 7, 'h'); S.C('CSL', 'KS', 'CS', 1e-9, 6.4, 8, 'h', { esr: 0.05 }); S.R('RF', 'CSN', 'CS', 1e3, 6.8, 6, 'h'); S.C('CF', 'CS', 0, 220e-12, 7.4, 7, 'v', { esr: 0.05 });
    S.v('V sw', 'SW').v('V out', 'OUT').v('V gate', 'GATE').v('V CS', 'CS').v('V COMP', 'COMP').i('I L1', 'L1').i('I in', 'V1');
  });

}
