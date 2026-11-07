// Switching supplies built around the transformer with windings and taps (xfmr_wdg, docs/TRANSFORMER.md): a flyback, a forward
// converter with a reset winding, a push-pull converter with centre-tapped primary and secondary, and a half bridge. Every value
// is worked out in the description of its example; project notes has the measured numbers.
import { sch, NM, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Transformers';
  const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 100, cj0: 1e-10 };
  const SK60 = { is: 3e-5, n: 1.1, rs: 0.03, bv: 150, cj0: 1e-10 };
  const FST = { is: 1e-9, n: 1.1, rs: 0.1, bv: 200, cj0: 2e-11, tt: 5e-9 };
  const M = (S, id, col, row, d, g, s, p = NM) => S.p(id, 'nmos', col, row, 'r', [d, g, s], p, 'power');
  /** Gate pulse source from net g (+) to net ref (-): duty of period T, delay in seconds. */
  const G = (S, id, g, ref, col, row, duty, delay, T, vhi = 10) =>
    S.V(id, 'vpulse', g, ref, { v1: 0, v2: vhi, delay, width: duty * T, period: T, rise: 2e-8, fall: 2e-8 }, col, row);
  const CONV = (vr, stop, speed) => ({ dt: 5e-8, speed, vRange: vr, simulate: { stop, maxStep: 1e-7 } });
  const note = (c, at, ...lines) => { (c.graphics ||= []).push({ kind: 'text', at, text: lines.join('\n'), size: 0.5 }); };
  const wd = (name, pins, turns, o = {}) => ({ name, pins, turns, ...o });

  // ------------------------------------------------------------------------------------------------ multi-tap and multi-winding converters
  // Three-output flyback, 24 V in, 100 kHz, D = 0.4, DCM, open loop. Turns 24 : 12 : 12 : 5 (primary : +12 V : -12 V : +5 V). Every
  // winding sees the same volts per turn, so after the diode drop each output is 0.5 V * its turns: 12.5 V, 12.5 V, 5.2 V before the
  // drops and the winding resistance. Loads: +12 V 0.5 A (24 ohm), -12 V 0.3 A (40 ohm), +5 V 1 A (5 ohm): 6 + 3.6 + 5 = 14.6 W, 16.2 W in at
  // 90 %; Ipk = 2 * 16.2 W / (Lp * 100 kHz) with Lp 28 uH -> 3.4 A. Core: 24 turns, 40 mm2, Bsat 0.32 T: lam_c = 307 uVs against
  // Vin D T = 96 uVs.
  def({ slug: 'flyback-three-outputs-multi-winding', category: cat, name: 'Flyback with three secondaries: +12 V, -12 V and +5 V from one core',
    description: 'One 24-turn primary and three secondary windings of 12, 12 and 5 turns on one gapped core. Every winding sees the same volts per turn, so each output follows its own turns: 12.5 V and 5.2 V before the diode and winding drops (the -12 V winding has its dot on the diode and its other end on ground, giving a negative rail). Open loop, so the outputs move together with the load and against each other with the unequal loads (cross-regulation): the report lists the figures. Design: DCM, 100 kHz, D = 0.4, 14.6 W out, Ipk about 3.4 A.',
    sim: CONV(30, 2e-3, 2e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.DC('V1', 'VIN', 24, 6, 20);
    S.p('T1', 'xfmr_wdg', 24, 18, 'r', ['VIN', 'DR', 0, 'P12', 'M12', 0, 0, 'P5'], {
      windings: [wd('Pri', ['P1', 'P2'], [24], { side: 'l', r: 0.04, llk: 0.5e-6 }), wd('S+12', ['A1', 'A2'], [12], { side: 'r', r: 0.03, llk: 0.12e-6 }), wd('S-12', ['B1', 'B2'], [12], { side: 'r', r: 0.03, llk: 0.12e-6 }), wd('S+5', ['C1', 'C2'], [5], { side: 'r', r: 0.01, llk: 0.03e-6 })],
      lp: 28e-6, ae: 40e-6, bsat: 0.32, lsat: 0.03, rc: 20e3, calc_mode: 'unipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.4, calc_i: 3.4,
    });
    M(S, 'M1', 17, 26, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 11, 28, 0.4, 0, 1e-5);
    S.D('D4', 'DR', 'CL', FST, 15, 22, 'H');
    S.R('R9', 'CL', 'VIN', 3.3e3, 10, 20, 'V'); S.C('C9', 'CL', 'VIN', 10e-9, 13, 20, 'V');
    S.D('D1', 'P12', 'O12', SK, 34, 14, 'h'); S.C('C1', 'O12', 0, 47e-6, 40, 18, 'v', { esr: 0.03 }); S.R('R1', 'O12', 0, 24, 44, 18, 'v');
    S.D('D2', 'OM', 'M12', SK, 34, 24, 'H'); S.C('C2', 'OM', 0, 47e-6, 40, 28, 'v', { esr: 0.03 }); S.R('R2', 'OM', 0, 40, 44, 28, 'v');
    S.D('D3', 'P5', 'O5', SK, 34, 36, 'h'); S.C('C3', 'O5', 0, 100e-6, 40, 40, 'v', { esr: 0.03 }); S.R('R3', 'O5', 0, 5, 44, 40, 'v');
    S.v('V drain', 'DR').v('V +12', 'O12').v('V -12', 'OM').v('V +5', 'O5').i('I primary', 'T1', 'p1');
    note(c, [6, 48], 'Four windings on one core: 24 turns primary, 12 + 12 + 5 turns secondaries. The dots of the two positive outputs are on ground,', 'the dot of the -12 V winding is on its diode (cathode on the dot): the winding gives a negative rail.');
  });

  // Flyback with a bias winding. 24 V in, 12 V / 0.5 A out, 100 kHz, DCM: primary 24 turns, secondary 12, bias 20 turns. The bias winding
  // is rectified to the controller rail: the output of 12 V on 12 turns plus drops is about 1.02 V per turn, so 20 turns give about 20 V; the leakage
  // spike charges the peak-detecting bias capacitor a little higher (measured 22 V).
  def({ slug: 'flyback-bias-winding-controller-supply', category: cat, name: 'Flyback with a bias winding that powers the controller (start-up resistor, 24 V to 12 V)',
    description: 'A 24-turn primary, a 12-turn secondary for the 12 V output and a 20-turn bias winding: one turn carries about 1 V (12 V out on 12 turns), so the bias winding gives about 20 V, and the peak charging of the leakage spike lifts the rail to about 22 V once the converter runs. Until then a 22 kΩ start-up resistor from the 24 V input charges the 10 µF bias capacitor; the controller is a 1 kΩ load (about 22 mA at the 22 V rail). At t = 0 the resistor and the load hold the rail at 1 V (24 V × 1 kΩ / 23 kΩ); the gate source runs from t = 0 here, so the bias winding lifts the rail to 19 V in 0.15 ms and to about 22 V by 2 ms, and R5 then carries only 0.1 mA. Charging 10 µF through 22 kΩ alone would take about 0.15 s, so a real start-up is not shown. Design: DCM, 100 kHz, D = 0.4, 6 W out.',
    sim: CONV(30, 2e-3, 2e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    S.DC('V1', 'VIN', 24, 6, 20);
    S.p('T1', 'xfmr_wdg', 24, 18, 'r', ['VIN', 'DR', 0, 'SA', 0, 'BA'], {
      windings: [wd('Pri', ['P1', 'P2'], [24], { side: 'l', r: 0.05, llk: 0.6e-6 }), wd('Sec', ['S1', 'S2'], [12], { side: 'r', r: 0.02, llk: 0.15e-6 }), wd('Bias', ['B1', 'B2'], [20], { side: 'r', r: 0.15, llk: 0.4e-6 })],
      lp: 60e-6, ae: 40e-6, bsat: 0.32, lsat: 0.03, rc: 20e3, calc_mode: 'unipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.4, calc_i: 1.6,
    });
    M(S, 'M1', 17, 26, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 11, 28, 0.4, 0, 1e-5);
    S.D('D4', 'DR', 'CL', FST, 15, 22, 'H');
    S.R('R9', 'CL', 'VIN', 4.7e3, 10, 20, 'V'); S.C('C9', 'CL', 'VIN', 10e-9, 13, 20, 'V');
    S.D('D1', 'SA', 'OUT', SK, 32, 20, 'h'); S.C('C1', 'OUT', 0, 47e-6, 38, 24, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 24, 42, 24, 'v');
    S.D('D2', 'BA', 'VB', SK, 32, 28, 'h'); S.C('C2', 'VB', 0, 10e-6, 38, 32, 'v', { esr: 0.1 });
    S.R('R5', 'VIN', 'VB', 22e3, 46, 26, 'v');
    S.R('RC', 'VB', 0, 1e3, 42, 32, 'v');
    S.v('V drain', 'DR').v('V out', 'OUT').v('V bias', 'VB').i('I primary', 'T1', 'p1').i('I bias', 'D2');
    note(c, [6, 40], 'The bias winding (20 turns, dot on ground) is rectified by D2 to the controller rail VB. R5 starts the rail from the input;', 'once the converter runs the winding takes over, and VB follows the output: 20 turns x about 1 V, plus the leakage-spike charge.');
  });

  // ------------------------------------------------------------------------------------------------ common-mode choke from its curve
  // Bourns SRF4530A-220Y (22 uH, CANbus common-mode chip choke): the two curves of its typical-impedance graph (datasheet 2024 edition) read
  // by measuring them against the axis frame (crates/bs-engine/tests/data/cmc_real_parts.json has the same numbers and the reading
  // accuracy: a few percent in frequency, 5 to 10 % in impedance, APPROXIMATE). zcm as read, zdm as twice the reading (the part's zdm is the
  // pair in series); the first two rows of zcm (10 kHz, 100 kHz) are NOT from the graph: 2 w L with the rated 22 uH, so that the low end is
  // the rated inductance (the graph starts at 1 MHz). dcr = 0.6 x the rated maximum 0.6 ohm. The branch with the choke and the branch
  // without it share the noise source, a 4.7 nF common-mode capacitor and the two 50 ohm LISN inputs in parallel (25 ohm).
  const ZCM = [[10000, 2.7646], [100000, 27.646], [1e+06, 148], [1.47e+06, 211], [2.16e+06, 303], [3.17e+06, 428], [4.67e+06, 620], [6.86e+06, 875], [1.01e+07, 1250], [1.48e+07, 1770], [2.18e+07, 2470], [3.2e+07, 3360], [4.7e+07, 4180], [5.65e+07, 4340], [6.91e+07, 4030], [1.02e+08, 3000], [1.49e+08, 1990], [2.19e+08, 1250], [3.23e+08, 840], [4.74e+08, 627], [6.97e+08, 402], [1.02e+09, 254]];
  const ZDM = [[1e+06, 0.79], [1.47e+06, 1.11], [2.16e+06, 1.554], [3.17e+06, 2.2], [4.67e+06, 3.2], [6.86e+06, 4.66], [1.01e+07, 6.68], [1.48e+07, 9.48], [2.18e+07, 13.66], [3.2e+07, 19.8], [4.7e+07, 28], [6.91e+07, 40.2], [1.02e+08, 59.6], [1.49e+08, 133], [2.19e+08, 286], [2.83e+08, 468], [3.23e+08, 142], [4.15e+08, 22.2], [4.74e+08, 45.4], [6.97e+08, 153.2], [1.02e+09, 322]];
  // Push-pull with two outputs from the taps of one secondary. 24 V in, 100 kHz, each MOSFET on 4 us of 10 us, primary 10 + 10 turns. The
  // secondary is four sections of 5 turns (pins SA, TA, SC, TB, SB): the centre tap SC is ground, SA / SB (10 turns from the centre) feed
  // the high output, the taps TA / TB (5 turns from the centre) the low one. Volts per turn while a MOSFET is on: 24 V / 10 = 2.4 V, so
  // 24 V on 10 turns and 12 V on 5 turns; the filters average over 0.8 of the half period: 19.2 V and 9.6 V before the drops.
  def({ slug: 'push-pull-tapped-secondary-two-outputs', category: cat, name: 'Push-pull converter with a tapped secondary: 18 V and 9 V from one winding',
    description: 'The secondary is four sections of 5 turns with the centre on ground: its ends (10 turns from the centre) give ±24 V and its taps (5 turns) ±12 V while a MOSFET conducts. D1 / D2 rectify the ends into a 100 µH / 22 µF filter, D3 / D4 the taps into 47 µH / 47 µF. The filters average over 0.8 of the half period: 24 × 0.8 = 19.2 V and 12 × 0.8 = 9.6 V before the diode and winding drops, about 18.8 V into 15 Ω and 9.2 V into 9 Ω. Core swing ±0.16 T from 24 V × 4 µs on 10 turns and 60 mm².',
    sim: CONV(100, 2e-3, 2e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    const T = 1e-5;
    S.DC('V1', 'VCT', 24, 6, 20);
    S.p('T1', 'xfmr_wdg', 24, 16, 'r', ['DA', 'VCT', 'DB', 'SA', 'TA', 0, 'TB', 'SB'], {
      windings: [wd('Pri', ['PA', 'PC', 'PB'], [10, 10], { side: 'l', r: 0.02, llk: 0.4e-6 }), wd('Sec', ['SA', 'TA', 'SC', 'TB', 'SB'], [5, 5, 5, 5], { side: 'r', r: 0.02, llk: 0.4e-6 })],
      lp: 600e-6, k: 0.995, ae: 60e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'bipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.8, calc_i: 2.2,
    });
    M(S, 'M1', 14, 11, 'DA', 'GA', 0); M(S, 'M2', 14, 25, 'DB', 'GB', 0);
    G(S, 'VGA', 'GA', 0, 7, 13, 0.4, 0, T, 12); G(S, 'VGB', 'GB', 0, 7, 27, 0.4, T / 2, T, 12);
    S.R('R1', 'DA', 'NA1', 33, 21, 5, 'h'); S.C('C2', 'NA1', 0, 2.2e-9, 25, 7, 'v');
    S.R('R2', 'DB', 'NB1', 33, 21, 31, 'h'); S.C('C5', 'NB1', 0, 2.2e-9, 25, 33, 'v');
    S.D('D1', 'SA', 'P', SK60, 34, 12, 'h'); S.D('D2', 'SB', 'P', SK60, 34, 28, 'h');
    S.D('D3', 'TA', 'Q', SK60, 34, 18, 'h'); S.D('D4', 'TB', 'Q', SK60, 34, 22, 'h');
    S.L('L1', 'P', 'OUT', 100e-6, 44, 12, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 22e-6, 50, 16, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 15, 54, 16, 'v');
    S.L('L2', 'Q', 'OUT2', 47e-6, 44, 26, 'h', { dcr: 0.03 });
    S.C('C4', 'OUT2', 0, 47e-6, 50, 30, 'v', { esr: 0.03 }); S.R('RL2', 'OUT2', 0, 9, 54, 30, 'v');
    S.v('V drain A', 'DA').v('V drain B', 'DB').v('V out 18 V', 'OUT').v('V out 9 V', 'OUT2').i('I L1', 'L1').i('I L2', 'L2');
    note(c, [6, 38], 'One secondary, four 5-turn sections, centre tap on ground: the ends (10 turns) feed the high output through D1 / D2,', 'the taps (5 turns) feed the low output through D3 / D4. Both outputs are open loop: they share the same volts per turn.');
  });

  // Forward converter whose output is chosen by the tap the rectifier is wired to. 48 V in, 100 kHz, D = 0.4, N = 20 : 20 : 13 (primary : reset :
  // secondary, secondary tapped at 6 and 10 turns from the ground end). Volts per turn while M1 is on: 48 / 20 = 2.4 V, the filter averages
  // over D = 0.4: 0.96 V per turn of the selected section, less about 0.6 V of diode and winding drop: 6 turns 5.4 V, 10 turns 9.2 V,
  // 13 turns 12.0 V (measured). In a forward converter the output does not depend on the load (continuous current in L1), so each tap is a real
  // fixed output; the sections above the chosen tap carry no current (they only float with the induced voltage).
  def({ slug: 'forward-tapped-secondary-output-select', category: cat, name: 'Forward converter with a tapped secondary: jumpers pick 5 V, 9 V or 12 V',
    description: 'Primary and reset winding of 20 turns, secondary of 3 + 4 + 6 turns with taps at 13, 10 and 6 turns from the ground end. Three jumpers (J12, J9, J5: 1 mΩ closed, 1 GΩ open) connect one tap to the rectifier D1; the file has J12 closed. While M1 is on a turn carries 48 V / 20 = 2.4 V and the filter averages that over D = 0.4, so each turn of the chosen section gives 0.96 V: 13 turns 12.5 V, 10 turns 9.6 V, 6 turns 5.8 V before the drops; the simulation gives 12.0 V, 9.2 V and 5.4 V. Edit the jumper values to move to another tap; the output follows within the diode drop (the report lists the three results, live and Simulate).',
    sim: CONV(110, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 48, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.4, 0.5, 'r', ['VIN', 'DR', 0, 'RS', 'TOP', 'T10', 'T6', 0], {
      windings: [wd('Pri', ['P1', 'P2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Reset', ['R1', 'R2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Sec', ['S1', 'S2', 'S3', 'S4'], [3, 4, 6], { side: 'r', r: 0.02, llk: 0.15e-6 })],
      lp: 2e-3, k: 0.995, ae: 40e-6, bsat: 0.3, lsat: 0.03, rc: 30e3,
      calc_mode: 'unipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.4, calc_i: 0.1,
    });
    S.D('D3', 'RS', 'VIN', FST, 2.2, -1.8, 'h');
    M(S, 'M1', 1.0, 2.4, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 0.2, 2.4, 0.4, 0, 1e-5);
    S.D('D4', 'DR', 'CL', FST, 1.5, -2.6, 'h');
    S.R('R2', 'CL', 'VIN', 47e3, 2.3, -2.6, 'h'); S.C('C2', 'CL', 'VIN', 4.7e-9, 2.9, -2.6, 'h');
    S.R('J12', 'TOP', 'SA', 1e-3, 3.2, -0.9, 'h'); S.R('J9', 'T10', 'SA', 1e9, 3.2, 0.5, 'h'); S.R('J5', 'T6', 'SA', 1e9, 3.2, 1.9, 'h');
    S.D('D1', 'SA', 'X', SK, 4.2, -0.4, 'h');
    S.D('D2', 0, 'X', SK, 4.6, 1.5, 'v');
    S.R('R3', 'SA', 'SN', 22, 3.8, 0.9, 'h'); S.C('C3', 'SN', 'X', 1e-9, 4.3, 0.9, 'h');
    S.L('L1', 'X', 'OUT', 47e-6, 5.2, -0.4, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 47e-6, 6.0, 1.5, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 5.5, 6.7, 1.5, 'v');
    S.v('V drain', 'DR').v('V x', 'X').v('V out', 'OUT').i('I L1', 'L1').i('I primary', 'T1', 'p1');
    note(c, [2, -4], 'The secondary is one winding with taps (3 + 4 + 6 turns, ground at the bottom). J12 / J9 / J5 choose the tap that feeds D1:', 'each turn above ground gives about 0.96 V at the output, so the jumper sets 12 V, 9 V or 5 V. Close one jumper (1 mΩ), open the others (1 GΩ).');
  });

  // Full bridge. 48 V in, 100 kHz, M1 + M4 on 4 us, then M2 + M3 4 us (dead time 1 us), primary 24 turns (+-48 V), secondary 10 + 10 turns with the
  // centre on ground: 20 V per half, the filter averages over 0.8: 16 V before the drops. B = 48 V * 4 us / (24 * 50 mm2) = 0.16 T.
  def({ slug: 'full-bridge-center-tapped-secondary', category: cat, name: 'Full-bridge converter with a centre-tapped secondary (48 V to 16 V)',
    description: 'Four MOSFETs drive the 24-turn primary with +48 V (M1 and M4 on) and -48 V (M2 and M3 on), 4 µs each of every 5 µs half period, so the core swings ±0.16 T (48 V × 4 µs on 24 turns and 50 mm²). The 10 + 10 turn secondary has its centre tap on ground: 20 V per half, rectified by D1 / D2 and averaged by the 47 µH / 100 µF filter to 20 × 0.8 = 16 V before the drops (15.6 V in the simulation), 2 A into 8 Ω. A 2.2 µF capacitor in series with the primary blocks any DC. Each switch sees only the 48 V input (a push-pull switch sees 2 ×).',
    sim: CONV(70, 1.5e-3, 1.5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const T = 1e-5;
    S.DC('V1', 'VIN', 48, 0, 0.5);
    M(S, 'M1', 1.6, -0.5, 'VIN', 'GA', 'SWA'); G(S, 'VG1', 'GA', 'SWA', 0.5, -0.5, 0.4, 0, T, 12);
    M(S, 'M2', 1.6, 1.4, 'SWA', 'GB', 0); G(S, 'VG2', 'GB', 0, 0.5, 1.4, 0.4, T / 2, T, 12);
    M(S, 'M3', 3.8, -0.5, 'VIN', 'GC', 'SWB'); G(S, 'VG3', 'GC', 'SWB', 2.8, -0.5, 0.4, T / 2, T, 12);
    M(S, 'M4', 3.8, 1.4, 'SWB', 'GD', 0); G(S, 'VG4', 'GD', 0, 2.8, 1.4, 0.4, 0, T, 12);
    S.p('T1', 'xfmr_wdg', 5.2, 0.5, 'r', ['PA', 'SWB', 'XA', 0, 'XB'], {
      windings: [wd('Pri', ['P1', 'P2'], [24], { side: 'l', r: 0.05, llk: 0.8e-6 }), wd('Sec', ['SA', 'SC', 'SB'], [10, 10], { side: 'r', r: 0.02, llk: 0.3e-6 })],
      lp: 1e-3, k: 0.995, ae: 50e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'bipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.8, calc_i: 0.1,
    });
    S.C('C2', 'SWA', 'PA', 2.2e-6, 4.4, -0.2, 'h');
    S.D('D1', 'XA', 'P', SK60, 6.3, -0.9, 'h'); S.D('D2', 'XB', 'P', SK60, 6.3, 1.9, 'h');
    S.R('R3', 'XA', 'NA', 22, 5.7, -0.2, 'h'); S.C('C5', 'NA', 'P', 1e-9, 6.7, -0.2, 'h');
    S.R('R4', 'XB', 'NB', 22, 5.7, 2.6, 'h'); S.C('C6', 'NB', 'P', 1e-9, 6.7, 2.6, 'h');
    S.L('L1', 'P', 'OUT', 47e-6, 7.0, -0.9, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 7.6, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 8, 8.3, 1.0, 'v');
    S.v('V bridge A', 'SWA').v('V bridge B', 'SWB').v('V out', 'OUT').i('I L1', 'L1').i('I primary', 'T1', 'p1');
    note(c, [2, -4], 'The primary is one winding (24 turns) between the two bridge legs, in series with a 2.2 µF blocking capacitor; the centre tap of the 10 + 10 turn secondary is on ground.', 'M1 + M4 give +48 V, M2 + M3 give -48 V across it; the dot is at the SWA end of the primary and at XA on the secondary.');
  });

  // Tapped-inductor boost. 12 V in, 100 kHz, D = 0.4. One winding of 10 + 10 turns: Vin on the bottom end, the MOSFET on the tap, the diode on the
  // top end. M1 on: the lower 10 turns carry Vin (1.2 V per turn), the top end is at -12 V and the diode blocks (12 + 28 V). M1 off: the whole 20 turns
  // carry Vout - Vin, 0.8 V per turn: volt-seconds Vin D T / 10 = (Vout - Vin)(1 - D) T / 20 -> Vout = Vin (1 + D n / (1 - D)) with n = 20 / 10 = 2:
  // 12 * (1 + 0.8 / 0.6) = 28 V; a plain boost would need D = 0.57 for 28 V, and its switch would see 28 V where this one sees
  // Vin + (Vout - Vin) / n = 20 V.
  def({ slug: 'tapped-inductor-boost', category: cat, name: 'Tapped-inductor boost converter (12 V to 28 V at D = 0.4)',
    description: 'One 20-turn winding with a tap at 10 turns: the 12 V input is on the bottom end, M1 pulls the tap to ground and D1 takes the top end to the output. While M1 is on, the lower half carries the 12 V; when it opens, all 20 turns carry Vout − Vin, so the volt-seconds balance gives Vout = Vin (1 + D n / (1 − D)) with n = 20/10 = 2: 12 × (1 + 0.8 / 0.6) = 28 V at D = 0.4 (27.6 V in the simulation), where a plain boost makes 20 V and would need D = 0.57 for 28 V. The tap sees Vin + (Vout − Vin) / n = 20 V instead of 28 V (22.7 V with the leakage spike). 1 A into 28 Ω.',
    sim: CONV(35, 3e-3, 3e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 12, 0, 0.5);
    S.C('CI', 'VIN', 0, 100e-6, 0.9, 0.5, 'v', { esr: 0.02 });
    S.p('T1', 'xfmr_wdg', 2.4, 0.5, 'r', ['AN', 'DR', 'VIN'], {
      windings: [wd('L', ['A', 'T', 'B'], [10, 10], { side: 'r', r: 0.02, llk: 0.05e-6 })],
      lp: 100e-6, k: 0.995, ae: 60e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'unipolar', calc_v: 12, calc_f: 1e5, calc_d: 0.4, calc_i: 3,
    });
    M(S, 'M1', 1.4, 2.4, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 0.5, 2.4, 0.4, 0, 1e-5, 12);
    S.R('R1', 'DR', 'NS', 10, 2.2, 2.4, 'h'); S.C('C2', 'NS', 0, 2.2e-9, 2.9, 2.4, 'v');
    S.D('D1', 'AN', 'OUT', SK60, 3.6, -0.9, 'h');
    S.R('R3', 'AN', 'NB', 22, 3.0, -0.1, 'h'); S.C('C3', 'NB', 'OUT', 1e-9, 3.9, -0.1, 'h');
    S.C('C1', 'OUT', 0, 47e-6, 4.6, 0.5, 'v', { esr: 0.15 }); S.R('RL', 'OUT', 0, 28, 5.3, 0.5, 'v');
    S.v('V tap', 'DR').v('V anode', 'AN').v('V out', 'OUT').i('I input', 'V1').i('I winding bottom', 'T1', 'b').i('I diode', 'D1');
    note(c, [2, -4], 'One winding, two sections (10 + 10 turns): input on the bottom end, switch on the tap, diode on the top end.', 'On: only the lower half is driven. Off: the whole winding discharges into the output, so the gain is 1 + D n / (1 - D) with n = 2.');
  });

  def({ slug: 'emi-common-mode-choke-curve', category: 'Filters', name: 'Common-mode noise through a Bourns SRF4530A-220Y choke (curves read from its datasheet)',
    description: 'A 1 V common-mode noise source with 50 Ω source impedance drives two branches that share a 4.7 nF common-mode capacitor and a 25 Ω load (the two 50 Ω LISN inputs in parallel): one through L1, the other without a choke. L1 is a Bourns SRF4530A-220Y (22 µH, CANbus common-mode chip choke) characterised from the common-mode and differential-mode curves of its typical-impedance graph (datasheet, 2024 edition): 20 and 21 points, 1 MHz to 1 GHz, READ FROM THE GRAPH, so approximate (a few percent in frequency, 5 to 10 % in impedance, and the graph is itself a typical curve). The two lowest common-mode rows (10 kHz, 100 kHz) are not from the graph but the rated 22 µH (2 · 2π f · L), because the graph starts at 1 MHz. The datasheet does not say how its impedances are measured: zcm is entered as read (one winding, both driven alike) and zdm as twice the reading; the DCR 0.36 Ω is 0.6 of the rated maximum. L1 runs as a passive RLC network fitted to the tables (0.7 dB rms from the entered common-mode points), so the attenuation (AC analysis: V out filtered over V out unfiltered) follows the real curve with its resonance near 56 MHz, not an ideal inductor.',
    ac: ['V1', 1e4, 1e9],
    sim: { dt: 2e-9, speed: 2e-7, vRange: 2, simulate: { stop: 2e-6, maxStep: 2e-9 } } }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'N1', 0, { amp: 1, freq: 5e6 }, 0, 0.5);
    S.R('RN', 'N1', 'IN', 50, 1.2, -0.8);
    S.p('L1', 'cmc', 2.4, -0.3, 'r', ['IN', 'OUTA', 'IN', 'OUTA'], { dcr: 0.36, zcm: ZCM, zdm: ZDM });
    S.C('CA', 'OUTA', 0, 4.7e-9, 3.6, 0.6, 'v'); S.R('RA', 'OUTA', 0, 25, 4.2, 0.6, 'v');
    S.R('RW', 'IN', 'OUTB', 0.001, 2.4, 2.1);
    S.C('CB', 'OUTB', 0, 4.7e-9, 3.6, 3.0, 'v'); S.R('RB', 'OUTB', 0, 25, 4.2, 3.0, 'v');
    S.v('V in', 'IN').v('V out (choke)', 'OUTA').v('V out (no choke)', 'OUTB');
    note(c, [2, -3.4], 'Both windings of L1 carry the noise in the same direction (common mode): the impedance curve of the choke sets the attenuation.', 'Analysis, AC: V(OUTA) against V(OUTB). Live: a 5 MHz sine. Choke: Bourns SRF4530A-220Y, curves read from its datasheet graph (approximate).');
  });

  // ------------------------------------------------------------------------------------------------ flyback
  // 24 V in, 12 V / 1 A out, 100 kHz, D = 0.4: Ipk = Vin D T / Lp = 24 * 4 us / 35 uH = 2.74 A; Pout / eta = 12 / 0.9 = 13.3 W
  // = 1/2 Lp Ipk^2 f = 13.2 W. Reflected voltage 12.5 V * 20/10 = 25 V: demagnetising 96 uVs / 25 V = 3.8 us, so DCM (4 + 3.8 us < 10 us).
  // Core: lam_c = N Bsat Ae = 20 * 0.32 * 35 mm2 = 224 uVs against 96 uVs of the on-time (Isat = 6.4 A against Ipk 2.7 A).
  // Clamp: leakage energy 1/2 * 0.5 uH * 2.74^2 * 100 kHz = 0.19 W; R = Vc^2 / (P Vc/(Vc - Vr)).
  def({ slug: 'flyback-custom-transformer', category: cat, name: 'Flyback supply with a customised transformer (24 V to 12 V)',
    description: 'A 20-turn primary (35 µH, 0.5 µH leakage) and a 10-turn secondary on a 35 mm² core with Bsat 0.32 T: the inspector shows the flux swing, peak B and the margin to saturation for the design drive. M1 stores 96 µVs in the core for 4 µs of every 10 µs (peak primary current about 2.7 A), the secondary dumps it into 22 µF and 12 Ω through D1 once M1 opens, and D2 / R2 / C2 clamp the leakage spike. Design: DCM, reflected voltage 25 V, 13 W in for 12 W out, so Vout is about 12 V (a little below with the drops).',
    sim: CONV(80, 1.5e-3, 1.5e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 24, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.3, 0.5, 'r', ['VIN', 'DR', 0, 'SA'], {
      windings: [wd('Pri', ['P1', 'P2'], [20], { side: 'l', r: 0.04, llk: 0.5e-6 }), wd('Sec', ['S1', 'S2'], [10], { side: 'r', r: 0.02, llk: 0.125e-6 })],
      lp: 35e-6, ae: 35e-6, bsat: 0.32, lsat: 0.03, rc: 20e3,
      calc_mode: 'unipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.4, calc_i: 2.74,
    });
    M(S, 'M1', 1.0, 2.2, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 0.2, 2.2, 0.4, 0, 1e-5);
    S.D('D2', 'DR', 'CL', FST, 1.5, -1.8, 'h');
    S.R('R2', 'CL', 'VIN', 2.2e3, 2.3, -1.8, 'h'); S.C('C2', 'CL', 'VIN', 10e-9, 2.9, -1.8, 'h');
    S.D('D1', 'SA', 'OUT', SK, 3.7, -0.2, 'h');
    S.R('R3', 'SA', 'SN', 22, 3.3, 0.9, 'h'); S.C('C3', 'SN', 'OUT', 1e-9, 4.2, 0.9, 'h');
    S.C('C1', 'OUT', 0, 22e-6, 4.7, 1.4, 'v', { esr: 0.02 }); S.R('RL', 'OUT', 0, 12, 5.4, 1.4, 'v');
    S.v('V drain', 'DR').v('V out', 'OUT').i('I primary', 'T1', 'p1').i('I secondary', 'T1', 's2');
    note(c, [2, -4], 'Dots: the primary dot (P1) is on the supply, the secondary dot (S1) on ground and the diode on S2,', 'so D1 blocks while M1 is on and conducts after it opens (flyback).');
  });

  // ------------------------------------------------------------------------------------------------ forward with reset winding
  // 48 V in, N = 20 : 20 : 12 (primary : reset : secondary), 100 kHz, D = 0.4. Vout = D Vin Ns / Np = 0.4 * 48 * 0.6 = 11.5 V.
  // Reset: the reset winding returns the magnetising energy to the input while M1 is off; with Nr = Np the reset takes as long as the
  // on-time (4 us), so D has to stay below 0.5 and the drain sits at 2 Vin = 96 V. Magnetising peak: Vin D T / Lm = 48 * 4 us / 2 mH = 96 mA.
  // Output filter: L = 47 uH (ripple Vout (1 - D) T / L = 1.4 A pp), C = 47 uF, load 5.5 ohm (2 A).
  def({ slug: 'forward-reset-winding-transformer', category: cat, name: 'Forward converter with a reset winding on a customised transformer (48 V to 11.5 V)',
    description: 'Primary, reset winding and secondary of 20 : 20 : 12 turns, magnetising inductance 2 mH. While M1 is on, D1 passes the secondary (0.6 × 48 V = 28.8 V) to the LC filter; when M1 opens, the reset winding and D3 return the 96 mA of magnetising current to the 48 V input and the drain goes to 2 × Vin. Design: Vout = D · Vin · Ns/Np = 0.4 × 48 × 0.6 = 11.5 V before diode and winding drops, 2 A into 5.5 Ω.',
    sim: CONV(110, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 48, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.4, 0.5, 'r', ['VIN', 'DR', 0, 'RS', 'SA', 0], {
      windings: [wd('Pri', ['P1', 'P2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Reset', ['R1', 'R2'], [20], { side: 'l', r: 0.04, llk: 0.4e-6 }), wd('Sec', ['S1', 'S2'], [12], { side: 'r', r: 0.02, llk: 0.15e-6 })],
      lp: 2e-3, k: 0.995, ae: 40e-6, bsat: 0.3, lsat: 0.03, rc: 30e3,
      calc_mode: 'unipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.4, calc_i: 0.1,
    });
    S.D('D3', 'RS', 'VIN', FST, 2.2, -1.8, 'h');
    M(S, 'M1', 1.0, 2.4, 'DR', 'G', 0);
    G(S, 'VG', 'G', 0, 0.2, 2.4, 0.4, 0, 1e-5);
    S.D('D4', 'DR', 'CL', FST, 1.5, -2.6, 'h');
    S.R('R2', 'CL', 'VIN', 47e3, 2.3, -2.6, 'h'); S.C('C2', 'CL', 'VIN', 4.7e-9, 2.9, -2.6, 'h');
    S.D('D1', 'SA', 'X', SK, 3.5, -0.4, 'h');
    S.D('D2', 0, 'X', SK, 3.9, 1.5, 'v');
    S.R('R3', 'SA', 'SN', 22, 3.1, 0.9, 'h'); S.C('C3', 'SN', 'X', 1e-9, 3.6, 0.9, 'h');
    S.L('L1', 'X', 'OUT', 47e-6, 4.5, -0.4, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 47e-6, 5.3, 1.5, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 5.5, 6.0, 1.5, 'v');
    S.v('V drain', 'DR').v('V x', 'X').v('V out', 'OUT').i('I L1', 'L1').i('I primary', 'T1', 'p1').i('I reset', 'T1', 'r1');
    note(c, [2, -4], 'The reset winding (dot on ground, other end through D3 to the supply) conducts while M1 is off,', 'and takes as many volt-seconds back as the on-time put in: duty must stay below 0.5.');
  });

  // ------------------------------------------------------------------------------------------------ push-pull
  // 24 V on the primary centre tap, 10 + 10 turns, secondary 20 + 20 turns with centre tap to ground and a full-wave rectifier; each
  // MOSFET conducts 40 % of its own period (T = 10 us each, 5 us apart). The secondary half sees 24 V * 20/10 = 48 V for 4 us of
  // every 5 us half period, so Vout = 48 * 0.8 = 38.4 V (less the diode drop and the winding drops). Flux per half cycle:
  // 24 V * 4 us / 10 turns = 9.6 uWb, B = 9.6 uWb / 60 mm2 = 0.16 T on both sides of zero (Bsat 0.3 T).
  def({ slug: 'push-pull-center-tapped-transformer', category: cat, name: 'Push-pull converter with centre-tapped primary and secondary (24 V to 38 V)',
    description: 'M1 and M2 pull the two ends of a 10 + 10 turn primary to ground in turn (4 µs of every 10 µs each), so the core swings ±0.16 T from a single 24 V supply. The 20 + 20 turn secondary has its centre tap on ground and D1 / D2 rectify each half: 48 V for 4 µs of every 5 µs, which the 100 µH / 22 µF filter averages to 48 × 0.8 = 38.4 V before the drops, 1 A into 38 Ω. Each drain sees 2 × Vin = 48 V plus the leakage spike.',
    sim: CONV(100, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    const T = 1e-5;
    S.DC('V1', 'VCT', 24, 0, 0.5);
    S.p('T1', 'xfmr_wdg', 2.4, 0.5, 'r', ['DA', 'VCT', 'DB', 'SA', 0, 'SB'], {
      windings: [wd('Pri', ['PA', 'PC', 'PB'], [10, 10], { side: 'l', r: 0.02, llk: 0.4e-6 }), wd('Sec', ['SA', 'SC', 'SB'], [20, 20], { side: 'r', r: 0.08, llk: 1.6e-6 })],
      lp: 600e-6, k: 0.995, ae: 60e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'bipolar', calc_v: 48, calc_f: 1e5, calc_d: 0.8, calc_i: 1.6,
    });
    M(S, 'M1', 1.0, 2.4, 'DA', 'GA', 0); M(S, 'M2', 2.4, 2.4, 'DB', 'GB', 0);
    G(S, 'VGA', 'GA', 0, 0.2, 2.4, 0.4, 0, T, 12); G(S, 'VGB', 'GB', 0, 3.2, 2.4, 0.4, T / 2, T, 12);
    S.R('R1', 'DA', 'NA1', 33, 1.0, -1.2, 'h'); S.C('C2', 'NA1', 0, 2.2e-9, 0.3, -1.2, 'v');
    S.R('R2', 'DB', 'NB1', 33, 2.4, -1.2, 'h'); S.C('C5', 'NB1', 0, 2.2e-9, 3.0, -1.2, 'v');
    S.D('D1', 'SA', 'P', SK60, 3.6, -0.9, 'h'); S.D('D2', 'SB', 'P', SK60, 3.6, 1.9, 'h');
    S.R('R3', 'SA', 'NA', 22, 3.0, -0.2, 'h'); S.C('C3', 'NA', 'P', 1e-9, 4.0, -0.2, 'h');
    S.R('R4', 'SB', 'NB', 22, 3.0, 2.6, 'h'); S.C('C4', 'NB', 'P', 1e-9, 4.0, 2.6, 'h');
    S.L('L1', 'P', 'OUT', 100e-6, 4.6, -0.9, 'h', { dcr: 0.03 });
    S.C('C1', 'OUT', 0, 22e-6, 5.3, 1.0, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 38, 6.0, 1.0, 'v');
    S.v('V drain A', 'DA').v('V drain B', 'DB').v('V out', 'OUT').i('I L1', 'L1').i('I half A', 'T1', 'pa');
    note(c, [2, -4], 'Both windings are centre-tapped: the primary centre on the supply, the secondary centre on ground.', 'The dot is at pin A of each; the drains swing to 2 x Vin.');
  });

  // ------------------------------------------------------------------------------------------------ half bridge
  // 48 V in, two 100 uF capacitors make the 24 V midpoint, M1 / M2 drive one end of a 24-turn primary through a 1 uF DC-blocking capacitor
  // (the other end is on the midpoint): the primary sees +-24 V for 4 us of every 5 us half period. Secondary 12 + 12 turns, full-wave:
  // Vsec = 24 V * 12/24 = 12 V, Vout = 12 * 0.8 = 9.6 V. B = 24 V * 4 us / (24 turns * 50 mm2) = 0.08 T peak, either way.
  def({ slug: 'half-bridge-center-tapped-transformer', category: cat, name: 'Half-bridge converter with a centre-tapped secondary (48 V to 9.6 V)',
    description: 'Two 100 µF capacitors split the 48 V input; M1 and M2 take turns (4 µs each in 10 µs) connecting the 24-turn primary, through a 1 µF blocking capacitor, to the top or bottom rail, so the primary sees ±24 V. The 12 + 12 turn centre-tapped secondary gives ±12 V per half, rectified by D1 / D2 into the 47 µH / 100 µF filter: 12 × 0.8 = 9.6 V before the drops, 2 A into 4.7 Ω. The core swings ±0.08 T.',
    sim: CONV(70, 1.2e-3, 1.2e-4) }, c => {
    const S = sch(c, { abs: true, maxPins: 20, autoLabel: 99 });
    const T = 1e-5;
    S.DC('V1', 'VIN', 48, 6, 14);
    M(S, 'M1', 20, 10, 'VIN', 'GH', 'SW'); G(S, 'VGH', 'GH', 'SW', 13, 12, 0.4, 0, T, 12);
    M(S, 'M2', 20, 18, 'SW', 'GL', 0); G(S, 'VGL', 'GL', 0, 13, 20, 0.4, T / 2, T, 12);
    S.C('C3', 'SW', 'PA', 1e-6, 25, 14);
    S.C('CA', 'VIN', 'MID', 100e-6, 32, 10, 'v'); S.C('CB', 'MID', 0, 100e-6, 32, 14, 'v');
    S.R('RA', 'VIN', 'MID', 1e6, 36, 10, 'v'); S.R('RB', 'MID', 0, 1e6, 36, 14, 'v');
    S.p('T1', 'xfmr_wdg', 44, 20, 'r', ['PA', 'MID', 'SA', 0, 'SB'], {
      windings: [wd('Pri', ['P1', 'P2'], [24], { side: 'l', r: 0.05, llk: 0.8e-6 }), wd('Sec', ['SA', 'SC', 'SB'], [12, 12], { side: 'r', r: 0.02, llk: 0.4e-6 })],
      lp: 600e-6, k: 0.995, ae: 50e-6, bsat: 0.3, lsat: 0.03, rc: 20e3,
      calc_mode: 'bipolar', calc_v: 24, calc_f: 1e5, calc_d: 0.8, calc_i: 0.5,
    });
    S.D('D1', 'SA', 'P', SK, 52, 20, 'h'); S.D('D2', 'SB', 'P', SK, 52, 24, 'h');
    S.R('R3', 'SA', 'NA', 22, 51, 15, 'h'); S.C('C5', 'NA', 'P', 1e-9, 56, 15, 'h');
    S.R('R4', 'SB', 'NB', 22, 51, 29, 'h'); S.C('C6', 'NB', 'P', 1e-9, 56, 29, 'h');
    S.L('L1', 'P', 'OUT', 47e-6, 63, 22, 'h', { dcr: 0.02 });
    S.C('C1', 'OUT', 0, 100e-6, 69, 26, 'v', { esr: 0.03 }); S.R('RL', 'OUT', 0, 4.7, 73, 26, 'v');
    S.v('V sw', 'SW').v('V primary', 'PA').v('V out', 'OUT').i('I L1', 'L1').i('I primary', 'T1', 'p1');
    note(c, [6, 36], 'The primary is the single winding P1 - P2 (24 turns); the secondary has its centre tap on ground.', `Volt-seconds per half cycle: 24 V x 4 us = ${eng(96e-6)}Vs.`);
  });
}
