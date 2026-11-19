import { hand, sim, swPwl } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch F: linear regulators, hand-placed (ldo part, real pins).
export default function (def) {
  // soft start against no soft start into a large output capacitor
  def({ slug: 'ldo-soft-start-inrush-into-470uf-output-capacitor', category: 'Linear regulators', name: 'LDO soft start: a 3.3 V regulator charging 470 µF with and without a 3 ms soft-start ramp',
    description: 'Two identical 3.3 V regulators with a 0.6 A current limit are powered from a 5 V rail that comes up in 0.1 ms and each drive 470 µF and 33 Ω. The first has no soft start: it charges the capacitor at its current limit, 0.6 A, for 2.8 ms and draws a 0.6 A pulse from the rail. The second ramps its target over 20 ms, so the charging current stays between 85 mA and 170 mA and the rail sees no pulse at all.',
    tags: ['ldo', 'soft start', 'inrush', 'current limit'],
    sim: sim(0.04, 2e-5, 6) }, c => {
    const H = hand(c);
    const col = (tag, y, tss) => {
      c.two('V' + tag, 'vpwl', [4, y + 1], 'd', 4, { points: [[0, 0], [1e-4, 5], [0.04, 5]] }); H.gnd('V' + tag + '.1');
      c.sym('U' + tag, 'ldo', [14, y + 1], 'r', { vset: 3.3, vdo: 0.3, ilim: 0.6, iq: 50e-6, tss }, 'fixed3');
      c.two('CO' + tag, 'cap', [22, y + 1], 'd', 4, { c: 470e-6, esr: 0.05 }); H.gnd('CO' + tag + '.1');
      c.two('RL' + tag, 'res', [26, y + 1], 'd', 4, { r: 33 }); H.gnd('RL' + tag + '.1');
      H.gnd('U' + tag + '.gnd');
      H.w('V' + tag + '.0', 'U' + tag + '.in'); H.w('U' + tag + '.out', 'CO' + tag + '.0'); H.w('CO' + tag + '.0', 'RL' + tag + '.0');
      H.tp('OUT ' + tag, [22, y + 1]); H.i('I in ' + tag, 'V' + tag);
    };
    col('A', 8, 0); col('B', 24, 20e-3);
  });

  // current limit that folds back under a short circuit
  def({ slug: 'ldo-foldback-current-limit-short-circuit-dissipation', category: 'Linear regulators', name: 'LDO foldback current limit: a short circuit dissipates 3 W instead of 12 W in the pass element',
    description: 'Two 12 V to 5 V regulators with a 1 A limit feed a 10 Ω load that draws 0.5 A. At 5 ms the output is shorted with 0.1 Ω. The first regulator keeps its 1 A limit and holds 12 V across the pass element, 12 W. The second folds its limit back to 0.25 A as the output collapses, so the pass element dissipates only 3 W, and it recovers by itself when the short is removed at 15 ms.',
    tags: ['ldo', 'foldback', 'short circuit', 'current limit', 'dissipation'],
    sim: sim(0.025, 1e-5, 13) }, c => {
    const H = hand(c);
    const col = (tag, y, ifold) => {
      c.two('V' + tag, 'vdc', [4, y + 1], 'd', 4, { v: 12 }); H.gnd('V' + tag + '.1');
      const p = { vset: 5, vdo: 0.4, ilim: 1, iq: 1e-3 }; if (ifold) p.ifold = ifold;
      c.sym('U' + tag, 'ldo', [14, y + 1], 'r', p, 'fixed3'); H.gnd('U' + tag + '.gnd');
      c.two('RL' + tag, 'res', [22, y + 1], 'd', 4, { r: 10 }); H.gnd('RL' + tag + '.1');
      H.w('V' + tag + '.0', 'U' + tag + '.in'); H.w('U' + tag + '.out', 'RL' + tag + '.0');
      swPwl(H, c, 'S' + tag, 28, y + 3, [[0, 0], [5e-3, 0], [5.1e-3, 5], [15e-3, 5], [15.1e-3, 0], [0.025, 0]], { ron: 0.1 });
      H.w([22, y + 1], [28, y + 1], 'S' + tag + '.a');
      c.two('CO' + tag, 'cap', [25, y + 1], 'd', 4, { c: 1e-6, esr: 0.05 }); H.gnd('CO' + tag + '.1');
      H.gnd('S' + tag + '.b');
      H.tp('OUT ' + tag, [22, y + 1]); H.i('I out ' + tag, 'U' + tag, 'out');
    };
    col('A', 8, 0); col('B', 26, 0.25);
  });

  // two regulators sequenced with power good
  def({ slug: 'ldo-power-sequencing-power-good-enables-second-rail', category: 'Linear regulators', name: 'Power sequencing with two LDOs: the power-good output of the 3.3 V rail enables the 1.8 V rail',
    description: 'Two LDOs with enable and power-good pins are powered from the same 5 V input, which rises over 5 ms. The 3.3 V regulator follows the input and its open-drain power-good pin, pulled up to 5 V, is released when the output passes 92 percent, at 3.15 ms. That signal is the enable of the 1.8 V regulator, so the core rail waits for the I/O rail and then comes up within 0.1 ms, instead of starting as soon as its own enable threshold is reached.',
    tags: ['ldo', 'power sequencing', 'power good', 'enable', 'soft start'],
    sim: sim(0.01, 1e-5, 6) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 10], 'd', 4, { points: [[0, 0], [5e-3, 5], [0.01, 5]] }); H.gnd('V1.1'); H.lab('VIN', 'V1.0');
    const ldo = (tag, x, vset, tss, rl) => {
      c.sym('U' + tag, 'ldo', [x, 10], 'r', { vset, vdo: 0.3, ilim: 0.6, iq: 50e-6, ven_on: 1 }, 'en_pg'); H.gnd('U' + tag + '.gnd');
      c.two('C' + tag, 'cap', [x + 7, 9], 'd', 4, { c: 10e-6, esr: 0.05 }); H.gnd('C' + tag + '.1');
      c.two('RL' + tag, 'res', [x + 10, 9], 'd', 4, { r: rl }); H.gnd('RL' + tag + '.1');
      H.w('U' + tag + '.out', [x + 7, 9]); H.w([x + 7, 9], [x + 10, 9]);
      if (tag === '2') { c.two('RP2', 'res', [x + 3, 11], 'd', 4, { r: 10e3 }); H.lab('VIN', [x + 3, 15]); }
      H.w('U' + tag + '.in', [x - 3, 6]); H.lab('VIN', [x - 3, 6]);
    };
    ldo('1', 14, 3.3, 0, 33); ldo('2', 36, 1.8, 0, 18);
    H.w('U1.en', [9, 11], [9, 6], [11, 6]);
    H.w('U1.pg', [17, 16], [33, 16], [33, 11], 'U2.en');
    c.two('RP1', 'res', [25, 16], 'd', 4, { r: 10e3 }); H.lab('VIN', [25, 20]);
    H.tp('VIN', [4, 10]); H.tp('OUT 3V3', [21, 9]); H.tp('PG1', [30, 16]); H.tp('OUT 1V8', [43, 9]);
  });
}
