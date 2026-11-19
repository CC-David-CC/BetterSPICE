import { hand, sim, swPwl } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch K: a battery under a load pulse.
export default function (def) {
  def({ slug: 'battery-internal-resistance-voltage-sag-alkaline-vs-nimh', category: 'Basics', name: 'Battery internal resistance: an alkaline AA and a NiMH AA sag very differently under a 0.6 A load pulse',
    description: 'A battery behaves like an ideal source in series with a resistance. An alkaline cell of 1.5 V with 0.25 Ω and a NiMH cell of 1.2 V with 0.03 Ω feed the same 2.2 Ω load for 5 ms. The alkaline terminal voltage falls to 1.35 V, a sag of 0.15 V, and delivers 0.61 A. The NiMH terminal voltage falls to only 1.18 V, a sag of 0.016 V, and delivers 0.54 A. The cell with the lower internal resistance keeps its voltage, which is what matters for motors and flash units.',
    tags: ['battery', 'internal resistance', 'voltage sag', 'load pulse'],
    sim: sim(0.012, 2e-5, 2) }, c => {
    const H = hand(c);
    const row = (tag, y, v, r) => {
      c.two('B' + tag, 'battery', [4, y], 'd', 4, { v, r, capacity_ah: 2 }); H.gnd('B' + tag + '.1');
      c.two('RL' + tag, 'res', [6, y], 'r', 4, { r: 2.2 }); H.w('B' + tag + '.0', 'RL' + tag + '.0');
      swPwl(H, c, 'S' + tag, 14, y + 2, [[0, 0], [2e-3, 0], [2.001e-3, 5], [7e-3, 5], [7.001e-3, 0], [0.012, 0]], { ron: 0.01 });
      H.w('RL' + tag + '.1', [14, y]); H.w([14, y], 'S' + tag + '.a'); H.gnd('S' + tag + '.b');
      H.tp('CELL ' + tag, [4, y]); H.i('I load ' + tag, 'RL' + tag);
    };
    row('A', 6, 1.5, 0.25); row('B', 22, 1.2, 0.03);
  });
}
