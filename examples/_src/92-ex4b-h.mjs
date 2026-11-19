import { hand, sim, D1N5819 } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch H: charge pumps, hand-placed.
const clk = (f, shift = 0) => ({ v1: 0, v2: 5, delay: shift ? 0.5 / f + 1e-8 : 1e-8, width: 0.5 / f - 2e-8, period: 1 / f, rise: 1e-8, fall: 1e-8 });

export default function (def) {
  // the same doubler at two clock frequencies: the output resistance is 1 / (f C)
  def({ slug: 'voltage-doubler-charge-pump-clock-frequency-output-resistance', category: 'Charge pumps', name: 'Diode voltage doubler at 100 kHz and 25 kHz: the output resistance of a charge pump falls with clock frequency',
    description: 'A 5 V supply, two 1N5819 Schottky diodes and two 100 nF capacitors make a voltage doubler driven by a 5 V clock. With a 1 kΩ load the output settles at 8.8 V when the clock runs at 100 kHz and at 6.9 V at 25 kHz, because the pump moves less charge per second. The voltage lost from the ideal 10 V corresponds to an output resistance of 140 Ω against 460 Ω, which is about 1 / (f × C) plus the diodes.',
    tags: ['charge pump', 'voltage doubler', 'output resistance', 'clock frequency'],
    sim: sim(0.0012, 2e-8, 10) }, c => {
    const H = hand(c);
    const row = (tag, y, f) => {
      c.two('V5' + tag, 'vdc', [4, y], 'd', 4, { v: 5 }); H.gnd('V5' + tag + '.1');
      c.two('D1' + tag, 'diode', [8, y], 'r', 4, D1N5819, 'schottky'); H.w('V5' + tag + '.0', 'D1' + tag + '.0');
      c.two('CP' + tag, 'cap', [14, y], 'u', 4, { c: 100e-9 }); H.w('D1' + tag + '.1', [14, y]);
      c.two('VC' + tag, 'vpulse', [18, y - 8], 'd', 4, clk(f)); H.gnd('VC' + tag + '.1'); H.w('CP' + tag + '.1', [14, y - 8], 'VC' + tag + '.0');
      c.two('D2' + tag, 'diode', [14, y], 'r', 4, D1N5819, 'schottky');
      c.two('CO' + tag, 'cap', [18, y], 'd', 4, { c: 100e-9 }); H.gnd('CO' + tag + '.1');
      c.two('RL' + tag, 'res', [22, y], 'd', 4, { r: 1000 }); H.gnd('RL' + tag + '.1'); H.w('D2' + tag + '.1', 'RL' + tag + '.0');
      H.tp('OUT ' + tag, [18, y]); H.tp('PUMP ' + tag, [14, y]);
    };
    row('A', 12, 100e3); row('B', 32, 25e3);
  });

  // two-stage Dickson charge pump, a voltage tripler with antiphase clocks
  def({ slug: 'dickson-charge-pump-voltage-tripler-antiphase-clocks', category: 'Charge pumps', name: 'Dickson charge pump with three diodes and two antiphase clocks: 5 V in, 13.9 V out',
    description: 'Three 1N5819 diodes and two 470 nF pump capacitors, driven by 5 V clocks in antiphase, add two clock swings to the supply. Each pump node moves by 5 V on its own phase and the diodes pass the charge on to the next node, so the output reaches 13.9 V from a 5 V supply with a 1 kΩ load, 14 mA, and carries only about 0.2 V of ripple at 100 kHz.',
    tags: ['charge pump', 'dickson', 'voltage tripler', 'antiphase clock'],
    sim: sim(0.0016, 2e-8, 14) }, c => {
    const H = hand(c);
    c.two('V5', 'vdc', [4, 10], 'd', 4, { v: 5 }); H.gnd('V5.1');
    c.two('D1', 'diode', [8, 10], 'r', 4, D1N5819, 'schottky'); H.w('V5.0', 'D1.0');
    c.two('C1', 'cap', [14, 10], 'u', 4, { c: 470e-9 }); H.w('D1.1', [14, 10]);
    c.two('VC1', 'vpulse', [18, 2], 'd', 4, clk(100e3)); H.gnd('VC1.1'); H.w('C1.1', [14, 2], 'VC1.0');
    c.two('D2', 'diode', [14, 10], 'r', 4, D1N5819, 'schottky');
    c.two('C2', 'cap', [18, 10], 'd', 4, { c: 470e-9 }); H.w('D2.1', [18, 10]);
    c.two('VC2', 'vpulse', [26, 18], 'd', 4, clk(100e3, 1)); H.gnd('VC2.1'); H.w('C2.1', [18, 18], 'VC2.0');
    c.two('D3', 'diode', [18, 10], 'r', 4, D1N5819, 'schottky');
    c.two('CO', 'cap', [22, 10], 'd', 4, { c: 470e-9 }); H.gnd('CO.1'); H.w('D3.1', 'CO.0');
    c.two('RL', 'res', [26, 10], 'd', 4, { r: 1000 }); H.gnd('RL.1'); H.w('CO.0', 'RL.0');
    H.tp('OUT', [22, 10]); H.tp('NODE A', [14, 10]); H.tp('NODE B', [18, 10]);
  });
}
