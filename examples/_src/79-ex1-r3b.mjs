import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 3b, batch B (basics, audio and others): oscillator modules, dividers.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'mems-32-khz-oscillator-watch-alarm-beeper', category: 'Basics', name: 'A watch-style alarm beeper: a 32.768 kHz MEMS oscillator, two dividers and a piezo buzzer',
    description: 'A 32.768 kHz MEMS oscillator module (the clock of every real-time clock) feeds a divider by 8, which gives the 4096 Hz tone that watch beepers use, and a second divider by 512 on that tone, which gives an 8 Hz gate. An AND gate lets the tone through only while the gate is high, so the piezo buzzer beeps 8 times a second. The module needs 2 ms after power-up before its output starts.',
    tags: ['xo', 'divider', 'mems', 'buzzer', '32.768 kHz'],
    sim: sim(0.26, 0.026, 1e-5, 4, {}) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 8, { v: 5 }, 'V5');
    c.sym('X1', 'xo', [18, 14], 'r', { freq: 32768, startup: 2e-3, tr: 20e-9, idd: 1e-6 }, 'mems');
    H.lab('V5', 'X1.vdd'); H.lab('V5', 'X1.en'); H.gnd('X1.gnd');
    c.sym('U1', 'divider', [32, 14], 'r', { n: 8 });
    c.sym('U2', 'divider', [46, 22], 'r', { n: 512 });
    c.sym('G1', 'and', [58, 15], 'r', {});
    H.w('X1.out', 'U1.in'); H.gnd('U1.gnd');
    H.w('U1.out', [38, 14]); H.w([38, 14], [38, 22], 'U2.in'); H.gnd('U2.gnd');
    H.w([38, 14], [54, 14], 'G1.in1');
    H.w('U2.out', [54, 22], [54, 16], 'G1.in2');
    c.two('RB', 'res', [61, 15], 'r', 5, { r: 100 }); H.w('G1.out', 'RB.0');
    c.two('BZ', 'buzzer', [66, 15], 'd', 4, {}); H.w('RB.1', 'BZ.0'); H.gnd('BZ.1');
    H.tp('CLK', 'X1.out'); H.tp('TONE', [40, 14]); H.tp('GATE', [52, 22]); H.tp('BEEP', 'G1.out');
  });
}
