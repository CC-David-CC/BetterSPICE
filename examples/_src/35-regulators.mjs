import { sch, SIM, TAU, OP, OP5, Q3904, Q3906, QTIP, D4148, D4007, zen, eng } from './_k.mjs';

export default function (def) {
  const cat = 'Linear regulators';
  const N = (S, id, col, row, c, b, e, p = Q3904) => S.p(id, 'npn', col, row, 'r', [c, b, e], p);
  const P = (S, id, col, row, c, b, e, p = Q3906) => S.p(id, 'pnp', col, row, 'r', [c, b, e], p);

  def({ slug: 'lm317-adjustable-regulator', category: cat, name: 'LM317 adjustable regulator, 5 V from a swept input',
    description: 'R1 = 240 Ω and R2 = 720 Ω set Vout = 1.25 V × (1 + R2/R1) = 5 V. The input ramps 8-18 V and back: the output stays at 5 V (line regulation) as long as the input is 2-3 V above it. The 100 Ω load takes 50 mA.',
    sim: SIM(1e-4, 0.04, 20, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VIN', 0, { wave: 'triangle', freq: 50, vpp: 10, levels: 'custom', offset: 13 }, 0, 0.5);
    S.p('U1', 'ldo', 2.5, 0.5, 'r', ['ADJ', 'OUT', 'VIN'], { vset: 5, vdo: 2, ilim: 1.5, vref: 1.25, iadj: 50e-6, psrr_db: 65 }, 'adj3');
    S.R('R1', 'OUT', 'ADJ', 240, 3.5, -1.0);
    S.R('R2', 'ADJ', 0, 720, 3.0, 1.9, 'v');
    S.C('C1', 'OUT', 0, 10e-6, 4.0, 1.9, 'v'); S.R('RL', 'OUT', 0, 100, 4.7, 1.9, 'v');
    S.v('V in', 'VIN').v('V out', 'OUT').v('V adj', 'ADJ');
  });

  def({ slug: 'lm317-constant-current-source', category: cat, name: 'LM317 as a 10 mA constant-current source',
    description: 'Wire R1 = 125 Ω between OUT and ADJ and connect the load from ADJ to ground: the regulator holds 1.25 V across R1, so the current is 1.25 V / 125 Ω = 10 mA whatever the load. A swept voltage source (0 V to 8 V) stands in for the load: the current stays flat at 10.0 mA over the whole sweep. With 12 V in it would only fall once the load comes within the dropout of the input: about 10.2 V for the model (its dropout is proportional to the current, 0.1 V at 10 mA), about 8.75 V for a real LM317 with its 2 V, both beyond the sweep.',
    sim: SIM(1e-4, 0.04, 14, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 12, 0, 0.5);
    S.p('U1', 'ldo', 2.5, 0.5, 'r', ['ADJ', 'OUT', 'VIN'], { vset: 5, vdo: 2, ilim: 1.5, vref: 1.25, iadj: 50e-6 }, 'adj3');
    S.R('R1', 'OUT', 'ADJ', 125, 3.5, -1.0);
    S.V('V2', 'vfunc', 'ADJ', 0, { wave: 'triangle', freq: 50, vpp: 8, levels: 'from0' }, 3.2, 1.9);
    S.v('V in', 'VIN').v('V out', 'OUT').v('V load', 'ADJ').i('I load', 'R1');
  });

  def({ slug: 'discrete-two-transistor-regulator', category: cat, name: 'Two-transistor series regulator with zener reference',
    description: 'Q2 compares a divider sample of the output with the 5.1 V Zener (plus V_BE) and steers Q1\'s base current. Q1 is the pass element. Output = (5.1 + 0.65)·(1 + R3/R4) = about 11.7 V from a 15 V to 20 V swept input, with the 220 Ω load.',
    sim: SIM(1e-4, 0.04, 22, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VIN', 0, { wave: 'triangle', freq: 50, vpp: 5, levels: 'custom', offset: 17.5 }, 0, 0.5);
    N(S, 'Q1', 2.5, 0.2, 'VIN', 'B1', 'OUT', { ...Q3904, bf: 80 });
    S.R('R1', 'VIN', 'B1', 2200, 1.6, -1.2, 'v');
    N(S, 'Q2', 2.9, 1.7, 'B1', 'S', 'E2');
    S.D('Z1', 0, 'E2', zen(5.1, 8), 3.8, 2.3, 'v', 'zener');
    S.R('R2', 'OUT', 'E2', 1000, 3.8, 1.0, 'v');
    S.R('R3', 'OUT', 'S', 1000, 4.7, -0.6, 'v');
    S.R('R4', 'S', 0, 1000, 4.7, 2.3, 'v');
    S.C('C1', 'OUT', 0, 10e-6, 5.6, 1.2, 'v'); S.R('RL', 'OUT', 0, 220, 6.4, 1.2, 'v');
    S.v('V in', 'VIN').v('V out', 'OUT').v('V base', 'B1').v('V sample', 'S');
  });

  def({ slug: 'series-regulator-current-limit', category: cat, name: 'Series regulator with transistor current limit',
    description: 'A zener-referenced emitter follower (6.8 V reference gives about 6.1 V at the emitter and 5.8 V out at light load, after the base-emitter drop and the drop across RS) with a 4.7 Ω sense resistor: when the load current produces 0.7 V across it (about 150 mA) Q2 steals the base drive from Q1 and holds the current. The load steps from 100 Ω to a 4 Ω overload at 10 ms: the output collapses but the current stays near 150 mA.',
    sim: SIM(5e-6, 0.02, 14, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 12, 0, 0.5);
    S.R('R1', 'VIN', 'B1', 1000, 1.2, -0.8, 'v');
    S.D('Z1', 0, 'B1', zen(6.8, 5), 1.2, 1.9, 'v', 'zener');
    N(S, 'Q1', 2.6, 0.4, 'VIN', 'B1', 'E1', { ...Q3904, bf: 80 });
    S.R('RS', 'E1', 'OUT', 4.7, 3.6, 0.0);
    N(S, 'Q2', 4.1, 1.4, 'B1', 'E1', 'OUT');
    S.C('C1', 'OUT', 0, 10e-6, 5.0, 1.4, 'v'); S.R('RL1', 'OUT', 0, 100, 5.7, 1.4, 'v');
    S.p('SW', 'vswitch', 6.5, 0.2, 'r', ['OUT', 'OV', 'CK', 0], { von: 2.5, voff: 2, ron: 0.1, roff: 1e9 });
    S.R('RL2', 'OV', 0, 4, 6.8, 1.4, 'v');
    S.V('VP', 'vpulse', 'CK', 0, { v1: 0, v2: 5, delay: 0.01, width: 0.005, period: 0.1, rise: 1e-6, fall: 1e-6 }, 7.6, 1.4);
    S.v('V out', 'OUT').v('V e1', 'E1').i('I rs', 'RS');
  });

  def({ slug: 'bandgap-reference-brokaw', category: cat, name: 'Bandgap voltage reference (Brokaw cell)',
    description: 'Two diode-connected transistors with an 8:1 emitter-area ratio carry equal currents, forced by the op-amp. Their V_BE difference (ΔV_BE = V_T·ln 8 ≈ 54 mV) across R3 sets the current. V_ref = V_BE1 + (RA/R3)·ΔV_BE ≈ 0.65 + 0.54 = 1.19 V. The loop also has a dead state with no current at all (V ref about 0.1 V), so the 10 MΩ start-up resistor RSU pushes a few microamps into Q1 until the loop takes over. The supply ramps from 4 to 14 V and the output (1.179 to 1.184 V) moves by 5 mV, 0.4 %.',
    sim: SIM(1e-4, 0.04, 14, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VCC', 0, { wave: 'triangle', freq: 50, vpp: 10, levels: 'custom', offset: 9 }, 0, 0.5);
    S.p('U1', 'opamp', 2.4, 0.5, 'r', ['A', 'B', 'VREF', 'VCC', 0], { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1, iq: 1e-4 }, '5pin');
    S.R('RA', 'VREF', 'A', 10000, 3.4, -1.5);
    S.R('RB', 'VREF', 'B', 10000, 3.4, -0.2);
    S.R('RSU', 'VCC', 'A', 10e6, 6.0, -1.5);
    S.R('R3', 'B', 'C', 1000, 4.2, 1.1, 'v');
    N(S, 'Q1', 5.2, 1.5, 'A', 'A', 0, { is: 1e-15, bf: 150 });
    N(S, 'Q2', 6.6, 1.5, 'C', 'C', 0, { is: 8e-15, bf: 150 });
    S.v('V supply', 'VCC').v('V ref', 'VREF').v('V a', 'A').v('V b', 'B');
  });

  def({ slug: 'discrete-pnp-ldo', category: cat, name: 'Discrete low-dropout regulator (PNP pass transistor)',
    description: 'An op-amp compares half the output with a 1.65 V reference and drives a PNP pass transistor (collector to the output, not an emitter follower). It gives 3.3 V with a dropout of about 50 mV at 100 mA. The input ramps between 3 V and 5.5 V: the op-amp runs from the input, so it must be rated for it (5 V CMOS op-amps stop at 5.5 V). Below about 3.35 V in, the output tracks the input. The 1 Ω ESR of C1 adds the zero that keeps the loop stable (about 65° phase margin). With an ideal 0 Ω ceramic the margin is 1 to 2° and the output rings. Give U1 an op-amp model, not a comparator.',
    sim: SIM(1e-4, 0.04, 8, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VIN', 0, { wave: 'triangle', freq: 25, vpp: 2.5, levels: 'custom', offset: 4.25 }, 0, 0.5);
    S.DC('VR', 'REF', 1.65, 0.9, 2.4);
    S.p('U1', 'opamp', 2.4, 0.5, 'r', ['FB', 'REF', 'DRV', 'VIN', 0], { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.05 }, '5pin');
    S.R('RD', 'DRV', 'BP', 470, 3.3, -1.0);
    P(S, 'Q1', 4.5, 0.4, 'OUT', 'BP', 'VIN', { ...Q3906, bf: 100 });
    S.R('RF1', 'OUT', 'FB', 10000, 5.4, -1.0);
    S.R('RF2', 'FB', 0, 10000, 5.4, 1.5, 'v');
    S.C('C1', 'OUT', 0, 10e-6, 6.2, 1.5, 'v', { esr: 1 }); S.R('RL', 'OUT', 0, 33, 6.9, 1.5, 'v');
    S.v('V in', 'VIN').v('V out', 'OUT').v('V drive', 'DRV');
  });

  def({ slug: 'negative-regulator-79xx', category: cat, name: 'Negative regulator (7905 style) from a -12 V rail',
    description: 'A three-terminal negative regulator holds the output at −5 V from an input that wanders between −9 V and −15 V. The input and output are both below ground. The 10 µF capacitors are the usual stabilisation.',
    sim: SIM(1e-4, 0.04, 17, 4e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VIN', 0, { wave: 'triangle', freq: 50, vpp: 6, levels: 'custom', offset: -12 }, 0, 0.5);
    S.p('U1', 'ldo', 2.8, 0.5, 'r', [0, 'VIN', 'OUT'], { vset: -5, vdo: 2, ilim: 1.5 }, 'neg3');
    S.C('C1', 'VIN', 0, 10e-6, 2.0, 1.7, 'v');
    S.C('C2', 'OUT', 0, 10e-6, 3.8, 1.7, 'v'); S.R('RL', 'OUT', 0, 100, 4.5, 1.7, 'v');
    S.v('V in', 'VIN').v('V out', 'OUT');
  });

  def({ slug: 'lm317-external-pass-transistor', category: cat, name: 'LM317 with an external PNP pass transistor for high current',
    description: 'R1 senses the regulator current: when it exceeds about 0.7 V / 10 Ω = 70 mA the PNP turns on and carries the rest of the load, so the LM317 itself only passes a fraction while the output delivers an amp. 5 V output, load stepped between 50 Ω and 5 Ω.',
    sim: SIM(1e-5, 0.02, 16, 2e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 12, 0, 0.5);
    S.R('RB', 'VIN', 'IN2', 10, 1.2, -1.0, 'v');
    S.p('U1', 'ldo', 3.3, 0.5, 'r', ['ADJ', 'OUT', 'IN2'], { vset: 5, vdo: 2, ilim: 1.5, vref: 1.25, iadj: 50e-6 }, 'adj3');
    P(S, 'Q1', 2.0, 1.8, 'OUT', 'IN2', 'VIN', QTIP); // TIP42-class: the pass transistor carries about 1 A (a 2N3906 is rated 200 mA)
    S.R('R1', 'OUT', 'ADJ', 240, 4.5, -0.5);
    S.R('R2', 'ADJ', 0, 720, 4.3, 1.9, 'v');
    S.C('C1', 'OUT', 0, 22e-6, 5.2, 1.9, 'v'); S.R('RL1', 'OUT', 0, 50, 5.9, 1.9, 'v');
    S.p('SW', 'vswitch', 6.7, 0.4, 'r', ['OUT', 'LD', 'CK', 0], { von: 2.5, voff: 2, ron: 0.05, roff: 1e9 });
    S.R('RL2', 'LD', 0, 5.6, 7.0, 1.9, 'v');
    S.V('VP', 'vpulse', 'CK', 0, { v1: 0, v2: 5, delay: 0.005, width: 0.005, period: 0.01, rise: 1e-6, fall: 1e-6 }, 7.8, 1.9);
    S.v('V out', 'OUT').v('V in2', 'IN2').i('I rb', 'RB');
  });

  def({ slug: 'ldo-load-transient', category: cat, name: 'LDO load-transient response',
    description: 'A 3.3 V LDO with a 10 µF output capacitor (0.1 Ω ESR) sees the load jump between 20 mA and 500 mA every 100 µs at fast edges. The output drops by about 10 mV (the model\'s 20 mΩ output resistance × 0.48 A) at the same instant and stays there: the ldo model is a static regulator without a loop bandwidth, so C2 and its ESR do not change the dip (10 nF to 10 µF give the same 3.290 V). A real LDO would dip by ΔI·Δt / C2 first and recover with its loop time constant. This model only shows the load regulation.',
    sim: SIM(1e-7, 4e-4, 4, 4e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 5, 0, 0.5);
    S.p('U1', 'ldo', 2.5, 0.5, 'r', ['VIN', 0, 'OUT'], { vset: 3.3, vdo: 0.3, ilim: 1 }, 'fixed3');
    S.C('C1', 'VIN', 0, 4.7e-6, 1.6, 1.8, 'v');
    S.C('C2', 'OUT', 0, 10e-6, 3.4, 1.8, 'v', { esr: 0.1 });
    S.V('IL', 'ifunc', 0, 'OUT', { wave: 'square', freq: 5000, ipp: 0.48, levels: 'custom', offset: 0.26, rise: 2e-7, fall: 2e-7 }, 4.4, 1.8);
    S.v('V out', 'OUT').i('I load', 'IL');
  });
}

/** CK audit: numeric checks of what the descriptions claim (outside reference: hand calculation). */
export const checks = {
  // V_ref = V_BE1 + (R1/R3) V_T ln 8 = 0.65 + 0.54 = 1.19 V, flat over the 4 to 14 V supply ramp; the dead state (0.1 V) must not come back.
  'bandgap-reference-brokaw': R => {
    const bad = [];
    for (const [a, b] of [[0.001, 0.002], [0.009, 0.011], [0.019, 0.021], [0.029, 0.031], [0.038, 0.04]]) {
      const w = R.win('REF', a, b), vcc = R.win('VCC', a, b);
      if (!(w.min > 1.15 && w.max < 1.22)) bad.push(`V(REF) ${w.min.toFixed(3)}..${w.max.toFixed(3)} V at ${a * 1e3} ms (supply ${vcc.mean.toFixed(1)} V), expected 1.19 V`);
    }
    return bad;
  },
};
