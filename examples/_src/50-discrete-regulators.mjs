import { sch, NM, NML, PM, OP } from './_an.mjs';
import { cat, SK, A, CMP, NMOSX, PMOSH, G, conv, errAmp, pwm, vmCtl, dly, drv } from './_reg.mjs';

export default function (def) {
  // ------------------------------------------------------------------------------------------------ buck family
  def({ slug: 'buck-pmos-voltage-mode-regulator', category: cat, name: 'Discrete buck regulator: P-channel switch, op-amp and comparator',
    description: 'A 12 V to 5 V buck whose whole control loop is discrete: an op-amp integrator compares the divided output with a soft-started 2.5 V reference, a comparator turns its output and a 100 kHz sawtooth into the gate drive of a P-channel MOSFET, and a Schottky diode and 47 µH / 100 µF filter finish the stage. The output settles at 5.0 V into 5 Ω.',
    sim: conv(0.012, 14, 2e-7, 5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE'] });
    S.DC('V1', 'VIN', 12, 0, 0);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.D('D1', 0, 'SW', SK, 2.4, 0.6, 'v');
    S.L('L1', 'SW', 'OUT', 47e-6, 3.2, -0.8, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.6, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 4.9, 0.6, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: 5, col: 0.2, row: 3.4, flip: true });
    S.v('V out', 'OUT').v('V sw', 'SW').v('V comp', 'COMP').i('I L1', 'L1');
    S.note('Soft start: V ref ramps over 3 ms. The integrator (R1 and Cc) trims the duty until V out = 5.0 V;',
      'V comp is the duty control (comparator against the 0-5 V sawtooth), V sw the switch node, I L1 the inductor current.');
  });
}

export const checks = {
  'buck-pmos-voltage-mode-regulator': R => [...R.near('OUT', 0.011, 5, 0.1), ...R.near('OUT', 0.0115, 5, 0.1)],
};
