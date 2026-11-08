import { sch, SIM, D4148, zen } from './_ex.mjs';

// Common circuits that are usually built wrong, part 4: sensing and analog front ends (agent EX, 2026-11-08).
const OPA = { gain: 1e5, gbw: 1e6, slew: 1e7, rail: 0, rout: 50 };
const A3 = (S, id, col, row, nets, p = OPA) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');
const A5 = (S, id, col, row, nets, p = OPA) => S.p(id, 'opamp', col, row, 'r', nets, p, '5pin');

export default function (def) {
  def({ slug: 'difference-amplifier-current-sense-resistor-matching', category: 'Sensors', name: 'High-side current sense with a difference amplifier: 1 percent resistors turn bus voltage into current error',
    description: 'A 0.1 ohm shunt in a 24 V bus is read by three difference amplifiers of gain 10 (100 k and 1 M resistors). The ideal one reads 1.00 V for 1 A. With one resistor 1 percent off the common-mode rejection is only about 60 dB, so a change of the bus voltage alone, with no load current, moves the output by an amount comparable to the signal. With 0.1 percent resistors the error is ten times smaller. Integrated current-sense amplifiers use laser-trimmed resistors for this reason, and a common-mode range that includes the rail.',
    sim: SIM(2e-5, 0.1, 30, 0.01) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V30'] });
    S.DC('V30', 'V30', 30, 0, 0);
    S.V('VB', 'vpwl', 'BUS', 0, { points: [[0, 12], [20e-3, 12], [20.1e-3, 24], [60e-3, 24], [60.1e-3, 24], [1, 24]] }, 0, 1.8);
    S.R('RSH', 'BUS', 'LOAD', 0.1, 1.8, -1.6);
    S.p('SL', 'vswitch', 3.6, -1.6, 'r', ['LOAD', 'LOADS', 'ON', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RLD', 'LOADS', 0, 23.9, 4.6, -0.8, 'v');
    S.V('VO', 'vpwl', 'ON', 0, { points: [[0, 0], [70e-3, 0], [70.1e-3, 1], [1, 1]] }, 0, 3.6);
    for (const [k, row, r4] of [[1, 1.6, 1e6], [2, 6.4, 1.01e6], [3, 11.2, 1.001e6]]) {
      S.off((k - 1) * 7, -row + 1.6);
      S.R('R1' + k, 'BUS', 'P' + k, 100000, 2.2, row - 0.8); S.R('R3' + k, 'LOAD', 'N' + k, 100000, 2.2, row + 0.8);
      A5(S, 'U' + k, 4.2, row, ['P' + k, 'N' + k, 'O' + k, 'V30', 0]);
      S.R('R2' + k, 'N' + k, 'O' + k, 1e6, 4.2, row - 2.0); S.R('R4' + k, 'P' + k, 0, r4, 3.0, row + 1.8, 'v');
    }
    S.v('V ideal', 'O1').v('V one percent', 'O2').v('V tenth percent', 'O3');
  });

  def({ slug: 'instrumentation-amplifier-rfi-filter-capacitor-matching', category: 'Sensors', name: 'Instrumentation amplifier input filter: mismatched capacitors turn RF common mode into a signal',
    description: 'A sensor line carries 1 V of 1 MHz interference as common mode and a 10 mV, 1 kHz signal. Each input has a 1 k protection resistor and a 1 nF capacitor to ground. If the two capacitors differ by 5 percent the two inputs are delayed differently and the interference becomes a differential signal that the amplifier amplifies. A 10 nF capacitor between the inputs filters the differential voltage about twenty times more than the common-mode, and makes the conversion small. The amplifier is an ideal gain-10 block so that only the filter matters.',
    sim: SIM(5e-8, 4e-3, 0.5, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VCM', 'vsin', 'CM', 0, { amp: 1, freq: 1e6 }, 0, 0);
    S.V('VDF', 'vsin', 'INP', 'CM', { amp: 0.01, freq: 1000 }, 0, 2.2);
    for (const [k, row, cn, cd] of [[1, -1.6, 1e-9, 0], [2, 4.4, 1.05e-9, 0], [3, 10.4, 1.05e-9, 10e-9]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.R('RP' + k, 'INP', 'P' + k, 1000, 2.2, row - 0.4); S.R('RN' + k, 'CM', 'N' + k, 1000, 2.2, row + 1.6);
      S.C('CP' + k, 'P' + k, 0, 1e-9, 3.6, row + 0.6, 'v'); S.C('CN' + k, 'N' + k, 0, cn, 4.6, row + 2.6, 'v');
      if (cd) S.C('CD' + k, 'P' + k, 'N' + k, cd, 5.6, row + 1.4, 'v');
      S.p('X' + k, 'vcvs', 7.4, row + 0.8, 'r', ['O' + k, 0, 'P' + k, 'N' + k], { gain: 10 }); S.R('RO' + k, 'O' + k, 0, 10000, 9.0, row + 1.0, 'v');
    }
    S.v('V matched', 'O1').v('V mismatched', 'O2').v('V with cdiff', 'O3');
  });

  def({ slug: 'quarter-bridge-nonlinearity-half-bridge', category: 'Sensors', name: 'Resistive bridge: a quarter bridge is nonlinear, a half bridge is not',
    description: 'A 350 ohm bridge with 5 V excitation reads a 10 percent resistance change, a large signal chosen to make the error visible (a strain gauge changes by 0.1 to 0.5 percent). With one active arm (quarter bridge) the output is V x / (4 + 2x), which is 4.8 percent less than the small-signal V x / 4 that the gain is usually calculated from. With two active arms of opposite sign (half bridge) the output is exactly V x / 2 and doubles the sensitivity. Both bridges drive an ideal differential amplifier of gain 10.',
    sim: SIM(1e-4, 5e-3, 3, 2e-3) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VEX'] });
    S.DC('VX', 'VEX', 5, 0, 0);
    S.R('A1', 'VEX', 'QL', 350, 2.2, -1.6); S.R('A2', 'QL', 0, 350, 2.2, 0.8, 'v'); S.R('A3', 'VEX', 'QR', 350, 4.4, -1.6); S.R('A4', 'QR', 0, 385, 4.4, 0.8, 'v');
    S.p('X1', 'vcvs', 6.8, -0.4, 'r', ['O1', 0, 'QR', 'QL'], { gain: 10 });
    S.R('B1', 'VEX', 'HL', 350, 2.2, 4.4); S.R('B2', 'HL', 0, 350, 2.2, 6.8, 'v'); S.R('B3', 'VEX', 'HR', 315, 4.4, 4.4); S.R('B4', 'HR', 0, 385, 4.4, 6.8, 'v');
    S.p('X2', 'vcvs', 6.8, 5.6, 'r', ['O2', 0, 'HR', 'HL'], { gain: 10 });
    S.v('V quarter', 'O1').v('V half', 'O2');
  });

  def({ slug: 'thermistor-divider-linearising-parallel-resistor', category: 'Sensors', name: 'NTC thermistor divider: a parallel resistor straightens the response',
    description: 'A 10 k NTC (B = 3950) in a divider with 10 k from 3.3 V gives an S-shaped voltage against temperature. Putting 33.2 k in parallel with the NTC and lowering the series resistor to 9.76 k makes the response close to a straight line over 0 to 50 degrees. Each circuit is evaluated at 0, 25 and 50 degrees by three copies of the thermistor with different ambient temperatures. The deviation of the mid-point from the straight line between the end points is 3.6 percent of the span for the plain divider and 0.006 percent for the linearised one.',
    sim: SIM(1e-3, 0.01, 4, 0.01) }, c => {
    // minGap: the probe net labels (PLAIN_50C, LINEAR_25C) are 5 to 6 grid squares wide and overlapped the next column at the default gap of 4
    const S = sch(c, { W: 13, H: 12, labels: ['V33'], minGap: 6, gapY: 3 });
    S.DC('V33', 'V33', 3.3, 0, 0);
    [0, 25, 50].forEach((t, j) => {
      S.R('RP' + j, 'V33', 'P' + j, 10000, 2.0 + j * 2.4, -1.6, 'v'); S.p('NP' + j, 'ntc', 2.0 + j * 2.4, 1.6, 'v', ['P' + j, 0], { r25: 10000, beta: 3950, t_amb: t });
      S.R('RS' + j, 'V33', 'L' + j, 9760, 9.8 + j * 3.2, -1.6, 'v'); S.p('NL' + j, 'ntc', 9.8 + j * 3.2, 1.6, 'v', ['L' + j, 0], { r25: 10000, beta: 3950, t_amb: t });
      S.R('RQ' + j, 'L' + j, 0, 33200, 11.0 + j * 3.2, 2.4, 'v');
    });
    S.v('V plain 0c', 'P0').v('V plain 25c', 'P1').v('V plain 50c', 'P2').v('V linear 0c', 'L0').v('V linear 25c', 'L1').v('V linear 50c', 'L2');
  });

  def({ slug: 'adc-reference-decoupling-pulsed-load', category: 'Data converters', name: 'ADC reference pin: the conversion pulses need a local capacitor',
    description: 'A SAR converter draws 2 mA from its reference pin in 200 ns bursts at 200 kHz. A cheap 2.5 V reference with 2 ohm output resistance droops by 4 mV on every burst, several least significant bits of a 12 bit converter. A 100 nF capacitor takes the charge locally and cuts the ripple to 2.5 mV. 10 uF with 0.3 ohm of ESR gives 0.6 mV. The reference and its capacitor should sit next to the pin on the same ground return.',
    sim: SIM(5e-9, 4e-5, 3, 4e-6) }, c => {
    // minGap: the caption of each pulse source (Square 2 mApp, 200 kHz) ran into the probe tag of the next circuit at the default gap of 4
    const S = sch(c, { W: 13, H: 12, minGap: 7, gapY: 3 });
    for (const [k, row, cap, esr] of [[1, -1.6, 0, 0], [2, 2.8, 100e-9, 0.05], [3, 7.2, 10e-6, 0.3]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.p('U' + k, 'vref', 1.6, row, 'r', ['R' + k, 0], { v: 2.5, rout: 2 });
      if (cap) S.C('C' + k, 'R' + k, 0, cap, 3.4, row + 0.8, 'v', { esr });
      S.p('I' + k, 'ifunc', 5.0, row + 0.4, 'v', [0, 'R' + k], { wave: 'square', freq: 2e5, ipp: 2e-3, levels: 'from0', duty: 0.04, delay: 1e-6 });
    }
    S.v('V bare', 'R1').v('V cap 100n', 'R2').v('V cap 10u', 'R3');
  });

  def({ slug: 'anti-alias-filter-before-sampling-aliasing', category: 'Data converters', name: 'Anti-alias filter: a 9.5 kHz interferer sampled at 10 kHz lands on 500 Hz',
    description: 'Interference at 9.5 kHz is sampled by a 10 kHz sample and hold. Sampling folds it down to 500 Hz, in the middle of the wanted band, where nothing can remove it afterwards. Without a filter the held signal carries the full 1 V at 500 Hz. Two RC sections with a 1.6 kHz corner, with a buffer so that the sampling switch does not load them, bring the alias down by more than 30 dB and still pass 500 Hz almost unchanged.',
    sim: SIM(2e-6, 0.02, 1.5, 0.002) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 9500 }, 0, 0);
    S.V('VS', 'vpulse', 'SMP', 0, { v1: 0, v2: 5, delay: 1e-5, rise: 1e-7, fall: 1e-7, width: 5e-6, period: 1e-4 }, 0, 2.2);
    S.p('S1', 'vswitch', 3.4, -1.6, 'r', ['IN', 'H1', 'SMP', 0], { von: 2.5, voff: 1.5, ron: 100, roff: 1e12 }); S.C('CH1', 'H1', 0, 1e-9, 5.2, -0.8, 'v');
    S.R('RA', 'IN', 'F1', 10000, 2.2, 3.4); S.C('CA', 'F1', 0, 10e-9, 3.4, 4.4, 'v'); S.R('RB', 'F1', 'F2', 10000, 4.6, 3.4); S.C('CB', 'F2', 0, 10e-9, 5.8, 4.4, 'v');
    A3(S, 'U1', 7.2, 3.6, ['F2', 'BUF', 'BUF']);
    S.p('S2', 'vswitch', 9.4, 3.6, 'r', ['BUF', 'H2', 'SMP', 0], { von: 2.5, voff: 1.5, ron: 100, roff: 1e12 }); S.C('CH2', 'H2', 0, 1e-9, 11.2, 4.4, 'v');
    S.v('V held no filter', 'H1').v('V held filtered', 'H2').v('V filter out', 'BUF');
  });

  def({ slug: 'split-supply-virtual-ground-divider-versus-buffer', category: 'Op-amp circuits', name: 'Virtual ground from a single supply: a resistor divider sags under load, an op-amp buffer holds',
    description: 'Three ways to make a 6 V mid-rail from 12 V for a load that takes about 10 mA from it. Two 1 k resistors give a source resistance of 500 ohm, so the load moves the mid-rail by nearly 3 V. An op-amp follower holds 6 V within a few millivolts. The follower with 10 uF on its output and the bare follower differ only in how large the glitch is when the load switches on.',
    sim: SIM(2e-6, 4e-3, 13, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['V12'] });
    S.DC('V12', 'V12', 12, 0, 0);
    S.V('VL', 'vpulse', 'LOADON', 0, { v1: 0, v2: 1, delay: 2e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 1.8);
    const load = (k, nm, y) => { S.p('SL' + k, 'vswitch', 10.6, y, 'r', [nm, 'LS' + k, 'LOADON', 0], { von: 0.5, voff: 0.2, ron: 0.01, roff: 1e9 }); S.R('RS' + k, 'LS' + k, 0, 600, 12.0, y, 'v'); };
    S.R('RD1', 'V12', 'M1', 1000, 2.0, -2.4, 'v'); S.R('RD2', 'M1', 0, 1000, 2.0, -0.2, 'v'); load(1, 'M1', -1.2);
    S.off(9, -5.4);
    S.R('RB1', 'V12', 'B2', 10000, 3.6, 3.0, 'v'); S.R('RB2', 'B2', 0, 10000, 3.6, 5.2, 'v');
    A5(S, 'U2', 5.2, 3.4, ['B2', 'M2', 'M2', 'V12', 0]); S.C('CM2', 'M2', 0, 10e-6, 7.4, 4.6, 'v'); load(2, 'M2', 4.6);
    S.off(18, -11.2);
    S.R('RB3', 'V12', 'B3', 10000, 3.6, 8.8, 'v'); S.R('RB4', 'B3', 0, 10000, 3.6, 11.0, 'v');
    A5(S, 'U3', 5.2, 9.2, ['B3', 'M3I', 'M3I', 'V12', 0]); load(3, 'M3I', 10.6);
    S.v('V divider', 'M1').v('V buffer 10u', 'M2').v('V buffer bare', 'M3I');
  });

  def({ slug: 'single-supply-bias-divider-needs-a-filter-capacitor', category: 'Op-amp circuits', name: 'Single-supply AC amplifier: an unfiltered bias divider passes supply ripple with the amplifier gain',
    description: 'A gain-of-11 AC-coupled amplifier on a 9 V supply, fed from a 100 k source, is biased to half supply by a pair of 100 k resistors. The inverting input has a grounded capacitor, so for AC the gain from the bias point to the output is 11. When the divider drives the input directly, 100 mV of ripple at 1 kHz on the supply appears at the input at a third of its size (the 100 k signal source loads the divider) and leaves the amplifier amplified 11 times. The better circuit puts a 10 uF capacitor across the lower resistor and a 100 k resistor between the divider and the input, so the signal does not see the capacitor and the ripple is shunted before the input.',
    sim: SIM(1e-5, 0.1, 6, 0.01) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VS1', 'VS2'] , srcRow: true});
    S.V('VS', 'vsin', 'VS1', 'VDC', { amp: 0.1, freq: 1000, offset: 0 }, 0, 0); S.DC('VD', 'VDC', 9, 0, 1.8);
    S.V('VG', 'vsin', 'SIG', 0, { amp: 0.01, freq: 100 }, 0, 3.6);
    for (const [k, row, cb] of [[1, -1.0, 0], [2, 6.4, 10e-6]]) {
      S.off((k - 1) * 8, -row + -1.0);
      S.R('RA' + k, 'VS1', 'B' + k, 100000, 2.0, row - 0.8, 'v'); S.R('RB' + k, 'B' + k, 0, 100000, 2.0, row + 1.4, 'v');
      if (cb) S.C('CB' + k, 'B' + k, 0, cb, 3.2, row + 1.4, 'v');
      if (cb) S.R('RI' + k, 'B' + k, 'I' + k, 100000, 4.4, row + 0.2);
      S.R('RSG' + k, 'SIG', 'SS' + k, 100000, 2.2, row - 2.4); S.C('CI' + k, 'SS' + k, cb ? 'I' + k : 'B' + k, 1e-6, 3.8, row - 1.2);
      A5(S, 'U' + k, 6.2, row + 0.6, [cb ? 'I' + k : 'B' + k, 'N' + k, 'O' + k, 'VS1', 0]);
      S.R('RF' + k, 'N' + k, 'O' + k, 10000, 6.6, row - 1.8); S.R('RG' + k, 'N' + k, 'GC' + k, 1000, 6.8, row + 2.6, 'v'); S.C('CG' + k, 'GC' + k, 0, 100e-6, 6.8, row + 4.2, 'v');
    }
    S.v('V out unfiltered', 'O1').v('V out filtered', 'O2');
  });
}

/** Failure text when got is not within want +- tol. Every measured number is logged for the report. */
const near = (R, what, got, want, tol) => { R.logs.push(`${what} = ${got.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toPrecision(4)}, expected ${want} +- ${tol}`]; };

export const checks = {
  'difference-amplifier-current-sense-resistor-matching': R => [
    ...near(R, 'ideal, 12 V bus, no load', R.v('IDEAL', 0.015), 0, 0.005), ...near(R, '1 percent, 12 V bus, no load', R.v('ONE_PERCENT', 0.015), 0.1081, 0.005), ...near(R, '0.1 percent, 12 V bus, no load', R.v('TENTH_PERCENT', 0.015), 0.0109, 0.002),
    ...near(R, '1 percent, 24 V bus, no load', R.v('ONE_PERCENT', 0.05), 0.2163, 0.01), ...near(R, '0.1 percent, 24 V bus, no load', R.v('TENTH_PERCENT', 0.05), 0.0219, 0.003),
    ...near(R, 'ideal at 1 A', R.v('IDEAL', 0.09), 0.9995, 0.005), ...near(R, '1 percent at 1 A', R.v('ONE_PERCENT', 0.09), 1.2157, 0.01), ...near(R, '0.1 percent at 1 A', R.v('TENTH_PERCENT', 0.09), 1.0213, 0.005)],
  'instrumentation-amplifier-rfi-filter-capacitor-matching': R => [
    ...near(R, 'matched, 1 MHz output', R.amp('MATCHED', 1e6, 1e-3, 4e-3), 0, 1e-6), ...near(R, 'mismatched, 1 MHz output', R.amp('MISMATCHED', 1e6, 1e-3, 4e-3), 0.0734, 0.004), ...near(R, 'with Cdiff, 1 MHz output', R.amp('WITH_CDIFF', 1e6, 1e-3, 4e-3), 0.00362, 0.0004),
    ...near(R, 'mismatched, 1 kHz output', R.amp('MISMATCHED', 1e3, 1e-3, 4e-3), 0.1, 0.002), ...near(R, 'with Cdiff, 1 kHz output', R.amp('WITH_CDIFF', 1e3, 1e-3, 4e-3), 0.0991, 0.002)],
  'quarter-bridge-nonlinearity-half-bridge': R => [
    ...near(R, 'quarter bridge output', R.v('O1', 4e-3), 1.1905, 0.005), ...near(R, 'half bridge output', R.v('O2', 4e-3), 2.5, 0.01), ...near(R, 'quarter bridge error against V x / 4 (percent)', (1 - R.v('O1', 4e-3) / 1.25) * 100, 4.76, 0.1)],
  'thermistor-divider-linearising-parallel-resistor': R => {
    const p = ['0C', '25C', '50C'].map(t => R.v('PLAIN_' + t, 8e-3)), l = ['0C', '25C', '50C'].map(t => R.v('LINEAR_' + t, 8e-3));
    const dev = v => (v[1] - (v[0] + v[2]) / 2) / (v[0] - v[2]) * 100;
    return [...near(R, 'plain divider at 0 C', p[0], 2.5405, 0.005), ...near(R, 'plain divider at 25 C', p[1], 1.645, 0.005), ...near(R, 'plain divider at 50 C', p[2], 0.8689, 0.005), ...near(R, 'linearised at 0 C', l[0], 2.0817, 0.005), ...near(R, 'linearised at 25 C', l[1], 1.4508, 0.005), ...near(R, 'linearised at 50 C', l[2], 0.8201, 0.005),
      ...near(R, 'plain mid-point deviation (percent of span)', dev(p), -3.57, 0.15), ...near(R, 'linearised mid-point deviation (percent of span)', dev(l), 0, 0.05)];
  },
  'adc-reference-decoupling-pulsed-load': R => {
    const pp = n => { const w = R.win(n, 1e-5, 4e-5); return (w.max - w.min) * 1e3; };
    return [...near(R, 'ripple on bare reference (mV)', pp('BARE'), 4.0, 0.15), ...near(R, 'ripple with 100 nF (mV)', pp('CAP_100N'), 2.53, 0.15), ...near(R, 'ripple with 10 uF (mV)', pp('CAP_10U'), 0.6, 0.06)];
  },
  'anti-alias-filter-before-sampling-aliasing': R => [
    ...near(R, 'alias at 500 Hz, no filter', R.amp('HELD_NO_FILTER', 500, 0.01, 0.02), 0.994, 0.01), ...near(R, 'alias at 500 Hz, filtered', R.amp('HELD_FILTERED', 500, 0.01, 0.02), 0.025, 0.003), ...near(R, 'filter output at 9.5 kHz', R.amp('FILTER_OUT', 9500, 0.01, 0.02), 0.0254, 0.003)],
  'split-supply-virtual-ground-divider-versus-buffer': R => {
    const g = n => R.win(n, 1.99e-3, 2.4e-3);
    return [...near(R, 'divider before load', R.v('DIVIDER', 1.9e-3), 6, 0.01), ...near(R, 'divider with 10 mA load', R.v('DIVIDER', 3.5e-3), 3.273, 0.02), ...near(R, 'buffer, 10 uF, with load', R.v('BUFFER_10U', 3.5e-3), 6, 0.02),
      ...near(R, 'buffer, no capacitor, with load', R.v('BUFFER_BARE', 3.5e-3), 6, 0.02), ...near(R, 'glitch at the load step, 10 uF (mV)', (6 - g('BUFFER_10U').min) * 1e3, 8.8, 1.5), ...near(R, 'glitch at the load step, no capacitor (mV)', (6 - g('BUFFER_BARE').min) * 1e3, 230, 15)];
  },
  'single-supply-bias-divider-needs-a-filter-capacitor': R => [
    ...near(R, 'ripple at output, divider at input', R.amp('OUT_UNFILTERED', 1000, 0.05, 0.1), 0.3666, 0.01), ...near(R, 'ripple at output, filtered bias', R.amp('OUT_FILTERED', 1000, 0.05, 0.1), 0, 0.0005),
    ...near(R, 'signal at output, divider at input', R.amp('OUT_UNFILTERED', 100, 0.05, 0.1), 0.0366, 0.002), ...near(R, 'signal at output, filtered bias', R.amp('OUT_FILTERED', 100, 0.05, 0.1), 0.055, 0.002)],
};
