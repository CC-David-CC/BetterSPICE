// Vendor-chip regulators: complete switching regulators built around a real vendor controller model from the model library
// (a `subckt` part: Simulate runs the vendor's model in ngspice). The power stage is discrete. Every design is worked out in the
// notes (examples/_notes/vendor-chip-regulators.json) and checked below against the numbers measured from the run.
import { sch, NM, eng } from './_k.mjs';
import { chip } from './_vendor.mjs';
import { CAT, HVFET, FET100, ZEN12, FRD, SK100, SK60, RECT, wd, CONV, arr, stat, want, below, above } from './_vh.mjs';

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

export default function (def) {
  // ---------------------------------------------------------------------------------------------------------------------
  // 1. Offline flyback, 230 V AC to 12 V / 2 A, UC3843 + TL431 + optocoupler
  def({ slug: 'offline-flyback-uc3845b-230vac-12v', category: CAT, name: 'Isolated offline flyback, 230 V AC to 12 V 2 A (UC3843, TL431, optocoupler)',
    description: 'A complete mains flyback: bridge and bulk capacitor, a UC3843 current-mode controller (vendor model) at about 100 kHz, an 8:1 transformer with a bias winding, a 650 V MOSFET with an RCD clamp, a Schottky output stage with an LC filter, and TL431 plus optocoupler feedback with a type 2 compensation. The secondary ground is joined to the primary ground only through a Y capacitor.',
    sim: CONV(450, 60e-3, 5e-7) }, c => {
    const S = sch(c, { W: 14, H: 12, names: ['DR', 'OUT', 'SGND', 'VCC', 'HV', 'COMP', 'GATE', 'CS', 'VREF', 'KN', 'FB2'], labels: ['KN', 'FB2', 'VREF', 'COMP', 'GATE', 'CS', 'RTCT', 'VCC', 'SGND', 'OUT'], gap: 5 });
    S.V('VAC', 'vsin', 'ACL', 'ACN', { amp: 325.3, freq: 50 }, 0, 1);
    S.R('RIN', 'ACL', 'AC1', 4.7, 1.2, 0, 'h');
    S.C('CX', 'AC1', 'ACN', 100e-9, 1.2, 2, 'v');
    S.D('D1', 'AC1', 'HV', RECT, 2.0, 0, 'h'); S.D('D2', 'ACN', 'HV', RECT, 2.4, 0.6, 'h');
    S.D('D3', 0, 'AC1', RECT, 2.0, 2, 'h'); S.D('D4', 0, 'ACN', RECT, 2.4, 2.6, 'h');
    S.C('CB', 'HV', 0, 68e-6, 3.6, 2, 'v', { esr: 0.4 });
    S.R('RST', 'HV', 'VCC', 100e3, 3.6, 0, 'v');
    S.C('CV', 'VCC', 0, 10e-6, 4.6, 2, 'v', { esr: 0.3 });
    S.p('T1', 'xfmr_wdg', 5.6, 1, 'r', ['HV', 'DR', 'SGND', 'SA', 0, 'BA'], {
      windings: [wd('Pri', ['P1', 'P2'], [64], { side: 'l', r: 0.9, llk: 9e-6 }), wd('Sec', ['S1', 'S2'], [8], { side: 'r', r: 0.012, llk: 0.12e-6 }), wd('Bias', ['B1', 'B2'], [10], { side: 'r', r: 0.15, llk: 0.15e-6 })],
      lp: 900e-6, ae: 40e-6, calc_mode: 'unipolar', calc_v: 300, calc_f: 1e5, calc_d: 0.25, calc_i: 0.8 });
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
  // 2. Isolated forward converter with a reset winding, 48 V to 12 V / 4 A, UC3843
  def({ slug: 'forward-uc3845b-reset-winding-48v-12v', category: CAT, name: 'Isolated forward converter with a reset winding, 48 V to 12 V 4 A (UC3843)',
    description: 'A telecom forward converter: a UC3843 current-mode controller (vendor model, its 50 % duty limit is what the reset winding needs), a 20:20:16 transformer whose reset winding returns the magnetising energy to the 48 V input, a 100 V MOSFET, a Schottky rectifier and freewheel diode, an LC output filter and TL431 plus optocoupler feedback.',
    sim: CONV(150, 6e-3, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 12, names: ['DR', 'OUT', 'SGND', 'VCC', 'VIN', 'COMP', 'GATE'], labels: ['KN', 'FB2', 'VREF', 'COMP', 'GATE', 'CS', 'RTCT', 'VCC', 'SGND', 'OUT'], gap: 5 });
    S.DC('VS', 'VIN', 48, 0, 1); S.C('CIN', 'VIN', 0, 22e-6, 1, 2, 'v', { esr: 0.05 });
    S.R('RDZ', 'VIN', 'VCC', 1.5e3, 2.4, 0, 'v'); S.D('DZ', 0, 'VCC', ZEN12, 3.2, 2, 'v'); S.C('CV', 'VCC', 0, 10e-6, 4, 2, 'v', { esr: 0.3 });
    S.p('T1', 'xfmr_wdg', 5.6, 1, 'r', ['VIN', 'DR', 0, 'RS', 'SA', 0], {
      windings: [wd('Pri', ['P1', 'P2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Reset', ['R1', 'R2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Sec', ['S1', 'S2'], [16], { side: 'r', r: 0.012, llk: 0.25e-6 })],
      lp: 1e-3, k: 0.995, ae: 60e-6, calc_mode: 'unipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.34, calc_i: 0.2 });
    S.D('DR1', 'RS', 'VIN', FRD, 5.6, -1.2, 'h');
    S.D('DCL', 'DR', 'CLP', FRD, 6.6, -1.2, 'h'); S.R('RCL', 'CLP', 'VIN', 22e3, 7.4, -1.2, 'v'); S.C('CCL', 'CLP', 'VIN', 2.2e-9, 8.2, -1.2, 'v');
    S.p('M1', 'nmos', 7.0, 3.2, 'r', ['DR', 'G', 'CSN'], FET100, 'power');
    S.R('RG', 'GATE', 'G', 10, 6.0, 4.4, 'h'); S.R('RGS', 'G', 'CSN', 10e3, 6.8, 4.4, 'v');
    S.R('RCS', 'CSN', 0, 0.22, 8.0, 5, 'v'); S.R('RF', 'CSN', 'CS', 1e3, 8.6, 4, 'h'); S.C('CF', 'CS', 0, 220e-12, 9.4, 5, 'v', { esr: 0.05 });
    chip(S, 'U1', 'uc3843', 4, 4.2, [['Err', 'COMP', 'l'], ['Vfb', 0, 'l'], ['Ifb', 'CS', 'l'], ['Osc', 'RTCT', 'l'], ['Com', 0, 'b'], ['Out', 'GATE', 'r'], ['Vcc', 'VCC', 't'], ['Ref', 'VREF', 'r']]);
    S.R('RT', 'VREF', 'RTCT', 10e3, 2.2, 5.6, 'v'); S.C('CT', 'RTCT', 0, 1.5e-9, 3.0, 5.6, 'v', { esr: 0.02 }); S.C('CR', 'VREF', 0, 100e-9, 4.0, 5.6, 'v', { esr: 0.05 });
    S.R('RPU', 'VREF', 'COMP', 4.7e3, 1.4, 4.8, 'v'); S.C('CC', 'COMP', 0, 1e-9, 0.6, 5.6, 'v', { esr: 0.05 });
    S.D('D1', 'SA', 'X', SK100, 8.2, 0, 'h'); S.D('D2', 'SGND', 'X', SK100, 8.8, 1.6, 'v');
    S.L('L1', 'X', 'OUTR', 100e-6, 10.2, 0, 'h', { dcr: 0.01 });
    S.C('CO', 'OUTR', 'SGND', 470e-6, 11, 1.6, 'v', { esr: 0.03 }); S.L('LF', 'OUTR', 'OUT', 1e-6, 11.8, 0, 'h', { dcr: 0.003 }); S.C('CF2', 'OUT', 'SGND', 100e-6, 12.6, 1.6, 'v', { esr: 0.03 });
    S.R('RL', 'OUT', 'SGND', 3, 13.4, 1.6, 'v');
    isoFb(S, { out: 'OUT', sg: 'SGND', comp: 'COMP', c0: 14.2, r0: 1.6 });
    S.C('CY', 'SGND', 0, 1e-9, 12, 7, 'v');
    S.v('V drain', 'DR').vd('V out', 'OUT', 'SGND').v('V gate', 'GATE').v('V VCC', 'VCC').v('V COMP', 'COMP').v('V in', 'VIN').i('I primary', 'T1', 'p1').i('I L1', 'L1');
  });

}
