import { sch, SIM, OP, D4148, zen } from './_ex.mjs';

// Common circuits that are usually built wrong, part 2: analog (agent EX, 2026-11-08).
const cat = 'Op-amp circuits';
const OPA = { gain: 1e5, gbw: 1e6, slew: 1e7, rail: 0, rout: 50 };
const OPR = { gain: 1e5, gbw: 1e6, slew: 1e6, rail: 0, rout: 50 };
const A3 = (S, id, col, row, nets, p = OPA) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');

export default function (def) {
  def({ slug: 'opamp-capacitive-load-isolation-resistor', category: cat, name: 'Op-amp driving 10 nF: the bare follower rings, an isolation resistor alone does not fix it, dual feedback does',
    description: 'A voltage follower with 1 MHz gain-bandwidth and 50 ohm output resistance drives 10 nF of cable capacitance. The output resistance and the load form a pole at 318 kHz inside the loop bandwidth, so a 1 V step overshoots by 38 percent. A 100 ohm isolation resistor alone with the feedback on the load side makes it worse, 58 percent. The isolation resistor with dual feedback, 1 k from the load and 10 nF from the amplifier output, takes the high-frequency feedback before the load pole and brings the overshoot down to 6 percent.',
    sim: SIM(2e-8, 6e-5, 1.6, 5e-6) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vpulse', 'IN', 0, { v1: 0, v2: 1, delay: 5e-6, rise: 1e-8, fall: 1e-8, width: 1, period: 2 }, 0, 0);
    A3(S, 'U1', 2.2, -1.4, ['IN', 'OUT1', 'OUT1']); S.C('CL1', 'OUT1', 0, 10e-9, 4.4, -0.6, 'v');
    S.off(9, -4);
    A3(S, 'U2', 2.2, 2.6, ['IN', 'OUT2', 'AMP2']); S.R('RISO2', 'AMP2', 'OUT2', 100, 3.8, 3.0); S.C('CL2', 'OUT2', 0, 10e-9, 5.0, 3.8, 'v');
    S.off(18, -8);
    A3(S, 'U3', 2.2, 6.6, ['IN', 'FB3', 'AMP3']); S.R('RISO3', 'AMP3', 'OUT3', 100, 3.8, 7.0); S.C('CL3', 'OUT3', 0, 10e-9, 5.0, 7.8, 'v');
    S.R('RF3', 'OUT3', 'FB3', 1000, 4.0, 9.2); S.C('CF3', 'AMP3', 'FB3', 10e-9, 3.0, 5.2);
    S.v('V bare', 'OUT1').v('V riso only', 'OUT2').v('V dual feedback', 'OUT3').v('V in', 'IN');
  });

  def({ slug: 'adc-driver-rc-filter-charge-kickback', category: 'Data converters', name: 'ADC input driver: the RC filter that feeds the sampling capacitor',
    description: 'A SAR converter samples through a 100 ohm switch into 20 pF, starting from an empty capacitor each time, with a 300 ns acquisition window. An op-amp (300 kHz gain-bandwidth) driving it directly is knocked down by 0.82 V by the charge step. A 33 ohm and 1 nF filter holds the charge locally: the driver output dips by only 47 mV and the sample is within 5 mV of the input. A filter with a 3.3 us time constant is too slow for the window and the sample is 45 mV low.',
    sim: SIM(2e-9, 1.2e-5, 3, 1.2e-6) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.DC('VIN', 'IN', 2.5, 0, 0);
    S.V('VA', 'vpulse', 'ACQ', 0, { v1: 0, v2: 5, delay: 2e-6, rise: 1e-9, fall: 1e-9, width: 3e-7, period: 5e-6 }, 0, 2.4);
    S.V('VR', 'vpulse', 'RST', 0, { v1: 5, v2: 0, delay: 2e-6, rise: 1e-9, fall: 1e-9, width: 3e-7, period: 5e-6 }, 0, 4.4);
    for (const [k, row, rf, cf] of [[1, -1.5, 0.01, 0], [2, 3, 33, 1e-9], [3, 7.5, 3300, 1e-9]]) {
      S.off((k - 1) * 8, -row + -1.5);
      A3(S, 'U' + k, 1.8, row, ['IN', 'DRV' + k, 'DRV' + k], { gain: 1e5, gbw: 3e5, slew: 5e6, rail: 0, rout: 50 });
      S.R('RF' + k, 'DRV' + k, 'FB' + k, rf, 3.4, row - 0.5);
      if (cf) S.C('CF' + k, 'FB' + k, 0, cf, 4.4, row + 0.6, 'v');
      S.p('SA' + k, 'vswitch', 5.6, row - 0.4, 'r', ['FB' + k, 'S' + k, 'ACQ', 0], { von: 2.5, voff: 2.0, ron: 100, roff: 1e12 });
      S.C('CS' + k, 'S' + k, 0, 20e-12, 6.8, row + 0.6, 'v');
      S.p('SR' + k, 'vswitch', 7.6, row + 0.6, 'r', ['S' + k, 0, 'RST', 0], { von: 2.5, voff: 2.0, ron: 10, roff: 1e12 });
    }
    S.v('V sample1', 'S1').v('V sample2', 'S2').v('V sample3', 'S3').v('V drive1', 'FB1').v('V drive2', 'FB2');
  });

  def({ slug: 'half-wave-precision-rectifier-clamp-diode', category: cat, name: 'Precision half-wave rectifier: the clamp diode keeps the op-amp out of saturation',
    description: 'An inverting half-wave rectifier works with one diode in the feedback path, but on the half-cycle it blocks the op-amp output runs into the negative rail and has to slew back (1 V per microsecond here) before the next half-cycle can start. The second diode from the inverting input to the output clamps the output at one diode drop below zero, so the loop stays closed. At 20 kHz and 1 V peak the clamped version has an average output of 0.314 V (ideal 0.318 V) and the one without the diode only 0.097 V.',
    sim: SIM(1e-7, 4e-4, 1.4, 4e-5) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 20000 }, 0, 0);
    S.R('R1', 'IN', 'N1', 10000, 1.6, -1.8); S.R('RF1', 'N1', 'OUT1', 10000, 3.4, -2.8);
    A3(S, 'U1', 3.0, -1.0, [0, 'N1', 'A1'], OPR); S.D('D2', 'A1', 'OUT1', D4148, 4.6, -1.0); S.D('D1', 'N1', 'A1', D4148, 3.0, -2.8, 'h');
    S.R('RL1', 'OUT1', 0, 10000, 5.8, -0.2, 'v');
    S.R('R2', 'IN', 'N2', 10000, 1.6, 2.2); S.R('RF2', 'N2', 'OUT2', 10000, 3.4, 1.2);
    A3(S, 'U2', 3.0, 3.0, [0, 'N2', 'A2'], OPR); S.D('D4', 'A2', 'OUT2', D4148, 4.6, 3.0);
    S.R('RL2', 'OUT2', 0, 10000, 5.8, 3.8, 'v');
    S.v('V in', 'IN').v('V clamped', 'OUT1').v('V no clamp', 'OUT2').v('V amp1', 'A1').v('V amp2', 'A2');
  });

  def({ slug: 'sallen-key-low-pass-gbw-ruins-stopband', category: 'Filters', name: 'Sallen-Key low-pass: a slow op-amp wrecks the stopband',
    description: 'A 100 kHz Sallen-Key low-pass with Q = 2, built twice from the same resistors and capacitors. With a 100 MHz gain-bandwidth op-amp the response follows the design: 14 dB at the corner and 32 dB down at 1 MHz. With a 500 kHz op-amp, five times the corner, the gain has fallen by 100 kHz: the peak is only 4 dB, the response is different from the design, and above a few MHz the stopband is 7 dB worse. Op-amp bandwidth should be 50 to 100 times the filter corner.',
    ac: ['V1', 1e3, 1e8], sim: SIM(1e-7, 1e-4, 2, 1e-5) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 10000 }, 0, 0);
    for (const [k, row, gbw] of [[1, -1.6, 1e8], [2, 3.4, 5e5]]) {
      S.off((k - 1) * 8, -row + -1.6);
      S.R('RA' + k, 'IN', 'X' + k, 1590, 1.6, row - 0.4); S.R('RB' + k, 'X' + k, 'P' + k, 1590, 3.0, row - 0.4);
      S.C('C1' + k, 'X' + k, 'O' + k, 1e-9, 3.0, row - 1.6, 'h'); S.C('C2' + k, 'P' + k, 0, 1e-9, 4.0, row + 0.6, 'v');
      A3(S, 'U' + k, 5.4, row, ['P' + k, 'M' + k, 'O' + k], { gain: 1e5, gbw, slew: 1e9, rail: 0, rout: 1 });
      S.R('RG' + k, 'M' + k, 0, 10000, 6.6, row + 1.6, 'v'); S.R('RH' + k, 'O' + k, 'M' + k, 15000, 6.6, row - 1.4);
    }
    S.v('V fast', 'O1').v('V slow', 'O2');
  });

  def({ slug: 'photodiode-tia-feedback-capacitor-peaking', category: 'Sensors', name: 'Photodiode amplifier: the feedback capacitor decides between ringing and speed',
    description: 'A photodiode with 100 pF of junction capacitance feeds a transimpedance amplifier with a 100 k feedback resistor and a 1 MHz op-amp. With no feedback capacitor the input capacitance adds a zero to the noise gain and a current step overshoots by 82 percent. A 12 pF capacitor, about sqrt(Cin / (2 pi Rf GBW)), gives 16 percent overshoot and a 2.2 us rise. A 100 pF capacitor removes the overshoot and makes the rise ten times slower, 21.6 us.',
    sim: SIM(1e-8, 6e-5, 3, 6e-6) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    for (const [k, row, cf] of [[1, -2, 0], [2, 2.6, 12e-12], [3, 7.2, 100e-12]]) {
      S.off((k - 1) * 8, -row + -2);
      S.p('I' + k, 'ifunc', 0, row, 'v', [0, 'N' + k], { wave: 'square', freq: 5000, ipp: 10e-6, levels: 'from0', duty: 0.5, delay: 5e-6 }, null);
      S.C('CD' + k, 'N' + k, 0, 100e-12, 1.4, row + 0.2, 'v');
      A3(S, 'U' + k, 4.2, row, [0, 'N' + k, 'O' + k]);
      S.R('RF' + k, 'N' + k, 'O' + k, 100000, 3.4, row - 1.6);
      if (cf) S.C('CF' + k, 'N' + k, 'O' + k, cf, 3.4, row - 2.6);
    }
    S.v('V no cf', 'O1').v('V cf 12p', 'O2').v('V cf 100p', 'O3');
  });
}

/** Failure text when got is not within want +- tol. Every measured number is logged for the report. */
const near = (R, what, got, want, tol) => { R.logs.push(`${what} = ${got.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toPrecision(4)}, expected ${want} +- ${tol}`]; };
const rise = (R, n) => { const a = R.edges(n, 'rise', 0.1).find(t => t > 4e-6), b = R.edges(n, 'rise', 0.9).find(t => t > 4e-6); return (b - a) * 1e6; };

export const checks = {
  'opamp-capacitive-load-isolation-resistor': R => [
    ...near(R, 'bare follower peak', R.win('BARE', 5e-6, 6e-5).max, 1.382, 0.03), ...near(R, 'isolation resistor only peak', R.win('RISO_ONLY', 5e-6, 6e-5).max, 1.579, 0.03),
    ...near(R, 'dual feedback peak', R.win('DUAL_FEEDBACK', 5e-6, 6e-5).max, 1.064, 0.03), ...near(R, 'dual feedback final', R.v('DUAL_FEEDBACK', 5.9e-5), 1, 0.01)],
  'adc-driver-rc-filter-charge-kickback': R => [
    ...near(R, 'sample, no filter', R.v('SAMPLE1', 2.299e-6), 2.5027, 0.003), ...near(R, 'sample, 33 ohm and 1 nF', R.v('SAMPLE2', 2.299e-6), 2.5017, 0.003), ...near(R, 'sample, 3.3 k and 1 nF', R.v('SAMPLE3', 2.299e-6), 2.4536, 0.005),
    ...near(R, 'driver dip, no filter', R.win('DRIVE1', 2e-6, 3e-6).min, 1.685, 0.04), ...near(R, 'driver dip, 33 ohm and 1 nF', R.win('DRIVE2', 2e-6, 3e-6).min, 2.453, 0.01)],
  'half-wave-precision-rectifier-clamp-diode': R => [
    ...near(R, 'mean with clamp diode', R.win('CLAMPED', 1e-4, 3e-4).mean, 0.3137, 0.006), ...near(R, 'mean without clamp diode', R.win('NO_CLAMP', 1e-4, 3e-4).mean, 0.0972, 0.02),
    ...near(R, 'amplifier output with clamp, minimum', R.win('AMP1', 1e-4, 3e-4).min, -0.48, 0.05), ...near(R, 'amplifier output without clamp, minimum', R.win('AMP2', 1e-4, 3e-4).min, -15, 0.2)],
  'photodiode-tia-feedback-capacitor-peaking': R => [
    ...near(R, 'peak without Cf', R.win('NO_CF', 6e-6, 1e-4).max, 1.82, 0.03), ...near(R, 'peak with 12 pF', R.win('CF_12P', 6e-6, 1e-4).max, 1.156, 0.02), ...near(R, 'peak with 100 pF', R.win('CF_100P', 6e-6, 1e-4).max, 0.996, 0.01),
    ...near(R, 'rise time 10-90 percent without Cf (us)', rise(R, 'NO_CF'), 1.353, 0.15), ...near(R, 'rise time with 12 pF (us)', rise(R, 'CF_12P'), 2.21, 0.2), ...near(R, 'rise time with 100 pF (us)', rise(R, 'CF_100P'), 21.6, 1.5)],
};

export const acChecks = {
  'sallen-key-low-pass-gbw-ruins-stopband': A => {
    const db = (n, f) => A.db(n, f), t = (what, got, want, tol) => (A.logs.push(`${what} = ${got.toFixed(2)} dB (want ${want} +- ${tol})`), Math.abs(got - want) <= tol ? [] : [`${what}: ${got.toFixed(2)} dB, expected ${want} +- ${tol}`]);
    return [...t('fast 100 kHz', db('FAST', 1e5), 14.0, 0.6), ...t('fast 1 MHz', db('FAST', 1e6), -32.0, 1), ...t('fast 10 MHz', db('FAST', 1e7), -70.9, 1.5),
      ...t('slow 100 kHz', db('SLOW', 1e5), 4.0, 0.6), ...t('slow 1 MHz', db('SLOW', 1e6), -46.9, 1), ...t('slow 10 MHz', db('SLOW', 1e7), -64.0, 1.5)];
  },
};
