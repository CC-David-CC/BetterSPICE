import { hand, sim, IRLZ44N, D1N4007, zen } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch E: diode circuits, hand-placed.
export default function (def) {
  // three relay coils with different flyback protection, same switch
  def({ slug: 'relay-coil-flyback-diode-vs-resistor-vs-zener-release-time', category: 'Diode circuits', name: 'Relay coil flyback protection: a diode alone, with a resistor and with a zener, compared on release time and spike',
    description: 'Three identical 12 V, 100 Ω, 100 mH relay coils are switched off by the same logic-level MOSFET. With a plain 1N4007 across the coil the spike is only 12.8 V but the current takes 1.9 ms to fall to 10 percent. A 220 Ω resistor in series with the diode and a 27 V zener in series allow spikes of 39 V and 41 V and release the coil in 0.7 ms and 0.3 ms, which is the price paid for a faster relay.',
    tags: ['flyback diode', 'relay', 'zener clamp', 'inductive load', 'release time'],
    sim: sim(0.014, 5e-6, 45) }, c => {
    const H = hand(c);
    c.two('V12', 'vdc', [4, 2], 'd', 4, { v: 12 }); H.gnd('V12.1'); H.w('V12.0', [38, 2]);
    c.two('VG', 'vpwl', [2, 18], 'd', 4, { points: [[0, 0], [1e-4, 5], [0.006, 5], [0.00601, 0], [0.014, 0]] }); H.gnd('VG.1');
    H.w('VG.0', [2, 16], [29, 16]);
    const col = (k, x, kind) => {
      c.two('L' + k, 'ind', [x, 2], 'd', 4, { l: 0.1, dcr: 100 });
      c.sym('Q' + k, 'nmos', [x - 1, 10], 'r', IRLZ44N, 'power');
      H.w('L' + k + '.1', 'Q' + k + '.d'); H.w('Q' + k + '.s', [x, 12]); H.gnd([x, 12]);
      H.w([x - 3, 16], 'Q' + k + '.g');
      if (kind === 'diode') H.w([x, 6], [x + 6, 6]);
      if (kind === 'res') { c.two('R' + k, 'res', [x + 2, 6], 'r', 4, { r: 220 }); H.w([x, 6], 'R' + k + '.0'); }
      if (kind === 'zener') { c.two('Z' + k, 'diode', [x + 6, 6], 'l', 4, zen(27, 5), 'zener'); H.w([x, 6], 'Z' + k + '.1'); }
      c.two('D' + k, 'diode', [x + 6, 6], 'u', 4, D1N4007, 'rectifier');
      H.tp('SW ' + k, [x, 8]); H.i('I coil ' + k, 'L' + k);
    };
    col('A', 8, 'diode'); col('B', 20, 'res'); col('C', 32, 'zener');
  });

  // load dump surge clamped by a TVS diode, with the unprotected load for comparison
  def({ slug: 'tvs-diode-load-dump-surge-clamp-12v-electronics', category: 'Diode circuits', name: 'TVS diode against a 60 V load-dump surge on a 12 V vehicle rail, with the unprotected load for comparison',
    description: 'A vehicle battery rail of 13.8 V jumps to 60 V for 10 ms through 2 Ω, a load-dump surge. A 24 V TVS diode (breakdown 26.7 V) across the 100 Ω electronics clamps it at 36 V and carries about 12 A for the duration, while the unprotected copy below sees 58.8 V. It is a one-part way to keep 40 V rated converters and regulators alive.',
    tags: ['tvs', 'load dump', 'surge', 'automotive', 'protection'],
    sim: sim(0.02, 5e-6, 70) }, c => {
    const H = hand(c);
    const row = (tag, y, tvs) => {
      c.two('V' + tag, 'vpwl', [4, y], 'd', 4, { points: [[0, 13.8], [0.005, 13.8], [0.00501, 60], [0.015, 60], [0.01501, 13.8], [0.02, 13.8]] }); H.gnd('V' + tag + '.1');
      c.two('RS' + tag, 'res', [8, y], 'r', 4, { r: 2 }); H.w('V' + tag + '.0', 'RS' + tag + '.0');
      c.two('RL' + tag, 'res', [18, y], 'd', 4, { r: 100 }); H.gnd('RL' + tag + '.1'); H.w('RS' + tag + '.1', [18, y]);
      if (tvs) { c.two('TV', 'diode', [14, y + 4], 'u', 4, zen(26.7, 0.8), 'tvs'); H.gnd([14, y + 4]); H.w([12, y], [14, y]); }
      H.tp('LOAD ' + tag, [18, y]);
    };
    row('A', 6, true); row('B', 24, false);
    H.i('I tvs', 'TV');
  });

  // inrush current into a bulk capacitor with and without an NTC limiter
  def({ slug: 'ntc-inrush-current-limiter-bridge-rectifier-bulk-capacitor', category: 'Diode circuits', name: 'NTC inrush limiter in front of a bridge rectifier and a 2200 µF bulk capacitor, against a plain jumper',
    description: 'A 17 V RMS transformer feeds a bridge rectifier and a 2200 µF reservoir capacitor. Switched on at the worst moment, a plain jumper lets the empty capacitor draw a charging peak of about 86 A. A 5 Ω inrush-limiting NTC, cold at switch-on, holds the first peak to 4.2 A and then warms up and drops its resistance, which is why it is used in power supplies.',
    tags: ['inrush current', 'ntc', 'bridge rectifier', 'bulk capacitor', 'power supply'],
    sim: sim(0.04, 2e-5, 30, { simulate: { stop: 0.04, maxStep: 5e-5, uic: true } }) }, c => {
    const H = hand(c);
    const row = (tag, y, ntc) => {
      c.two('V' + tag, 'vsin', [4, y], 'd', 4, { amp: 24, freq: 50, phase: 90 });
      c.two('RS' + tag, 'res', [8, y], 'r', 4, { r: 0.2 }); H.w('V' + tag + '.0', 'RS' + tag + '.0');
      if (ntc) c.two('NT', 'ntc', [14, y], 'r', 4, { r25: 5, beta: 2800 }, 'icl'); else c.two('JP', 'jumper', [14, y], 'r', 4, {}, 'link0');
      H.w('RS' + tag + '.1', [14, y]);
      c.sym('BR' + tag, 'bridge', [24, y], 'r', {}); H.w((ntc ? 'NT' : 'JP') + '.1', [20, y], 'BR' + tag + '.ac1');
      H.w('V' + tag + '.1', [4, y + 6], [28, y + 6], [28, y], 'BR' + tag + '.ac2');
      H.gnd('BR' + tag + '.-');
      c.two('CB' + tag, 'cap', [32, y - 2], 'd', 4, { c: 2200e-6, esr: 0.05, ic: 0 }); H.gnd('CB' + tag + '.1'); H.w('BR' + tag + '.+', [24, y - 2], 'CB' + tag + '.0');
      c.two('RL' + tag, 'res', [38, y - 2], 'd', 4, { r: 100 }); H.gnd('RL' + tag + '.1'); H.w([32, y - 2], 'RL' + tag + '.0');
      H.tp('DC ' + tag, [32, y - 2]);
    };
    row('A', 10, true); row('B', 28, false);
    H.i('I ntc', 'NT'); H.i('I jumper', 'JP');
  });
}
