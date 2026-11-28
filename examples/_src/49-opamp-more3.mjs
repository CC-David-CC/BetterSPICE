import { sch, SIM, OP, D4148 } from './_an.mjs';

// More op-amp circuits, part 3 (agent AN, 2026-11-04).
const cat = 'Op-amp circuits';
const A = (S, id, col, row, nets, p = OP) => S.p(id, 'opamp', col, row, 'r', nets, p, '3pin');
const SWI = (S, id, a, b, cp, col, row, ron = 1) => S.p(id, 'vswitch', col, row, 'r', [a, b, cp, 0], { von: 2.5, voff: 2.0, ron, roff: 1e12 });
const lab = (...n) => ({ labels: n });
const mag = (re, im) => Math.hypot(re, im);

export default function (def) {
  def({ slug: 'ac-voltmeter-average-responding-rectifier', category: cat, name: 'Average-responding AC voltmeter: precision rectifier, filter and calibrating gain',
    description: 'A precision full-wave rectifier makes |Vin|, an RC filter averages it (the mean of a sine of peak Vp is 2Vp/π = 0.637 Vp) and a gain of 1.1107 = π / (2√2) scales that mean so the DC output reads the RMS value of a sine: a 2 V peak, 1 kHz sine gives 1.414 V. This is how most inexpensive AC meters work (and why they misread non-sinusoidal waves).',
    sim: SIM(5e-6, 0.25, 3, 0.025) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 2, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'N1', 10000, 1, -0.4); A(S, 'U1', 2.7, -0.4, [0, 'N1', 'OA']);
    S.D('D1', 'X', 'OA', D4148, 2.7, -2.0); S.D('D2', 'OA', 'N1', D4148, 2.7, 1.2);
    S.R('R2', 'N1', 'X', 10000, 1.8, -3.0);
    S.R('R3', 'IN', 'N2', 10000, 4.7, -1.6); S.R('R4', 'X', 'N2', 5000, 4.7, 0.2);
    S.R('R5', 'N2', 'REC', 10000, 5.8, -1.6); A(S, 'U2', 6.0, 0.8, [0, 'N2', 'REC']);
    S.R('R6', 'REC', 'AVG', 10000, 7.4, 0.2); S.C('C1', 'AVG', 0, 2.2e-6, 8.2, 1.4, 'v');
    A(S, 'U3', 9.4, 0.2, ['AVG', 'G', 'DC']); S.R('RF', 'G', 'DC', 1107, 9.4, -1.6); S.R('RG', 'G', 0, 10000, 8.6, 1.6, 'v');
    S.v('V in', 'IN').v('V rect', 'REC').v('V avg', 'AVG').v('V dc', 'DC');
    S.note('Mean of |sin| is 0.637 Vp = 1.273 V for Vp = 2 V; times 1.1107 = 1.414 V = Vp / sqrt(2). The filter has a 22 ms time constant.');
  });

  def({ slug: 'peak-to-peak-detector-two-opamp-peaks', category: cat, name: 'Peak-to-peak detector: positive and negative precision peak holds and a subtractor',
    description: 'Two precision peak detectors (a diode in each op-amp loop, a hold capacitor and a follower), one for the positive and one for the negative peaks, feed a difference amplifier: the output is Vpp whatever the DC level of the signal. The input is a 1 kHz sine of 1 V amplitude riding on 0.3 V of DC. The peaks are +1.3 V and -0.7 V and the output reads 2.02 V (each held peak is within 10 mV of the true one: the diode loops overshoot slightly).',
    sim: SIM(2e-6, 0.008, 3, 0.0008) }, c => {
const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1, freq: 1000, offset: 0.3 }, 8, 18);
    A(S, 'U1', 20, 10, ['IN', 'PK', 'A1']); S.D('D1', 'A1', 'PK', D4148, 28, 10); S.C('C1', 'PK', 0, 100e-9, 33, 13, 'v');
    S.p('U2', 'opamp', 42, 10, 'mx', ['PK', 'PKB', 'PKB'], OP, '3pin');
    S.p('U3', 'opamp', 20, 26, 'mx', ['IN', 'NK', 'A2'], OP, '3pin'); S.D('D2', 'NK', 'A2', D4148, 28, 26, 'H'); S.C('C2', 'NK', 0, 100e-9, 33, 29, 'v');
    S.p('U4', 'opamp', 42, 26, 'mx', ['NK', 'NKB', 'NKB'], OP, '3pin');
    S.R('R1', 'NKB', 'N5', 10000, 52, 24); S.R('R2', 'N5', 'OUT', 10000, 62, 24);
    S.R('R3', 'PKB', 'P5', 10000, 52, 12); S.R('R4', 'P5', 0, 10000, 56, 16, 'v');
    S.p('U5', 'opamp', 62, 18, 'mx', ['P5', 'N5', 'OUT'], OP, '3pin');
    S.v('V in', 'IN').v('PKB', 'PKB').v('NKB', 'NKB').v('V pp', 'OUT');
    S.note('PKB (positive peak) settles to +1.3 V, NKB (negative peak) to -0.7 V; V pp = PKB - NKB = 2.02 V (independent of the 0.3 V offset).');
  });

  def({ slug: 'dc-servo-amplifier-offset-removal', category: cat, name: 'DC servo: an integrator removes the offset of a gain-100 amplifier',
    description: 'A non-inverting amplifier of gain 100 amplifies a 1 mV, 1 kHz signal that sits on a 5 mV DC offset: without help the output carries 0.5 V of DC. A slow integrator (0.1 s) watches the output and feeds a correction into the input network until the DC output is zero, while the 1 kHz signal still gets its full gain. The offset disappears with a time constant of 0.1 s.',
    sim: SIM(1e-5, 0.6, 0.8, 0.06) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'SIG', 0, { amp: 1e-3, freq: 1000 }, 0, 0); S.V('VO', 'vdc', 'IN', 'SIG', { v: 5e-3 }, 0, -1.2);
    S.R('RA', 'IN', 'P', 1000, 1.4, -0.4); S.R('RB', 'SV', 'P', 100000, 1.4, 1.6);
    A(S, 'U1', 3.2, 0.2, ['P', 'N', 'OUT']); S.R('RF', 'N', 'OUT', 100000, 3.2, -1.8); S.R('RG', 'N', 0, 1000, 2.4, 1.8, 'v');
    S.R('RS', 'OUT', 'M', 100000, 5.0, -0.2); A(S, 'U2', 6.8, 0.2, [0, 'M', 'SV']); S.C('CS', 'M', 'SV', 1e-6, 6.8, -1.8, 'h', { ic: 0 });
    S.v('V out', 'OUT').v('V servo', 'SV');
    S.note('Without the servo V out would be 0.505 V of DC plus the signal. V servo drifts to about -0.5 V and cancels it (time constant 0.1 s).');
  });

  def({ slug: 'capacitance-multiplier-miller-opamp', category: cat, name: 'Capacitance multiplier: a 1 nF capacitor behaves like 101 nF',
    description: 'A 1 nF capacitor is connected between the input and the output of an inverting amplifier of gain -100. The Miller effect makes the input see 1 nF × (1 + 100) = 101 nF. With the 10 kΩ source and the amplifier\'s 10 kΩ input resistor the step response has a time constant of 5 kΩ × 101 nF = 0.505 ms, instead of the 5 µs of the same RC with the plain 1 nF capacitor drawn underneath for comparison.',
    sim: SIM(2e-7, 3e-3, 0.2, 0.0004) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.V('V1', 'vpwl', 'SRC', 0, { points: [[0, 0], [1e-4, 0], [1.001e-4, 0.1], [1, 0.1]] }, 8, 18);
    S.R('RS', 'SRC', 'IN', 10000, 14, 12); S.R('R1', 'IN', 'N', 10000, 22, 12); A(S, 'U1', 30, 14, [0, 'N', 'OUT']);
    S.C('C1', 'IN', 'OUT', 1e-9, 26, 5, 'h'); S.R('R2', 'N', 'OUT', 1e6, 30, 9);
    S.R('RS2', 'SRC', 'PLAIN', 10000, 14, 24); S.R('R3', 'PLAIN', 0, 10000, 20, 27, 'v'); S.C('C2', 'PLAIN', 0, 1e-9, 25, 27, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').v('V plain', 'PLAIN');
    S.note('V in reaches half of the 0.1 V step with tau = 0.505 ms (Ceff = 101 nF); V plain, the same network with a real 1 nF, takes 5 us.');
  });

  def({ slug: 'schmitt-trigger-noninverting-comparator-thresholds', category: cat, name: 'Non-inverting Schmitt trigger with comparator: thresholds from two resistors',
    description: 'Resistor R1 (10 k) connects the input to the non-inverting pin and R2 (100 k) feeds the 0 / 5 V output back to it, while the inverting pin is held at 2.5 V. The output switches up when Vin reaches 2.5 × (1 + R1/R2) = 2.75 V and down when it falls to 2.5 × (1 + R1/R2) − 5 V × R1/R2 = 2.25 V: a 0.5 V hysteresis band. A 100 Hz triangle crosses both thresholds and the edges occur at exactly these values.',
    sim: SIM(1e-6, 0.02, 6, 0.002) }, c => {
    const S = sch(c, { W: 13, H: 12, labels: ['VCC'] });
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 100, vpp: 5, levels: 'from0' }, 0, 0); S.DC('VC', 'VCC', 5, 0, 1.4); S.DC('VR', 'REF', 2.5, 0, 2.8);
    S.R('R1', 'IN', 'P', 10000, 1.4, -0.4); S.R('R2', 'OUT', 'P', 100000, 2.6, 1.6);
    S.p('U1', 'comparator', 3.4, 0.2, 'r', ['P', 'REF', 'OUT', 'VCC', 0], { tpd: 1e-7 });
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('Rising threshold 2.75 V, falling threshold 2.25 V. V in is the triangle; V out is high between the two crossings.');
  });

  def({ slug: 'gyrator-lc-band-pass-filter', category: cat, name: 'Band-pass filter with a gyrator instead of an inductor',
    description: 'The gyrator (a follower, 100 Ω, 1 MΩ and 10 nF) makes node A behave like a 1 H inductor in series with 100 Ω. With a 1 µF capacitor in parallel and a 10 kΩ source it forms a parallel-resonant band-pass at about 160 Hz with no real coil. The AC analysis follows the exact transfer function of this network within a fraction of a dB.',
    ac: ['V1', 10, 5000], sim: SIM(2e-5, 0.1, 1, 0.01) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'SRC', 0, { amp: 1, freq: 160 }, 0, 0); S.R('RS', 'SRC', 'A', 10000, 1.4, -0.4); S.C('CT', 'A', 0, 1e-6, 2.6, 1.6, 'v');
    S.R('R1', 'A', 'F', 100, 3.4, -2.0); S.C('C1', 'A', 'B', 10e-9, 3.4, -0.4); S.R('R2', 'B', 0, 1e6, 4.2, 1.6, 'v');
    A(S, 'U1', 5.4, -0.4, ['B', 'F', 'F']);
    S.v('V src', 'SRC').v('V a', 'A');
    S.note('Z(A) = R1 (1 + s R2 C1) / (1 + s R1 C1) is R1 in series with L = R1 R2 C1 = 1 H below 16 kHz. f0 = 1 / (2 pi sqrt(L CT)) = 159 Hz.');
  });

  def({ slug: 't-network-inverting-amplifier-gain-1000', category: cat, name: 'Gain of -1000 with modest resistors: T-network feedback',
    description: 'An inverting amplifier of gain -1000 normally needs a 10 MΩ feedback resistor. A T network (100 k, 100 k and a 1 kΩ leg to ground) gives the same effective feedback resistance, 100 k + 100 k + (100 k × 100 k) / 1 k = 10.2 MΩ, so the gain is -10.2 MΩ / 10 kΩ = -1020 with resistors no larger than 100 kΩ. A 1 mV, 100 Hz input gives 1.02 V.',
    sim: SIM(2e-5, 0.03, 1.5, 0.003) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 1e-3, freq: 100 }, 0, 0); S.R('R1', 'IN', 'N', 10000, 1.4, 0);
    A(S, 'U1', 3.0, 0, [0, 'N', 'OUT']); S.R('R2', 'N', 'J', 100000, 3.0, -2.2); S.R('R3', 'J', 'OUT', 100000, 4.6, -2.2); S.R('R4', 'J', 0, 1000, 3.8, -0.4, 'v');
    S.v('V in', 'IN').v('V out', 'OUT').v('V j', 'J');
    S.note('Gain = -(R2 + R3 + R2 R3 / R4) / R1 = -1020. The leg R4 makes the voltage at J a 1 / 101 attenuated copy... of the output.');
  });

  def({ slug: 'lossy-integrator-bounded-dc-gain', category: cat, name: 'Lossy integrator: a resistor across the capacitor limits the DC gain',
    description: 'A real integrator drifts into the rails because DC offsets integrate forever. A 100 kΩ resistor across the 1.59 nF feedback capacitor makes it a first-order low-pass with a DC gain of -10 (20 dB) and a corner at 1 / (2π · 100 k · 1.59 nF) = 1 kHz: above the corner it integrates (-20 dB per decade), below it it is a plain amplifier and cannot saturate on offset.',
    ac: ['V1', 10, 1e5], sim: SIM(1e-5, 4e-3, 1.5, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.1, freq: 1000 }, 0, 0); S.R('R1', 'IN', 'N', 10000, 1.4, 0);
    A(S, 'U1', 3.0, 0, [0, 'N', 'OUT']); S.R('RF', 'N', 'OUT', 100000, 3.0, -2.2); S.C('CF', 'N', 'OUT', 1.59e-9, 3.0, -3.8);
    S.v('V in', 'IN').v('V out', 'OUT');
    S.note('H(s) = -(Rf / R1) / (1 + s Rf Cf): -20 dB... DC gain 20 dB, -3 dB at 1 kHz, then -20 dB per decade.');
  });

  def({ slug: 'wide-band-pass-filter-two-first-order-stages', category: cat, name: 'Wide band-pass filter: a first-order high-pass and low-pass in cascade',
    description: 'When the pass band spans decades there is no need for a resonant filter: an inverting high-pass stage with its corner at 100 Hz followed by an inverting low-pass stage with its corner at 10 kHz (each of gain 1) gives a flat 40 dB-wide band between them with 20 dB per decade skirts. The AC analysis shows -3 dB at the two corners, -20 dB one decade outside.',
    ac: ['V1', 1, 1e6], sim: SIM(1e-6, 4e-3, 1.5, 4e-4) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 0.5, freq: 1000 }, 0, 0);
    S.C('C1', 'IN', 'M1', 159e-9, 1.2, -0.4); S.R('R1', 'M1', 'N1', 10000, 2.0, -0.4); A(S, 'U1', 3.4, -0.4, [0, 'N1', 'MID']); S.R('R2', 'N1', 'MID', 10000, 3.4, -2.2);
    S.R('R3', 'MID', 'N2', 10000, 5.0, -0.4); A(S, 'U2', 6.4, -0.4, [0, 'N2', 'OUT']); S.R('R4', 'N2', 'OUT', 10000, 6.4, -2.2); S.C('C2', 'N2', 'OUT', 1.59e-9, 6.4, -3.8);
    S.v('V in', 'IN').v('V mid', 'MID').v('V out', 'OUT');
    S.note('Stage 1: H = s tau1 / (1 + s tau1), tau1 = R1 C1 (100 Hz). Stage 2: H = 1 / (1 + s tau2), tau2 = R4 C2 (10 kHz). Two inversions: net gain +1.');
  });

  def({ slug: 'programmable-gain-instrumentation-amplifier', category: cat, name: 'Instrumentation amplifier with switch-selected gain (11, 21, 51, 101)',
    description: 'The gain of a three-op-amp instrumentation amplifier is 1 + 2R / RG, so one resistor sets it. Four resistors (5 k, 2.5 k, 1 k, 500 Ω) are switched in turn between the two input op-amps for gains of 11, 21, 51 and 101 while a 10 mV, 1 kHz differential signal rides on 2.5 V of common mode. The output grows from 110 mV to 1.01 V and the common mode never appears at the output.',
    sim: SIM(4e-6, 0.012, 1.5, 0.001) }, c => {
const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['INP', 'CM', 'C1', 'C2', 'C3', 'C4'] });
    S.DC('VCM', 'CM', 2.5, 8, 42); S.V('VD', 'vsin', 'INP', 'CM', { amp: 0.01, freq: 1000 }, 14, 42);
    A(S, 'U1', 42, 13, ['INP', 'N1', 'O1']); S.R('RF1', 'N1', 'O1', 25000, 42, 7);
    S.p('U2', 'opamp', 42, 31, 'mx', ['CM', 'N2', 'O2'], OP, '3pin'); S.R('RF2', 'N2', 'O2', 25000, 42, 37);
    [[5000, 'C1'], [2500, 'C2'], [1000, 'C3'], [500, 'C4']].forEach(([r, ctl], k) => {
      const x = 10 + 8 * k;
      S.R('RG' + (k + 1), 'N1', 'M' + (k + 1), r, x, 20, 'v');
      S.p('S' + (k + 1), 'vswitch', x, 25, 'd', ['M' + (k + 1), 'N2', ctl, 0], { von: 2.5, voff: 2.0, ron: 1, roff: 1e12 });
      S.V('VC' + (k + 1), 'vpulse', ctl, 0, { v1: 0, v2: 5, delay: k * 3e-3, width: 3e-3, period: 12e-3, rise: 1e-7, fall: 1e-7 }, 22 + 5 * k, 42);
    });
    S.R('RA', 'O1', 'N3', 10000, 51, 13); S.R('RB', 'N3', 'OUT', 10000, 60, 8); S.R('RC', 'O2', 'P3', 10000, 51, 31); S.R('RD', 'P3', 0, 10000, 53, 35, 'v');
    A(S, 'U3', 60, 22, ['P3', 'N3', 'OUT']);
    S.v('V out', 'OUT').v('V o1', 'O1');
    S.note('Gain = 1 + 50 k / RG: 11, 21, 51, 101 for RG = 5 k, 2.5 k, 1 k, 500 ohm, selected 3 ms each. The 2.5 V common mode is rejected.');
  });

  def({ slug: 'thermocouple-amplifier-type-k-with-cold-junction', category: cat, name: 'Type-K thermocouple amplifier with cold-junction compensation: 10 mV per degree C',
    description: 'A type-K thermocouple gives about 41 µV per degree C between the hot and the cold (terminal) junction. The cold-junction source adds the 1.025 mV a thermocouple would give for the terminal block at 25 °C, so the amplifier (gain 244) sees 41 µV × T and puts out 10 mV per degree from 0 °C: 0.25, 0.5, 1.0, 1.5, 2.0 and 3.0 V for 25, 50, 100, 150, 200 and 300 °C.',
    sim: SIM(1e-5, 0.012, 3.5, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    const T = [25, 50, 100, 150, 200, 300], pts = [];
    T.forEach((t, k) => { pts.push([k * 2e-3, 41e-6 * (t - 25)], [(k + 1) * 2e-3 - 1e-6, 41e-6 * (t - 25)]); });
    S.V('VT', 'vpwl', 'TC', 0, { points: pts }, 0, 0); S.DC('VJ', 'IN', 1.025e-3, 0, -1.4, 'TC');
    A(S, 'U1', 2.4, 0.2, ['IN', 'N', 'OUT']); S.R('RF', 'N', 'OUT', 24300, 2.4, -1.8); S.R('RG', 'N', 0, 100, 1.6, 1.8, 'v');
    S.v('V tc', 'TC').v('V in', 'IN').v('V out', 'OUT');
    S.note('V out = 244 x 41 uV x T = 10 mV per degree C. Steps of 2 ms: 25, 50, 100, 150, 200, 300 degrees C hot-junction temperature.');
  });

  def({ slug: 'bidirectional-current-sense-amplifier-with-reference', category: cat, name: 'Bidirectional current sense: difference amplifier around a 2.5 V reference',
    description: 'The current of a load flows both ways through a 0.1 Ω shunt (a supply that swings from -10 V to +10 V into 10 Ω, so ±1 A with the common mode moving by ±10 V). A difference amplifier of gain 20 with its reference pin at 2.5 V turns the shunt voltage into 2.5 V ± 2 V, centred in the range of a single-supply ADC: 0.5 V at -1 A, 2.5 V at 0 A, 4.5 V at +1 A.',
    sim: SIM(1e-5, 0.01, 6, 0.001) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('VS', 'vpwl', 'SRC', 0, { points: [[0, -10], [2e-3 - 1e-6, -10], [2e-3, -5], [4e-3 - 1e-6, -5], [4e-3, 0], [6e-3 - 1e-6, 0], [6e-3, 5], [8e-3 - 1e-6, 5], [8e-3, 10], [1, 10]] }, 0, 0);
    S.DC('VR', 'VREF', 2.5, 0, 1.6);
    S.R('RSH', 'SRC', 'B', 0.1, 1.4, -2.0); S.R('RL', 'B', 0, 10, 2.6, -0.6, 'v');
    S.R('R1', 'B', 'N', 1000, 1.6, 0.8); S.R('R2', 'N', 'OUT', 20000, 3.0, -1.0);
    S.R('R3', 'SRC', 'P', 1000, 1.6, 2.4); S.R('R4', 'P', 'VREF', 20000, 3.0, 3.8);
    A(S, 'U1', 4.2, 1.6, ['P', 'N', 'OUT']);
    S.v('V out', 'OUT').v('V src', 'SRC').v('V load', 'B');
    S.note('Vout = 2.5 V + 20 x 0.1 ohm x I. The shunt is at a common-mode voltage of up to 10 V, which the difference amplifier rejects.');
  });

  const lockin = (slug, name, description, phase, expect) => def({ slug, category: cat, name, description, sim: SIM(1e-5, 0.5, 1.5, 0.05) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99, labels: ['VCC'] });
    S.V('V1', 'vsin', 'SIG', 0, { amp: 1, freq: 1000, phase }, 8, 24); S.V('V2', 'vsin', 'IN', 'SIG', { amp: 0.5, freq: 1700 }, 8, 18);
    S.R('R1', 'IN', 'N', 10000, 16, 12); S.R('R2', 'N', 'OUT', 10000, 30, 8);
    SWI(S, 'S1', 'IN', 'P', 'REF', 16, 20); SWI(S, 'S2', 'P', 0, 'NREF', 22, 24);
    A(S, 'U1', 30, 14, ['P', 'N', 'OUT']);
    S.V('VR', 'vsquare', 'REF', 0, { vlo: 0, vhi: 5, freq: 1000 }, 8, 32);
    S.p('GN', 'gate', 14, 32, 'r', ['REF', 'NREF'], {}, 'inv'); S.DC('VC', 'VCC', 5, 8, 42);
    S.R('RF', 'OUT', 'AVG', 100000, 40, 14); S.C('CF', 'AVG', 0, 1e-6, 45, 17, 'v');
    S.v('V sig', 'IN').v('V ref', 'REF').v('V rect', 'OUT').v('V avg', 'AVG');
    S.note('The switches pass the signal (REF high) or ground the + input (REF low): the amplifier then has gain +1 or -1, in step with the reference.',
      'The 0.1 s filter keeps the DC part. ' + expect);
  });
  lockin('synchronous-detector-in-phase', 'Synchronous (lock-in) detector with the reference in phase',
    'A 1 kHz signal of 1 V amplitude hides next to a 1.7 kHz interferer of 0.5 V. A sign-changing amplifier (gain +1 or -1 under control of a 1 kHz reference square wave) multiplies the input by ±1 in step with the signal and an RC filter keeps the mean: with the reference in phase the mean of |signal| is 2/π = 0.637 V, while the interferer averages to zero.',
    0, 'In phase: V avg = 0.637 V (2 / pi x 1 V).');
  lockin('synchronous-detector-quadrature', 'Synchronous detector with the reference 90 degrees out of phase: the output vanishes',
    'The same lock-in as the in-phase circuit but the signal is shifted by a quarter period relative to the reference. The signal is now as often multiplied by +1 as by -1 while it has one sign, so its mean over a period is zero: a phase-sensitive detector only reports the component of the signal in phase with the reference, which is how lock-in amplifiers pull signals out of noise and measure phase.',
    90, 'Quadrature: V avg = 0 V.');
}

const xfer = (f, parts) => parts(2 * Math.PI * f);
export const checks = {
  'ac-voltmeter-average-responding-rectifier': R => { const w = R.win('DC', 0.2, 0.25); return Math.abs(w.mean - 1.4142) < 0.025 ? [] : [`DC output ${w.mean.toFixed(4)}, expected 1.414`]; },
  'peak-to-peak-detector-two-opamp-peaks': R => { const p = R.win('PKB', 6e-3, 8e-3), n = R.win('NKB', 6e-3, 8e-3), o = R.win('PP', 6e-3, 8e-3); return [...(Math.abs(p.mean - 1.3) < 0.04 ? [] : [`positive peak ${p.mean}`]), ...(Math.abs(n.mean + 0.7) < 0.06 ? [] : [`negative peak ${n.mean}`]), ...(Math.abs(o.mean - 2) < 0.06 ? [] : [`Vpp ${o.mean}`])]; },
  'dc-servo-amplifier-offset-removal': R => { const w = R.win('OUT', 0.5, 0.6), a = R.amp('OUT', 1000, 0.5, 0.6); R.logs.push(`DC ${(w.mean * 1e3).toFixed(2)} mV, 1 kHz amplitude ${a.toFixed(4)} V`); return [...(Math.abs(w.mean) < 0.01 ? [] : [`DC output ${w.mean}`]), ...(Math.abs(a / 0.0999 - 1) < 0.03 ? [] : [`signal amplitude ${a}`])]; },
  'capacitance-multiplier-miller-opamp': R => {
    const t0 = 1e-4, fin = R.v('IN', 2.9e-3), v63 = fin * 0.632, ed = (net, v) => { const x = R.get(net), T = R.time; for (let i = 1; i < T.length; i++) if (T[i] > t0 && x[i - 1] < v && x[i] >= v) return T[i - 1] + (v - x[i - 1]) / (x[i] - x[i - 1]) * (T[i] - T[i - 1]) - t0; return NaN; };
    const tau = ed('IN', v63), tp = ed('PLAIN', R.v('PLAIN', 2.9e-3) * 0.632); R.logs.push(`final V in ${fin.toFixed(4)} V, tau ${(tau * 1e6).toFixed(1)} us (expected 505), plain RC tau ${(tp * 1e6).toFixed(2)} us`);
    return [...(Math.abs(fin - 0.05) < 0.002 ? [] : [`final ${fin}`]), ...(Math.abs(tau / 505e-6 - 1) < 0.05 ? [] : [`tau ${tau}`]), ...(Math.abs(tp / 5e-6 - 1) < 0.1 ? [] : [`plain tau ${tp}`])];
  },
  'schmitt-trigger-noninverting-comparator-thresholds': R => {
    const bad = [], up = R.edges('OUT', 'rise', 2.5), dn = R.edges('OUT', 'fall', 2.5), ups = [], dns = [];
    for (const t of up) if (t > 2e-3) ups.push(R.v('IN', t)); for (const t of dn) if (t > 2e-3) dns.push(R.v('IN', t));
    R.logs.push(`rising switching points ${ups.map(x => x.toFixed(3)).join(', ')} V; falling ${dns.map(x => x.toFixed(3)).join(', ')} V`);
    for (const v of ups) if (Math.abs(v - 2.75) > 0.03) bad.push(`up threshold ${v}`); for (const v of dns) if (Math.abs(v - 2.25) > 0.03) bad.push(`down threshold ${v}`);
    if (ups.length < 1 || dns.length < 1) bad.push('no switching'); return bad.slice(0, 4);
  },
  't-network-inverting-amplifier-gain-1000': R => { const a = R.amp('OUT', 100, 0.01, 0.03); R.logs.push(`gain ${(a / 1e-3).toFixed(1)} (expected 1020)`); return Math.abs(a / 1.02 - 1) < 0.02 ? [] : [`amplitude ${a}`]; },
  'programmable-gain-instrumentation-amplifier': R => [11, 21, 51, 101].flatMap((g, k) => { const a = R.amp('OUT', 1000, k * 3e-3 + 1e-3, k * 3e-3 + 3e-3); return Math.abs(a / (0.01 * g) - 1) < 0.02 ? [] : [`gain ${g}: amplitude ${a.toFixed(4)}, expected ${(0.01 * g).toFixed(3)}`]; }),
  'thermocouple-amplifier-type-k-with-cold-junction': R => [25, 50, 100, 150, 200, 300].flatMap((t, k) => { const v = R.v('OUT', k * 2e-3 + 1.9e-3); R.logs.push(`${t} C: ${v.toFixed(4)} V`); return Math.abs(v - 0.01 * t) < 0.01 * t * 0.01 + 0.003 ? [] : [`${t} C: ${v.toFixed(4)} V, expected ${(0.01 * t).toFixed(3)}`]; }),
  'bidirectional-current-sense-amplifier-with-reference': R => [-10, -5, 0, 5, 10].flatMap((v, k) => { const i = v / 10.1, want = 2.5 + 2 * i, got = R.v('OUT', k * 2e-3 + 1.9e-3); R.logs.push(`${i.toFixed(3)} A: ${got.toFixed(4)} V`); return Math.abs(got - want) < 0.02 ? [] : [`I ${i.toFixed(3)}: ${got.toFixed(4)} V, expected ${want.toFixed(4)}`]; }),
  'synchronous-detector-in-phase': R => { const w = R.win('AVG', 0.4, 0.5); R.logs.push(`mean ${w.mean.toFixed(4)} V (2/pi = 0.6366)`); return Math.abs(w.mean - 0.6366) < 0.015 ? [] : [`in-phase mean ${w.mean}`]; },
  'synchronous-detector-quadrature': R => { const w = R.win('AVG', 0.4, 0.5); R.logs.push(`mean ${w.mean.toFixed(4)} V`); return Math.abs(w.mean) < 0.03 ? [] : [`quadrature mean ${w.mean}`]; },
};
const resp = (net) => net;
export const acChecks = {
  'gyrator-lc-band-pass-filter': A => {
    const H = (f) => { const w = 2 * Math.PI * f, R1 = 100, R2 = 1e6, C1 = 10e-9, CT = 1e-6, Rs = 1e4;
      // Z = R1 (1 + jw R2 C1) / (1 + jw R1 C1); Y = jw CT + 1/Z; H = Zp / (Rs + Zp)
      const zn = [R1, R1 * w * R2 * C1], zd = [1, w * R1 * C1]; const dd = zd[0] ** 2 + zd[1] ** 2; const Z = [(zn[0] * zd[0] + zn[1] * zd[1]) / dd, (zn[1] * zd[0] - zn[0] * zd[1]) / dd];
      const zz = Z[0] ** 2 + Z[1] ** 2, Y = [Z[0] / zz, w * CT - Z[1] / zz], yy = Y[0] ** 2 + Y[1] ** 2, Zp = [Y[0] / yy, -Y[1] / yy];
      const nr = [Zp[0], Zp[1]], dn = [Rs + Zp[0], Zp[1]], q = dn[0] ** 2 + dn[1] ** 2; return 20 * Math.log10(Math.hypot(nr[0] * dn[0] + nr[1] * dn[1], nr[1] * dn[0] - nr[0] * dn[1]) / q); };
    let fp = 0, hp = -1e9; for (let f = 20; f < 2000; f *= 1.01) { const h = H(f); if (h > hp) { hp = h; fp = f; } }
    const pk = A.peak('A'); A.logs.push(`peak ${pk.f.toFixed(1)} Hz ${pk.db.toFixed(2)} dB (formula ${fp.toFixed(1)} Hz ${hp.toFixed(2)} dB)`);
    return [...[30, 80, 159, 300, 800].flatMap(f => { const d = A.db('A', f) - H(f); return Math.abs(d) < 0.35 ? [] : [`${f} Hz: ${A.db('A', f).toFixed(2)} dB, formula ${H(f).toFixed(2)}`]; }), ...(Math.abs(pk.f / fp - 1) < 0.04 ? [] : [`peak ${pk.f} Hz, formula ${fp}`])];
  },
  'lossy-integrator-bounded-dc-gain': A => [...A.near('OUT', 10, 20 - 10 * Math.log10(1 + (10 / 1000) ** 2), 0.15), ...A.near('OUT', 1000, 20 - 10 * Math.log10(2), 0.15), ...A.near('OUT', 10000, 20 - 10 * Math.log10(101), 0.2), ...A.nearF('corner', A.cross('OUT', 20 - 3.0103), 1000, 0.03)],
  'wide-band-pass-filter-two-first-order-stages': A => {
    const H = (f) => { const x = f / 100, y = f / 10000; return 20 * Math.log10((x / Math.hypot(1, x)) / Math.hypot(1, y)); };
    const bad = [10, 100, 1000, 10000, 100000].flatMap(f => { const d = A.db('OUT', f) - H(f); return Math.abs(d) < 0.2 ? [] : [`${f} Hz: ${A.db('OUT', f).toFixed(2)} dB, formula ${H(f).toFixed(2)}`]; });
    A.logs.push(`-3 dB points ${A.cross('OUT', -3.0 + A.db('OUT', 1000)).toFixed(0)} Hz and ${A.cross('OUT', -3.0 + A.db('OUT', 1000), 3000).toFixed(0)} Hz; mid-band ${A.db('OUT', 1000).toFixed(2)} dB`); return bad;
  },
};
