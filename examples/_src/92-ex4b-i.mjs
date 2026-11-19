import { hand, sim, IRLZ44N, D1N5819 } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch I: switching converters, hand-placed.
export default function (def) {
  // buck converter: Schottky freewheel diode against a synchronous low-side MOSFET
  def({ slug: 'buck-schottky-diode-vs-synchronous-rectifier-efficiency', category: 'Switching converters', name: 'Buck converter with a Schottky diode against a synchronous MOSFET: 2 A at 5 V, 94 percent against 98.5 percent',
    description: 'Two 12 V to 5 V buck converters at 100 kHz deliver about 2 A to a 2.5 Ω load. One freewheels through a Schottky diode, the other through a low-side MOSFET driven with 100 ns of dead time. The diode drops 0.44 V while it carries the current, the MOSFET only 0.02 V, so the synchronous version loses 0.16 W against 0.61 W and its efficiency is 98.5 percent against 94.0 percent, not counting the gate drive.',
    tags: ['buck', 'synchronous rectifier', 'schottky', 'efficiency', 'freewheel diode'],
    sim: sim(0.002, 5e-8, 12) }, c => {
    const H = hand(c);
    const row = (tag, y, sync) => {
      c.two('V1' + tag, 'vdc', [4, y], 'd', 4, { v: 12 }); H.gnd('V1' + tag + '.1');
      c.sym('M1' + tag, 'nmos', [10, y + 2], 'r', IRLZ44N, 'power'); H.w('V1' + tag + '.0', 'M1' + tag + '.d');
      c.two('VG1' + tag, 'vpulse', [8, y + 2], 'd', 4, { v1: 0, v2: 10, delay: 0, width: 4.3e-6, period: 10e-6, rise: 2e-8, fall: 2e-8 });
      H.w('VG1' + tag + '.1', [11, y + 6], 'M1' + tag + '.s');
      H.w('M1' + tag + '.s', [18, y + 4]);
      if (sync) {
        c.sym('M2' + tag, 'nmos', [15, y + 10], 'r', IRLZ44N, 'power'); H.w([16, y + 4], 'M2' + tag + '.d'); H.gnd('M2' + tag + '.s');
        c.two('VG2' + tag, 'vpulse', [13, y + 10], 'd', 4, { v1: 0, v2: 10, delay: 4.4e-6, width: 5.4e-6, period: 10e-6, rise: 2e-8, fall: 2e-8 }); H.gnd('VG2' + tag + '.1');
      } else { c.two('D1' + tag, 'diode', [16, y + 8], 'u', 4, D1N5819, 'schottky'); H.gnd('D1' + tag + '.0'); }
      c.two('L1' + tag, 'ind', [18, y + 4], 'r', 4, { l: 47e-6, dcr: 0.03 });
      c.two('CO' + tag, 'cap', [24, y + 4], 'd', 4, { c: 100e-6, esr: 0.03 }); H.gnd('CO' + tag + '.1'); H.w('L1' + tag + '.1', 'CO' + tag + '.0');
      c.two('RL' + tag, 'res', [28, y + 4], 'd', 4, { r: 2.5 }); H.gnd('RL' + tag + '.1'); H.w('CO' + tag + '.0', 'RL' + tag + '.0');
      H.tp('SW ' + tag, [16, y + 4]); H.tp('OUT ' + tag, [24, y + 4]); H.i('I L ' + tag, 'L1' + tag);
    };
    row('A', 4, false); row('B', 24, true);
  });

  // boost converter output ripple with an electrolytic and a ceramic output capacitor
  def({ slug: 'boost-output-ripple-electrolytic-esr-vs-ceramic-capacitor', category: 'Switching converters', name: 'Boost converter output ripple: a 100 µF electrolytic with 0.3 Ω ESR against a 22 µF ceramic',
    description: 'Two 5 V to 12 V boost converters at 100 kHz are identical except for their output capacitor. The electrolytic is five times larger but the pulses of diode current, 2.4 A at their peak, flow through its 0.3 Ω ESR, so the output carries 0.84 V of ripple. The 22 µF ceramic with 5 mΩ ESR holds it to 0.29 V, mostly the charge removed from it while the switch is on.',
    tags: ['boost', 'output ripple', 'esr', 'ceramic capacitor', 'electrolytic'],
    sim: sim(0.0015, 5e-8, 16) }, c => {
    const H = hand(c);
    const row = (tag, y, cap) => {
      c.two('V1' + tag, 'vdc', [4, y], 'd', 4, { v: 5 }); H.gnd('V1' + tag + '.1');
      c.two('L1' + tag, 'ind', [8, y], 'r', 4, { l: 22e-6, dcr: 0.03 }); H.w('V1' + tag + '.0', 'L1' + tag + '.0');
      c.sym('M1' + tag, 'nmos', [15, y + 2], 'r', IRLZ44N, 'power'); H.w('L1' + tag + '.1', 'M1' + tag + '.d'); H.gnd('M1' + tag + '.s');
      c.two('VG' + tag, 'vpulse', [13, y + 2], 'd', 4, { v1: 0, v2: 5, delay: 0, width: 5.8e-6, period: 10e-6, rise: 2e-8, fall: 2e-8 }); H.gnd('VG' + tag + '.1');
      c.two('D1' + tag, 'diode', [16, y], 'r', 4, D1N5819, 'schottky');
      c.two('CO' + tag, 'cap', [22, y], 'd', 4, cap); H.gnd('CO' + tag + '.1'); H.w('D1' + tag + '.1', 'CO' + tag + '.0');
      c.two('RL' + tag, 'res', [26, y], 'd', 4, { r: 24 }); H.gnd('RL' + tag + '.1'); H.w('CO' + tag + '.0', 'RL' + tag + '.0');
      H.tp('SW ' + tag, [16, y]); H.tp('OUT ' + tag, [22, y]); H.i('I L ' + tag, 'L1' + tag);
    };
    row('A', 5, { c: 100e-6, esr: 0.3 }); row('B', 20, { c: 22e-6, esr: 0.005 });
  });
}
