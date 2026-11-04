import { sch, NM, NML, PM, OP } from './_an.mjs';
import { cat, SK, A, CMP, NMOSX, PMOSH, G, conv, errAmp, pwm, vmCtl, dly, drv } from './_reg.mjs';

// Discrete regulators, part 2: more buck variants and the boost family.
const LED = { color: 'white', rs: 0.5 };

export default function (def) {
  def({ slug: 'buck-synchronous-complementary-switches', category: cat, name: 'Synchronous buck from a complementary P/N MOSFET pair',
    description: 'P-channel and N-channel MOSFETs share one gate signal like a CMOS inverter: GATE low turns the PMOS on and connects SW to 12 V, GATE high turns the NMOS on and ties SW to ground, so no diode and no second driver are needed. The same op-amp / sawtooth / comparator loop regulates 3.3 V into 3.3 Ω.',
    sim: conv(0.012, 14, 2e-7, 5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE'] });
    S.DC('V1', 'VIN', 12, 0, 0);
    PMOSH(S, 'M1', 1.6, -1.4, 'SW', 'GATE', 'VIN'); NMOSX(S, 'M2', 1.6, 0.8, 'SW', 'GATE', 0);
    S.L('L1', 'SW', 'OUT', 33e-6, 3.2, -0.3, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.9, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 3.3, 4.9, 0.9, 'v');
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VIN', vout: 3.3, col: 0.2, row: 3.4, flip: true });
    S.v('V out', 'OUT').v('V sw', 'SW').v('V gate', 'GATE').i('I L1', 'L1');
    S.note('M1 (P) and M2 (N) form a CMOS inverter half-bridge driven by one signal; the loop is the same as the P-channel buck.');
  });

  def({ slug: 'buck-hysteretic-comparator-ripple-regulator', category: cat, name: 'Hysteretic (ripple) buck regulator with one comparator',
    description: 'No oscillator and no error amplifier: a comparator with 50 mV of hysteresis watches the divided output against 2.5 V and turns the P-channel switch on when it is low and off when it is high. The output ripple (set by the 0.1 Ω ESR) is the control signal, the switching frequency follows from L, C and the band, and the reply to a load step is immediate.',
    sim: conv(0.004, 14, 1e-7, 2e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE'] });
    S.DC('V1', 'VIN', 12, 0, 0);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.D('D1', 0, 'SW', SK, 2.4, 0.6, 'v');
    S.L('L1', 'SW', 'OUT', 47e-6, 3.2, -0.8, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.6, 'v', { esr: 0.1 }); S.R('RL', 'OUT', 0, 5, 4.9, 0.6, 'v');
    S.R('R1', 'OUT', 'FB', 10000, 3.0, 3.2, 'v'); S.R('R2', 'FB', 0, 10000, 3.0, 5.0, 'v');
    S.DC('VREF', 'REF', 2.5, 0.4, 3.6);
    CMP(S, 'U1', 1.6, 3.8, ['FB', 'REF', 'GATE', 'VIN', 0], { hyst: 0.05, tpd: 1e-7 });
    S.v('V out', 'OUT').v('V sw', 'SW').v('V fb', 'FB').i('I L1', 'L1');
    S.note('V fb moves inside the +-25 mV comparator band around 2.5 V; the switch follows it (V sw), the output sits at 5 V.');
  });

  def({ slug: 'buck-nmos-synchronous-dead-time-gates', category: cat, name: 'Synchronous buck with N-channel switches and gate-made dead time',
    description: 'Both switches are N-channel. PWM from the comparator is delayed by an RC and a Schmitt buffer; AND(PWM, delayed) drives the high side and NOR(PWM, delayed) the low side, so each switch waits about 80 ns for the other to turn off. Floating 10 V sources stand in for the gate-drive transformer. 12 V to 5 V into 5 Ω.',
    sim: conv(0.012, 14, 2e-7, 5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'PWM', 'PWMD', 'VCC'] });
    S.DC('V1', 'VIN', 12, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    NMOSX(S, 'M1', 1.8, -1.0, 'VIN', 'GH', 'SW'); NMOSX(S, 'M2', 1.8, 1.2, 'SW', 'GL', 0);
    drv(S, 'E1', 'GH', 'SW', 'HX', 0.6, -2.4); drv(S, 'E2', 'GL', 0, 'LX', 0.6, 2.4);
    S.L('L1', 'SW', 'OUT', 47e-6, 3.4, 0.1, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.4, 1.2, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 5, 5.1, 1.2, 'v');
    errAmp(S, { out: 'OUT', vout: 5, col: 0.2, row: 4.4 });
    pwm(S, { gate: 'PWM', sup: 'VCC', col: 3.6, row: 4.4 });
    dly(S, 'A', 'PWM', 'PWMD', 7, 3.6);
    G(S, 'GA', 'and2', 8.2, 4.4, ['PWM', 'PWMD', 'HX']); G(S, 'GB', 'nor2', 8.2, 5.4, ['PWM', 'PWMD', 'LX']);
    S.v('V out', 'OUT').v('V sw', 'SW').v('V hx', 'HX').v('V lx', 'LX').i('I L1', 'L1');
    S.note('HX (high-side drive) and LX (low-side drive) never overlap: AND and NOR of PWM with its delayed copy.');
  });

  def({ slug: 'buck-cot-monostable-regulator', category: cat, name: 'Constant on-time buck: comparator and 74HC123 one-shot',
    description: 'When the divided output drops below 2.5 V a comparator triggers a 74HC123 monostable; its pulse (about 0.45 × 10 kΩ × 470 pF = 2.1 µs) turns the P-channel switch on for a fixed time. There is no clock and no compensation: the off time stretches until the output has sagged again, so the frequency follows the load. 12 V to 5 V.',
    sim: conv(0.004, 14, 1e-7, 2e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE', 'VCC', 'QM'] });
    S.DC('V1', 'VIN', 12, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.D('D1', 0, 'SW', SK, 2.4, 0.6, 'v');
    S.L('L1', 'SW', 'OUT', 47e-6, 3.2, -0.8, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.6, 'v', { esr: 0.1 }); S.R('RL', 'OUT', 0, 5, 4.9, 0.6, 'v');
    S.R('R1', 'OUT', 'FB', 10000, 3.0, 3.2, 'v'); S.R('R2', 'FB', 0, 10000, 3.0, 5.0, 'v');
    S.DC('VREF', 'REF', 2.5, 0.4, 3.6);
    CMP(S, 'U1', 1.6, 3.8, ['REF', 'FB', 'LOW', 'VCC', 0]);
    S.V('VEN', 'vpwl', 'EN', 0, { points: [[0, 0], [1e-5, 0], [1.001e-5, 5], [1, 5]] }, 0.4, 5.6);
    G(S, 'GE', 'and3', 2.8, 4.8, ['LOW', 'EN', 'NQM', 'TRIG']);
    S.p('U2', 'logic', 4.4, 3.8, 'r', [0, 'TRIG', 'VCC', 'NQM', null, null, null, 0, 'VCC', 0, 0, null, 'QM', 'CX', 'RX', 'VCC'], {}, '123');
    S.R('RT', 'VCC', 'RX', 10000, 6.4, 2.6, 'v'); S.C('CT', 'RX', 'CX', 470e-12, 6.4, 4.4, 'v');
    CMP(S, 'U3', 7.6, 3.8, ['REFH', 'QM', 'GATE', 'VIN', 0]);
    S.DC('VH', 'REFH', 2.5, 7.4, 5.6);
    S.v('V out', 'OUT').v('V sw', 'SW').v('V trig', 'TRIG').v('V pulse', 'QM').i('I L1', 'L1');
    S.note('Each trigger starts one fixed pulse (V pulse, about 2 us); U3 shifts it to 12 V for the P-channel gate. EN rises 10 us after start-up to give',
      'the one-shot its first rising edge; nQ lets it retrigger itself while the output is still low.');
  });

  def({ slug: 'buck-led-hysteretic-current-regulator', category: cat, name: 'Hysteretic buck constant-current driver for 3 white LEDs',
    description: 'A comparator measures the voltage across a 0.5 Ω sense resistor in series with the LED string and chops the P-channel switch so that the current stays between 0.36 A and 0.44 A (0.2 V ± 20 mV): a 400 mA driver with no oscillator, regulating from a 24 V supply through a 100 µH inductor.',
    sim: conv(0.003, 28, 1e-7, 2e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE'] });
    S.DC('V1', 'VIN', 24, 0, 0);
    PMOSH(S, 'M1', 1.6, -0.8, 'SW', 'GATE', 'VIN');
    S.D('D1', 0, 'SW', SK, 2.4, 0.6, 'v');
    S.L('L1', 'SW', 'A', 100e-6, 3.2, -0.8, 'h', { dcr: 0.05 });
    S.C('C1', 'A', 'CS', 4.7e-6, 4.0, 0.6, 'v');
    S.p('LD1', 'led', 4.8, -0.2, 'v', ['A', 'L1'], LED); S.p('LD2', 'led', 4.8, 0.9, 'v', ['L1', 'L2'], LED); S.p('LD3', 'led', 4.8, 2.0, 'v', ['L2', 'CS'], LED);
    S.R('RS', 'CS', 0, 0.5, 5.6, 2.6, 'v');
    S.DC('VREF', 'REF', 0.2, 0.4, 3.6);
    CMP(S, 'U1', 1.8, 3.8, ['CS', 'REF', 'GATE', 'VIN', 0], { hyst: 0.04, tpd: 1e-7 });
    S.v('V sense', 'CS').v('V sw', 'SW').v('V led+', 'A').i('I L1', 'L1');
    S.note('LED current = V(sense) / 0.5 ohm: the comparator keeps it at 0.4 A on average, whatever the LEDs\' forward voltage.');
  });

  // ------------------------------------------------------------------------------------------------ boost family
  const boostPower = (S, o = {}) => {
    S.DC('V1', 'VIN', o.vin ?? 5, 0, 0);
    S.L('L1', 'VIN', 'SW', o.l ?? 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.4, 0.5, 'SW', 'GATE', 0, NML);
    S.D('D1', 'SW', 'OUT', SK, 3.2, -0.9);
    S.C('C1', 'OUT', 0, o.c ?? 100e-6, 4.2, 0.5, 'v', { esr: o.esr ?? 0.02 }); S.R('RL', 'OUT', 0, o.rl ?? 24, 4.9, 0.5, 'v');
  };

  def({ slug: 'boost-nmos-voltage-mode-regulator', category: cat, name: 'Discrete boost regulator: op-amp, sawtooth and comparator',
    description: 'A 5 V to 12 V boost with a discrete voltage-mode loop: the op-amp integrator, the 100 kHz sawtooth and the comparator set the duty of the logic-level N-channel switch (about 58 %), and a 47 µH inductor, a Schottky diode and 100 µF give 12 V into 24 Ω. The slow integrator keeps the loop clear of the boost converter\'s right-half-plane zero.',
    sim: conv(0.012, 16, 4e-7, 5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE', 'VCC'] });
    boostPower(S); S.DC('V5', 'VCC', 5, 0, 1.6);
    vmCtl(S, { out: 'OUT', gate: 'GATE', sup: 'VCC', vout: 12, col: 0.2, row: 3.4, cc: 680e-9, soft: 3e-3 });
    S.v('V out', 'OUT').v('V sw', 'SW').v('V comp', 'COMP').i('I L1', 'L1');
    S.note('Duty = 1 - Vin / Vout = 58 %: V comp settles near 2.9 V on the 0-5 V sawtooth. Inductor current averages 1.1 A.');
  });

  def({ slug: 'boost-pulse-skipping-fixed-peak-current', category: cat, name: 'Pulse-skipping boost: fixed peak current, one comparator decides each cycle',
    description: 'Every 100 kHz clock pulse may start a switching cycle, but only if a comparator says the divided 12 V output is below 2.5 V (AND gate); the cycle ends when the switch current reaches a fixed 2 A peak (0.1 Ω sense resistor, second comparator, NOR latch). When the load is light most cycles are skipped, so the efficiency stays high, and the output is held at 12 V with a small ripple.',
    sim: conv(0.008, 16, 2e-7, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE', 'VCC', 'CLK', 'QB', 'RST', 'SET'] });
    S.DC('V1', 'VIN', 5, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.L('L1', 'VIN', 'SW', 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.4, 0.5, 'SW', 'GATE', 'SNS', NML); S.R('RS', 'SNS', 0, 0.1, 2.4, 1.7, 'v');
    S.D('D1', 'SW', 'OUT', SK, 3.2, -0.9);
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.5, 'v', { esr: 0.05 }); S.R('RL', 'OUT', 0, 24, 4.9, 0.5, 'v');
    S.V('VREF', 'vpwl', 'REF', 0, { points: [[0, 0], [1e-3, 2.5], [1, 2.5]] }, 0.4, 3.4);
    S.R('R1', 'OUT', 'FB', 10000, 3.0, 3.2, 'v'); S.R('R2', 'FB', 0, 2632, 3.0, 5.0, 'v');
    CMP(S, 'U1', 1.8, 3.8, ['REF', 'FB', 'LOW', 'VCC', 0], { hyst: 0.02, tpd: 1e-7 });
    S.DC('VPK', 'PK', 0.2, 0.4, 5.6);
    CMP(S, 'U2', 5.4, 3.8, ['SNS', 'PK', 'RST', 'VCC', 0]);
    S.V('VCLK', 'vpulse', 'CLK', 0, { v1: 0, v2: 5, delay: 5e-7, width: 3e-7, period: 1e-5, rise: 1e-8, fall: 1e-8 }, 0.4, 7.4);
    G(S, 'GS', 'and2', 3.8, 6.4, ['CLK', 'LOW', 'SET']);
    G(S, 'N1', 'nor2', 7.4, 3.2, ['RST', 'QB', 'GATE']); G(S, 'N2', 'nor2', 7.4, 4.6, ['SET', 'GATE', 'QB']);
    S.v('V out', 'OUT').v('V sense', 'SNS').v('V gate', 'GATE').v('V fb', 'FB').i('I L1', 'L1');
    S.note('A cycle starts only when V fb is below 2.5 V (SET = clock AND comparator) and ends at 2 A (V sense = 0.2 V). Skipped cycles show as missing V gate pulses.');
  });

  def({ slug: 'boost-peak-current-mode-sr-latch', category: cat, name: 'Peak current-mode boost: clock, SR latch (two NOR gates) and comparators',
    description: 'Each 100 kHz clock pulse sets a latch made of two NOR gates and turns the switch on; a comparator resets it when the voltage across the 0.1 Ω source resistor reaches a threshold made by the error amplifier (COMP / 10), so the switch current is limited cycle by cycle. 6 V to 9 V into 9 Ω; the loop needs only the integrator.',
    sim: conv(0.012, 11, 2e-7, 5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'GATE', 'VCC', 'CLK', 'QB', 'RST'] });
    S.DC('V1', 'VIN', 6, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.L('L1', 'VIN', 'SW', 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.4, 0.5, 'SW', 'GATE', 'SNS', NML); S.R('RS', 'SNS', 0, 0.1, 2.4, 1.7, 'v');
    S.D('D1', 'SW', 'OUT', SK, 3.2, -0.9);
    S.C('C1', 'OUT', 0, 100e-6, 4.2, 0.5, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 9, 4.9, 0.5, 'v');
    errAmp(S, { out: 'OUT', vout: 9, col: 0.2, row: 3.6, cc: 100e-9 });
    S.R('RC1', 'COMP', 'CP', 9000, 3.8, 2.8); S.R('RC2', 'CP', 0, 1000, 3.8, 4.4, 'v');
    CMP(S, 'U1', 5.4, 3.8, ['SNS', 'CP', 'RST', 'VCC', 0]);
    S.V('VCLK', 'vpulse', 'CLK', 0, { v1: 0, v2: 5, delay: 5e-7, width: 3e-7, period: 1e-5, rise: 1e-8, fall: 1e-8 }, 0.4, 5.6);
    G(S, 'N1', 'nor2', 7.4, 3.2, ['RST', 'QB', 'GATE']); G(S, 'N2', 'nor2', 7.4, 4.6, ['CLK', 'GATE', 'QB']);
    S.v('V out', 'OUT').v('V sense', 'SNS').v('V cp', 'CP').v('V gate', 'GATE').i('I L1', 'L1');
    S.note('Clock sets the latch (switch on); V sense (0.1 ohm x inductor current) crossing V cp resets it. Inductor current peaks near 2 A.');
  });

  def({ slug: 'boost-synchronous-dead-time-gates', category: cat, name: 'Synchronous boost: P-channel rectifier switch and gate-made dead time',
    description: 'The boost diode is replaced by a P-channel MOSFET whose source is the output: it conducts whenever the N-channel switch is off. AND and NOR gates on the PWM and a delayed copy create the dead time that keeps the two from conducting together, and floating 10 V sources drive the gates. 5 V to 12 V into 24 Ω.',
    sim: conv(0.012, 16, 4e-7, 5e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, gap: 6, labels: ['VIN', 'VCC', 'PWM', 'PWMD'] });
    S.DC('V1', 'VIN', 5, 0, 0); S.DC('V5', 'VCC', 5, 0, 1.6);
    S.L('L1', 'VIN', 'SW', 47e-6, 1.6, -0.9, 'h', { dcr: 0.03 });
    NMOSX(S, 'M1', 2.4, 0.9, 'SW', 'GL', 0, NML);
    PMOSH(S, 'M2', 3.6, -0.9, 'SW', 'GP', 'OUT', PM);
    drv(S, 'E1', 'GL', 0, 'LX', 0.6, 2.6); drv(S, 'E2', 'OUT', 'GP', 'PX', 3.6, 2.6);
    S.C('C1', 'OUT', 0, 100e-6, 5.0, 0.9, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 24, 5.7, 0.9, 'v');
    errAmp(S, { out: 'OUT', vout: 12, col: 0.2, row: 4.6, cc: 680e-9, soft: 3e-3 });
    pwm(S, { gate: 'PWM', sup: 'VCC', col: 3.6, row: 4.6 });
    dly(S, 'A', 'PWM', 'PWMD', 7, 3.8);
    G(S, 'GA', 'and2', 8.2, 4.6, ['PWM', 'PWMD', 'LX']); G(S, 'GB', 'nor2', 8.2, 5.6, ['PWM', 'PWMD', 'PX']);
    S.v('V out', 'OUT').v('V sw', 'SW').v('V lx', 'LX').v('V px', 'PX').i('I L1', 'L1');
    S.note('LX turns the N switch on, PX the P rectifier; they are never high together (dead time from the delayed PWM).');
  });
}

const last = (R, net, a, b, want, tol, what = net) => { const w = R.win(net, a, b); return Math.abs(w.mean - want) <= tol ? [] : [`${what} mean ${w.mean.toFixed(3)} V over ${a}..${b}, expected ${want} +- ${tol}`]; };
export const checks = {
  'buck-synchronous-complementary-switches': R => last(R, 'OUT', 0.0105, 0.012, 3.3, 0.1),
  'buck-hysteretic-comparator-ripple-regulator': R => [...last(R, 'OUT', 0.003, 0.004, 5, 0.2), ...(R.freq('SW', 0.002, 0.004, 6) > 2e4 ? [] : ['no switching'])],
  'buck-nmos-synchronous-dead-time-gates': R => last(R, 'OUT', 0.0105, 0.012, 5, 0.15),
  'buck-cot-monostable-regulator': R => last(R, 'OUT', 0.003, 0.004, 5, 0.2),
  'buck-led-hysteretic-current-regulator': R => { const w = R.win('SENSE', 0.002, 0.003); return Math.abs(w.mean / 0.5 - 0.4) < 0.03 ? [] : [`LED current ${(w.mean / 0.5).toFixed(3)} A, expected 0.4`]; },
  'boost-nmos-voltage-mode-regulator': R => last(R, 'OUT', 0.0105, 0.012, 12, 0.3),
  'boost-pulse-skipping-fixed-peak-current': R => [...last(R, 'OUT', 0.006, 0.008, 12, 0.5), ...(R.freq('GATE', 0.006, 0.008, 2.5) > 1000 ? [] : ['no switching'])],
  'boost-peak-current-mode-sr-latch': R => last(R, 'OUT', 0.0105, 0.012, 9, 0.25),
  'boost-synchronous-dead-time-gates': R => last(R, 'OUT', 0.0105, 0.012, 12, 0.3),
};
