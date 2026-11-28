import { sch, SIM, TAU, OP, OP5, D4007, D4148, D5819, zen, eng } from './_k.mjs';
const SKY = { is: 2e-7, n: 1.05, rs: 0.03, bv: 40, cj0: 1e-10 };

export default function (def) {
  const cat = 'Diode circuits';

  def({ slug: 'half-wave-rectifier-filtered', category: cat, name: 'Half-wave rectifier with reservoir capacitor',
    description: '12 V peak, 50 Hz through D1 into C1 = 470 µF and a 220 Ω load. C1 charges on the peaks and carries the load in between: the output sits near 11 V with a ripple of about 2 V and one charging pulse per cycle.',
    sim: SIM(1e-4, 0.12, 14) }, c => {
    const S = sch(c);
    S.V('V1', 'vsin', 'IN', 0, { amp: 12, freq: 50 }, 0, 0);
    S.D('D1', 'IN', 'OUT', D4007, 1, 0);
    S.C('C1', 'OUT', 0, 470e-6, 2, 1, 'v');
    S.R('RL', 'OUT', 0, 220, 3, 1, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
    S.i('I D1', 'D1');
  });

  def({ slug: 'bridge-rectifier-filtered', category: cat, name: 'Bridge rectifier with reservoir capacitor',
    description: 'Four 1N4007 diodes turn the 17 V peak, 50 Hz source into two charging pulses per cycle. C1 = 1000 µF and a 330 Ω load: about 15 V DC with half the ripple of a half-wave circuit. The source floats. D3 and D4 tie the negative rail to ground.',
    sim: SIM(1e-4, 0.12, 20) }, c => {
    const S = sch(c, { W: 14, H: 12 });
    S.V('V1', 'vsin', 'AC1', 'AC2', { amp: 17, freq: 50 }, 0, 0);
    S.D('D1', 'AC1', 'P', D4007, 1, -0.7);
    S.D('D2', 'AC2', 'P', D4007, 2, -0.7);
    S.D('D3', 0, 'AC1', D4007, 1, 0.7);
    S.D('D4', 0, 'AC2', D4007, 2, 0.7);
    S.C('C1', 'P', 0, 1000e-6, 3, 0.2, 'v');
    S.R('RL', 'P', 0, 330, 4, 0.2, 'v');
    S.v('V ac1', 'AC1').v('V ac2', 'AC2').v('V out', 'P');
  });

  def({ slug: 'rectifier-ripple-vs-capacitance', category: cat, name: 'Ripple versus reservoir capacitance',
    description: 'Three identical half-wave rectifiers (12 V, 50 Hz, 220 Ω load) with 100 µF, 470 µF and 2200 µF reservoirs. Ripple is ΔV ≈ I/(f·C): about 9 V, 1.9 V and 0.4 V (the first is limited to 5.8 V by the exponential decay of a 22 ms RC).',
    sim: SIM(1e-4, 0.15, 14) }, c => {
    const S = sch(c);
    S.V('V1', 'vsin', 'IN', 0, { amp: 12, freq: 50 }, 0, 1);
    [['A', 100e-6], ['B', 470e-6], ['C', 2200e-6]].forEach(([k, cc], i) => {
      S.D('D' + k, 'IN', 'O' + k, D4007, 1, i * 1.5);
      S.C('C' + k, 'O' + k, 0, cc, 2, i * 1.5 + 0.5, 'v');
      S.R('R' + k, 'O' + k, 0, 220, 3, i * 1.5 + 0.5, 'v');
      S.v('V ' + eng(cc) + 'F', 'O' + k);
    });
  });

  def({ slug: 'center-tap-dual-rail-supply', category: cat, name: 'Center-tap transformer, dual-rail supply',
    description: 'A center-tapped transformer with two diodes per rail gives a positive and a negative rail (about ±15.5 V) around the grounded tap, each filtered by 1000 µF into a 470 Ω load. The two secondary halves conduct alternately for each polarity.',
    sim: SIM(1e-4, 0.12, 20) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vsin', 'MAINS', 0, { amp: 34, freq: 50 }, 0, 0);
    S.p('T1', 'xfmr_multi', 1, 0, 'r', ['MAINS', 0, 'SA', 0, 'SB'], { lp: 0.5, ratio: 1 }, 'ct');
    S.D('D1', 'SA', 'POS', D4007, 2, -1);
    S.D('D2', 'SB', 'POS', D4007, 2, 0.7);
    S.D('D3', 'NEG', 'SA', D4007, 2, 2.5);
    S.D('D4', 'NEG', 'SB', D4007, 2, 4);
    S.C('C1', 'POS', 0, 1000e-6, 3, -0.3, 'v');
    S.R('R1', 'POS', 0, 470, 4, -0.3, 'v');
    S.C('C2', 0, 'NEG', 1000e-6, 3, 3.3, 'v');
    S.R('R2', 0, 'NEG', 470, 4, 3.3, 'v');
    S.v('V +', 'POS').v('V -', 'NEG');
  });

  def({ slug: 'cockcroft-walton-x6', category: cat, name: 'Cockcroft-Walton multiplier, six stages',
    description: 'Six diodes and six capacitors in the classic ladder: at no load the output approaches 6 × 5 V = 30 V, minus the diode drops (about 26 V), taking about 45 cycles (9 ms) to climb to 90 % of that. The 20 ms run ends at 25 V, still creeping up. Each extra stage adds 2 Vpeak but also adds output resistance and ripple.',
    sim: SIM(2e-6, 2e-2, 36, 2e-3) }, c => {
    const S = sch(c, { W: 8, H: 14 });
    S.V('V1', 'vsin', 'DRV', 0, { amp: 5, freq: 5000 }, 0, 0);
    const nodes = [0, 'N1', 'N2', 'N3', 'N4', 'N5', 'OUT'];
    for (let k = 1; k <= 6; k++) {
      S.D('D' + k, nodes[k - 1], nodes[k], D4148, 1 + k, 0);
      if (k % 2) S.C('C' + k, nodes[k], 'DRV', 22e-6, 1 + k, -1.4, 'v'); else S.C('C' + k, nodes[k], 0, 22e-6, 1 + k, 1.4, 'v');
    }
    S.R('RL', 'OUT', 0, 1e6, 8, 1.4, 'v');
    S.v('V drive', 'DRV').v('V N2', 'N2').v('V N4', 'N4').v('V out', 'OUT');
  });

  def({ slug: 'diode-biased-clipper', category: cat, name: 'Biased diode clipper (+3 V / -2 V)',
    description: 'D1 conducts above 3.7 V (bias battery plus a diode drop) and D2 below −2.7 V, so a 10 V-peak sine is flattened asymmetrically at the two levels. Change the bias sources to move the clip points.',
    sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c, { W: 13, H: 12 });
    S.V('V1', 'vsin', 'IN', 0, { amp: 10, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'OUT', 1000, 1, 0);
    S.D('D1', 'OUT', 'BH', D4148, 2, -1);
    S.DC('B1', 'BH', 3, 3, -1);
    S.D('D2', 'BL', 'OUT', D4148, 2, 1.2);
    S.V('B2', 'vdc', 0, 'BL', { v: 2 }, 3, 1.2);
    S.R('RL', 'OUT', 0, 100000, 4, 0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'zener-double-clipper', category: cat, name: 'Zener clipper, 5.1 V both ways',
    description: 'Two back-to-back 5.1 V Zeners across the output: one conducts as a Zener and the other as an ordinary diode, so the signal is limited at about ±6 V. A 12 V-peak 1 kHz sine becomes a trapezoid.',
    sim: SIM(2e-6, 4e-3, 14) }, c => {
    const S = sch(c);
    S.V('V1', 'vsin', 'IN', 0, { amp: 12, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'OUT', 1000, 1, 0);
    S.D('Z1', 'MID', 'OUT', zen(5.1, 8), 2, -0.1, 'v', 'zener');
    S.D('Z2', 'MID', 0, zen(5.1, 8), 2, 1.1, 'v', 'zener');
    S.R('RL', 'OUT', 0, 10000, 3, 0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'diode-limiter-opamp-input', category: cat, name: 'Back-to-back diode input limiter',
    description: 'Two antiparallel 1N4148 diodes across a follower input clamp the node at about ±0.65 V however large the source is. R1 limits the diode current to about 10 mA at 10 V. This is the standard protection for op-amp and ADC inputs.',
    sim: SIM(2e-6, 4e-3, 12) }, c => {
    const S = sch(c);
    S.V('V1', 'vsin', 'IN', 0, { amp: 10, freq: 1000 }, 0, 0);
    S.R('R1', 'IN', 'X', 1000, 1, 0);
    S.D('D1', 'X', 0, D4148, 2, 0.2, 'v'); S.D('D2', 0, 'X', D4148, 2, -1.2, 'v');
    S.p('U1', 'opamp', 3.6, 0, 'r', ['X', 'OUT', 'OUT'], OP, '3pin');
    S.v('V in', 'IN').v('V limited', 'X');
  });

  def({ slug: 'peak-detector-diode', category: cat, name: 'Diode peak detector',
    description: 'A 10 kHz carrier of 2 V amplitude rides on a 500 Hz, 2 V sine so its envelope swings 0 V to 4 V. D1 charges C1 = 100 nF to each new peak. R1 = 100 kΩ lets it droop slowly (τ = 10 ms), so the output tracks the highest peak, less the 0.5 V diode drop.',
    sim: SIM(2e-6, 8e-3, 6) }, c => {
    const S = sch(c);
    S.V('V1', 'vsin', 'M', 0, { amp: 2, freq: 500 }, 0, 0);
    S.V('V2', 'vsin', 'IN', 'M', { amp: 2, freq: 10000 }, 0, -1);
    S.D('D1', 'IN', 'OUT', D4148, 1, 0);
    S.C('C1', 'OUT', 0, 100e-9, 2, 1, 'v'); S.R('R1', 'OUT', 0, 100000, 3, 1, 'v');
    S.v('V in', 'IN').v('V peak', 'OUT');
  });

  def({ slug: 'diode-or-gate', category: cat, name: 'Diode OR gate',
    description: 'Two diodes into a pull-down resistor: the output is the higher of the two 0/5 V inputs minus one diode drop (about 4.4 V). Inputs run at 1 kHz and 2 kHz so all four input combinations appear.',
    sim: SIM(2e-6, 4e-3, 6) }, c => {
    const S = sch(c);
    S.V('VA', 'vsquare', 'A', 0, { vlo: 0, vhi: 5, freq: 1000 }, 0, 0);
    S.V('VB', 'vsquare', 'B', 0, { vlo: 0, vhi: 5, freq: 2000 }, 0, 1.2);
    S.D('D1', 'A', 'Y', D4148, 1, -0.5); S.D('D2', 'B', 'Y', D4148, 1, 1.7);
    S.R('RL', 'Y', 0, 10000, 2, 0.6, 'v');
    S.v('A', 'A').v('B', 'B').v('Y', 'Y');
  });

  def({ slug: 'diode-and-gate', category: cat, name: 'Diode AND gate',
    description: 'R1 pulls the output to 5 V. Either input at 0 V pulls it down through its diode to about 0.6 V. Only when both inputs are high does the output rise to 5 V. The low level is a diode drop above 0 V, so logic levels degrade stage by stage.',
    sim: SIM(2e-6, 4e-3, 6) }, c => {
    const S = sch(c);
    S.V('VA', 'vsquare', 'A', 0, { vlo: 0, vhi: 5, freq: 1000 }, 0, 0);
    S.V('VB', 'vsquare', 'B', 0, { vlo: 0, vhi: 5, freq: 2000 }, 0, 1.2);
    S.DC('VCC', 'VCC', 5, 0, 2.6);
    S.R('R1', 'VCC', 'Y', 4700, 2, 0.6, 'v');
    S.D('D1', 'Y', 'A', D4148, 1, -0.5); S.D('D2', 'Y', 'B', D4148, 1, 1.7);
    S.v('A', 'A').v('B', 'B').v('Y', 'Y');
  });

  def({ slug: 'schottky-vs-silicon-drop', category: cat, name: 'Schottky versus silicon forward drop',
    description: 'About 10 mA flows through a 1N4007, a 1N4148 and a Schottky from a 5 V supply through 470 Ω. The Schottky drops about 0.3 V against 0.65 V to 0.75 V for silicon. That is why it is used in low-voltage rectifiers and OR-ing.',
    sim: SIM(1e-4, 5e-3, 1.2, 1e-3) }, c => {
    const S = sch(c, { W: 12 });
    S.DC('V1', 'VCC', 5, 0, 0);
    [['A', D4007, 'rectifier'], ['B', D4148, 'signal'], ['C', SKY, 'schottky']].forEach(([k, p, v], i) => {
      S.R('R' + k, 'VCC', 'A' + k, 470, 1 + i * 1.3, -0.5);
      S.D('D' + k, 'A' + k, 0, p, 1 + i * 1.3, 0.8, 'v', v);
      S.v('V ' + v, 'A' + k);
    });
  });

  def({ slug: 'led-colors-forward-voltage', category: cat, name: 'LED colours: forward voltage and current',
    description: 'Red, green and blue LEDs from the same 5 V rail with 220 Ω resistors. Higher-energy colours drop more voltage (roughly 1.9, 2.3 and 3.0 V), so the blue one gets the least current for the same resistor.',
    sim: SIM(1e-4, 5e-3, 5, 1e-3) }, c => {
    const S = sch(c, { W: 12 });
    S.DC('V1', 'VCC', 5, 0, 0);
    [['R', 'red', 'Ar'], ['G', 'green', 'Ag'], ['B', 'blue', 'Ab']].forEach(([k, col, n], i) => {
      S.R('R' + k, 'VCC', n, 220, 1 + i * 1.3, -0.5);
      S.p('LED' + k, 'led', 1 + i * 1.3, 0.8, 'v', [n, 0], { color: col });
    });
    S.v('V red', 'Ar').v('V green', 'Ag').v('V blue', 'Ab');
    S.i('I red', 'LEDR').i('I green', 'LEDG').i('I blue', 'LEDB');
  });

  def({ slug: 'diode-iv-curve', category: cat, name: 'Diode I-V curve (triangle sweep)',
    description: 'A ±1 V, 100 Hz triangle drives a 1N4148 through 10 Ω. The current probe against the diode voltage traces the exponential knee near 0.6 V and the flat reverse region. Use the XY view with V(D) on X.',
    sim: SIM(1e-6, 0.02, 1.2, 2e-3) }, c => {
    const S = sch(c);
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 100, vpp: 2, levels: 'centred' }, 0, 0);
    S.R('R1', 'IN', 'D', 10, 1, 0);
    S.D('D1', 'D', 0, D4148, 2, 1, 'v');
    S.v('V in', 'IN').v('V diode', 'D').i('I diode', 'D1');
  });

  def({ slug: 'zener-iv-curve', category: cat, name: 'Zener I-V curve (triangle sweep)',
    description: 'A ±10 V, 100 Hz triangle through 100 Ω drives a 5.1 V Zener: forward knee at +0.7 V, reverse breakdown at −5.1 V. The current probe shows almost no current between the knees, then rapid growth at each.',
    sim: SIM(1e-6, 0.02, 12, 2e-3) }, c => {
    const S = sch(c);
    S.V('V1', 'vfunc', 'IN', 0, { wave: 'triangle', freq: 100, vpp: 20, levels: 'centred' }, 0, 0);
    S.R('R1', 'IN', 'D', 100, 1, 0);
    S.D('Z1', 'D', 0, zen(5.1, 8), 2, 1, 'v', 'zener');
    S.v('V in', 'IN').v('V zener', 'D').i('I zener', 'Z1');
  });

  def({ slug: 'zener-regulator-load-step', category: cat, name: 'Zener regulator with load step',
    description: 'A 12 V supply through 330 Ω feeds a 5.1 V Zener. A switch adds a second load (2 kΩ to 500 Ω total) every 5 ms. The output sags slightly (Zener impedance) but holds, since the Zener current drops to make up for the extra load current.',
    sim: SIM(5e-6, 0.02, 14) }, c => {
    const S = sch(c);
    S.DC('V1', 'VIN', 12, 0, 0);
    S.R('RS', 'VIN', 'OUT', 330, 1, 0);
    S.D('Z1', 0, 'OUT', zen(5.1, 6), 2, 1, 'v', 'zener');
    S.R('RL1', 'OUT', 0, 2000, 3, 1, 'v');
    S.p('SW', 'vswitch', 4, 0, 'r', ['OUT', 'LD', 'CK', 0], { von: 2.5, voff: 1.5, ron: 0.1, roff: 1e9 });
    S.R('RL2', 'LD', 0, 667, 4.7, 1, 'v');
    S.V('VP', 'vpulse', 'CK', 0, { v1: 0, v2: 5, width: 0.005, period: 0.01, rise: 1e-6, fall: 1e-6 }, 4, 1.7);
    S.v('V out', 'OUT').v('Load ctl', 'CK').i('I Z1', 'Z1');
  });

  def({ slug: 'dc-restorer-biased', category: cat, name: 'Clamper (DC restorer) with positive bias',
    description: 'C1 and D1 shift a ±3 V square wave so its negative peaks sit a diode drop below the +2 V bias: the bias source B1 sets the clamped level instead of ground. The full 6 V swing rides between about +1.5 V and +7.5 V.',
    sim: SIM(1e-6, 4e-3, 9) }, c => {
    const S = sch(c);
    S.V('V1', 'vsquare', 'IN', 0, { vlo: -3, vhi: 3, freq: 1000 }, 0, 0);
    S.C('C1', 'IN', 'OUT', 1e-6, 1, 0);
    S.D('D1', 'BIAS', 'OUT', D4148, 2, 1, 'v');
    S.DC('B1', 'BIAS', 2, 3, 1);
    S.R('RL', 'OUT', 0, 100000, 4, 0, 'v');
    S.v('V in', 'IN').v('V out', 'OUT');
  });

  def({ slug: 'diode-reverse-recovery', category: cat, name: 'Diode reverse recovery',
    description: 'A ±5 V square wave switches a rectifier diode with transit time tt = 200 ns from forward conduction to reverse bias. The stored charge keeps the reverse current flowing at about 11 mA (limited by the 500 Ω) for roughly 130 ns, of the order of tt, before the diode turns off. The Schottky has no stored charge, so its reverse current, also about 10 mA at first because the 500 Ω sets it, is only the junction capacitance discharging and is gone in about 75 ns.',
    sim: SIM(2e-9, 4e-6, 12, 1e-6) }, c => {
    const S = sch(c, { W: 12 });
    S.V('V1', 'vpulse', 'IN', 0, { v1: -5, v2: 5, width: 1e-6, period: 2e-6, rise: 1e-9, fall: 1e-9 }, 0, 0);
    S.R('R1', 'IN', 'A', 500, 1, 0);
    S.D('D1', 'A', 0, { ...D4007, tt: 2e-7 }, 2, 1, 'v', 'rectifier');
    S.R('R2', 'IN', 'B', 500, 1, 2);
    S.D('D2', 'B', 0, { ...SKY, tt: 0 }, 2, 3, 'v', 'schottky');
    S.v('V in', 'IN').v('V rectifier', 'A').v('V schottky', 'B').i('I rect', 'D1').i('I schottky', 'D2');
  });

  def({ slug: 'bridge-lc-choke-input-filter', category: cat, name: 'Full-wave rectifier with LC (choke-input) filter',
    description: 'A full-wave rectified 50 Hz source into L1 = 100 mH and C1 = 470 µF. The inductor smooths the current so the diodes conduct for nearly the whole cycle and the output is close to the average (0.64 Vpeak = 12.7 V ideal) with little ripple, unlike a capacitor-input filter. Here it settles at 10.5 V with about 1 V p-p of ripple, after two diode drops of about 0.85 V and the 1 Ω resistance of L1.',
    sim: SIM(1e-4, 0.25, 16, 0.02) }, c => {
    const S = sch(c, { W: 14, H: 12 });
    S.V('V1', 'vsin', 'AC1', 'AC2', { amp: 20, freq: 50 }, 0, 0);
    S.D('D1', 'AC1', 'P', D4007, 1, -0.7); S.D('D2', 'AC2', 'P', D4007, 2, -0.7);
    S.D('D3', 0, 'AC1', D4007, 1, 0.7); S.D('D4', 0, 'AC2', D4007, 2, 0.7);
    S.L('L1', 'P', 'Q', 0.1, 3, -0.7, 'h', { dcr: 1 });
    S.C('C1', 'Q', 0, 470e-6, 4, 0.2, 'v'); S.R('RL', 'Q', 0, 30, 5, 0.2, 'v');
    S.v('V rect', 'P').v('V out', 'Q');
  });

  def({ slug: 'polarity-guard-bridge', category: cat, name: 'Polarity-guard diode bridge',
    description: 'A bridge between the connector and the circuit makes it work either way round. The supply polarity flips every 10 ms. The load always sees the positive voltage, two diode drops below the input.',
    sim: SIM(5e-6, 0.04, 14) }, c => {
    const S = sch(c, { W: 14, H: 12 });
    S.V('V1', 'vsquare', 'AC1', 'AC2', { vlo: -9, vhi: 9, freq: 50 }, 0, 0);
    S.D('D1', 'AC1', 'P', D4007, 1, -0.7); S.D('D2', 'AC2', 'P', D4007, 2, -0.7);
    S.D('D3', 0, 'AC1', D4007, 1, 0.7); S.D('D4', 0, 'AC2', D4007, 2, 0.7);
    S.R('RL', 'P', 0, 470, 3, 0, 'v');
    S.v('V in', 'AC1').v('V load', 'P');
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
export const checks = {
  // dV = I / (f C) with I = 45 mA: 9.4 V (100 uF, limited to 5.8 V by the exponential decay), 1.9 V (470 uF), 0.41 V (2200 uF).
  'rectifier-ripple-vs-capacitance': R => {
    const bad = [];
    for (const [n, lo, hi] of [['N100_F', 5.2, 6.4], ['N470_F', 1.5, 2.0], ['N2_2MF', 0.35, 0.5]]) { const w = R.win(n, 0.08, 0.15), pp = w.max - w.min; if (!(pp > lo && pp < hi)) bad.push(`${n} ripple ${pp.toFixed(2)} V, expected ${lo} to ${hi} V`); }
    return bad;
  },
};
