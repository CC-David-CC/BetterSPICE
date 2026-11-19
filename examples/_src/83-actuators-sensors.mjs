import { withLay2 as withLay } from './_x2.mjs';
import { h2 } from './_ex2.mjs';

// EX2 batch 4: timer556 (dual 555), solenoid, irrx (IR receiver module) and touch (TTP223) in working circuits.
// timer556 pins (by name): dis1 thr1 ctrl1 rst1 out1 trig1 gnd trig2 out2 rst2 ctrl2 thr2 dis2 vcc.
// timer555 pins in order: gnd trig out reset ctrl thr dis vcc. irrx: out gnd vs. touch: q vss i ahlb vdd tog.
const sim = (stop, speed, dt = 1e-4, vRange = 9) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const NP = { vto: 2, kp: 5, lambda: 0.01, bodyDiode: 1 }, PP = { vto: -2, kp: 5, lambda: 0.01, bodyDiode: 1 };
// The control pins of the 556 sit between the threshold and trigger pins, so no wire can reach them without crossing the
// tie of those two. They are left open (the 2/3 supply reference is on the pin) and named with a label on the pin.
const ctrlPins = (L, id) => { const part = L.c.byId.get(id); (L.c.finalizers ||= []).push(() => { L.c.label('CTRL1', part.pins[2]); L.c.label('CTRL2', part.pins[10]); }); };

// Hand-laid 556 blocks (U1 at [40, 30]: the left pins sit at x = 36, rows 23 (dis1) to 37 (dis2)). The control pins stay open: they
// lie between the tied threshold and trigger pins, so no wire can reach them without crossing the tie.
const astableA = (c, H, r1, r2, cap) => {
  c.two('R1A', 'res', [30, 14], 'd', 4, { r: r1 }); H.lab('VCC', [30, 14]);
  c.two('R2A', 'res', [30, 18], 'd', 4, { r: r2 });
  c.two('CA', 'cap', [30, 22], 'd', 4, { c: cap }); H.gnd([30, 26]);
  H.w([30, 18], [34, 18], [34, 23], 'U1.dis1'); H.w([30, 22], [32, 22], [32, 25], 'U1.thr1'); H.w([32, 25], [32, 29], 'U1.trig1');
};
const astableB = (c, H, r1, r2, cap) => {
  c.two('CB', 'cap', [26, 29], 'd', 4, { c: cap }); H.gtop([26, 29]);
  c.two('R2B', 'res', [26, 33], 'd', 4, { r: r2 });
  c.two('R1B', 'res', [26, 37], 'd', 4, { r: r1 }); H.lab('VCC', [26, 41]);
  H.w([26, 33], [30, 33]); H.w([30, 31], [30, 35]); H.w([30, 31], 'U1.trig2'); H.w([30, 35], 'U1.thr2'); H.w([26, 37], 'U1.dis2');
};
const commonPins = (c, H, both = false) => { H.lab('CTRL1', 'U1.ctrl1'); H.lab('CTRL2', 'U1.ctrl2'); H.lab('VCC', 'U1.rst1'); H.lab('VCC', 'U1.vcc'); if (both) H.lab('VCC', 'U1.rst2'); H.down('U1.gnd'); };
const speakerOut = (c, H) => {
  H.w('U1.out2', [48, 31]); c.two('CO', 'cap', [48, 31], 'r', 6, { c: 10e-6 }); c.two('RS', 'res', [54, 31], 'r', 4, { r: 47 });
  c.two('LS', 'speaker', [58, 31], 'd', 6, {}); H.gnd([58, 37]);
};
// The 38 kHz IR transmitter: 555 astable keyed by DATA on its reset pin, NPN driver and IR LED (555 at [30, 22]).
const irTx = (c, H) => {
  c.two('C1', 'cap', [18, 14], 'd', 4, { c: 1e-9 }); H.gtop([18, 14]);
  c.two('R2', 'res', [18, 18], 'd', 4, { r: 14000 }); c.two('R1', 'res', [18, 22], 'd', 4, { r: 10000 }); H.lab('VCC', [18, 26]);
  c.sym('U1', 'timer555', [30, 22], 'r', {});
  H.w([18, 18], [24, 18], [24, 22]); H.w([24, 20], 'U1.trig'); H.w([24, 22], 'U1.thr'); H.w([18, 22], [20, 22], [20, 24], 'U1.dis');
  H.w([20, 10], [29, 10], 'U1.reset'); H.lab('VCC', 'U1.vcc'); H.lab('GND', 'U1.gnd');
  c.two('CC', 'cap', [31, 28], 'd', 4, { c: 10e-9 }); H.gnd([31, 32]);
  c.two('RB', 'res', [36, 22], 'r', 4, { r: 1000 }); H.w('U1.out', [36, 22]);
  c.sym('Q1', 'npn', [42, 22], 'r', {});
  c.two('RL', 'res', [43, 10], 'd', 4, { r: 100 }); H.lab('VCC', [43, 10]);
  c.two('D1', 'led', [43, 14], 'd', 4, { color: 'ir' }); H.w([43, 18], 'Q1.c'); H.down('Q1.e');
};

export default function (def0) {
  const def = withLay(def0);

  def0({ slug: 'intermittent-beeper-556-gated-tone', category: 'Hobby circuits', name: 'Beep-beep alarm: a slow 556 half gates the tone of the other half',
    description: 'A 556 holds two independent 555 timers in one 14-pin package. The first half is a slow astable (about 1 Hz) and its output is wired to the RESET pin of the second half, a 1.4 kHz astable that only runs while RESET is high. The speaker therefore gets bursts of tone, an intermittent alarm. The control pins of both halves are left open.',
    sim: sim(2.5, 0.25, 2e-5) }, c => {
    const H = h2(c);
    H.rail('V9', 4, 14, 9);
    c.sym('U1', 'timer556', [40, 30], 'r', {});
    astableA(c, H, 10000, 68000, 10e-6);
    astableB(c, H, 2200, 10000, 47e-9);
    commonPins(c, H);
    H.w('U1.out1', [46, 29], [46, 17], [40, 17], 'U1.rst2');
    H.lamp('D1', [46, 24], 'green');
    speakerOut(c, H);
    H.pr('GATE', [46, 20]); H.pr('AUD', [46, 31]);
  });

  def0({ slug: 'beep-on-press-556-one-shot-gates-astable', category: 'Hobby circuits', name: 'Beep on press: one 556 half times the burst, the other makes the tone',
    description: 'A push of the button triggers the first timer as a one-shot: its output goes high for 1.1 R C, here 110 ms with 10 kΩ and 10 µF. That output is wired to the RESET pin of the second timer, an astable at about 1.9 kHz, so the second half only runs while the one-shot is high. The result is one 110 ms beep for each press, whatever the length of the press.',
    sim: sim(0.35, 0.035, 2e-5) }, c => {
    const H = h2(c);
    H.rail('V9', 4, 14, 9);
    H.pw('VB', 12, 8, 'TRIG', [[0, 9], [0.05, 9], [0.0501, 0], [0.06, 0], [0.0601, 9], [0.35, 9]]);
    c.sym('U1', 'timer556', [40, 30], 'r', {});
    c.two('RT', 'res', [30, 18], 'd', 4, { r: 10000 }); H.lab('VCC', [30, 18]);
    c.two('CT', 'cap', [30, 22], 'd', 4, { c: 10e-6 }); H.gnd([30, 26]);
    H.w([30, 22], [34, 22], [34, 25]); c.wire([34, 23], [36, 23]); c.wire([34, 25], [36, 25]);
    H.stub('U1.trig1', 'TRIG');
    astableB(c, H, 1000, 3300, 100e-9);
    commonPins(c, H);
    H.w('U1.out1', [46, 29], [46, 17], [40, 17], 'U1.rst2');
    H.lamp('D1', [46, 24], 'green');
    speakerOut(c, H);
    H.pr('TRIG', [34, 29]); H.pr('GATE', [46, 20]); H.pr('AUD', [46, 31]);
  });

  def0({ slug: 'sequential-two-stage-timer-556', category: 'Hobby circuits', name: 'Sequential timer: the end of the first one-shot starts the second',
    description: 'Both halves of a 556 run as one-shots. A press starts the first for 1.1 R C = 52 ms (47 kΩ, 1 µF) and lights the green lamp. When its output falls, a 10 nF capacitor passes the falling edge to the trigger of the second half as a short negative pulse, which starts the second one-shot for 30 ms (27 kΩ, 1 µF) and lights the red lamp. One press gives the two lamps in sequence, as in a machine that clamps and then drills.',
    sim: sim(0.15, 0.015, 5e-5) }, c => {
    const H = h2(c);
    H.rail('V9', 4, 14, 9);
    H.pw('VB', 12, 8, 'TRIG', [[0, 9], [0.01, 9], [0.0101, 0], [0.012, 0], [0.0121, 9], [0.15, 9]]);
    c.sym('U1', 'timer556', [40, 30], 'r', {});
    c.two('R1', 'res', [26, 18], 'd', 4, { r: 47000 }); H.lab('VCC', [26, 18]);
    c.two('C1', 'cap', [26, 22], 'd', 4, { c: 1e-6 }); H.gnd([26, 26]);
    H.w([26, 22], [34, 22], [34, 25]); c.wire([34, 23], [36, 23]); c.wire([34, 25], [36, 25]);
    H.stub('U1.trig1', 'TRIG');
    c.two('CD', 'cap', [32, 15], 'l', 4, { c: 10e-9 });
    H.w('U1.out1', [46, 29], [46, 15], [32, 15]);
    H.w([28, 15], [16, 15], [16, 31], 'U1.trig2');
    c.two('RD', 'res', [16, 27], 'l', 4, { r: 10000 }); H.lab('VCC', [12, 27]);
    c.two('R2', 'res', [26, 34], 'd', 4, { r: 27000 }); H.lab('VCC', [26, 34]);
    c.two('C2', 'cap', [26, 38], 'd', 4, { c: 1e-6 }); H.gnd([26, 42]);
    H.w([26, 38], [34, 38], [34, 35]); c.wire([34, 35], [36, 35]); c.wire([34, 37], [36, 37]);
    commonPins(c, H, true);
    H.lamp('D1', [46, 24], 'green'); H.lamp('D2', 'U1.out2', 'red');
    H.pr('TRIG', [34, 29]); H.pr('OUT1', [46, 20]); H.pr('TR2', [16, 20]); H.pr('OUT2', [45, 31]);
  });

  def({ slug: 'solenoid-low-side-switch-flyback', category: 'Electromechanical', name: 'Pull solenoid on a low-side MOSFET with a flyback diode',
    description: 'A 12 V pull solenoid (24 ohm coil) is switched to ground by an N-channel MOSFET driven from 5 V logic. The current rises fast to 0.35 A in the first millisecond, then more slowly while the plunger travels in, because the coil inductance rises as the plunger enters, and settles at its final 0.5 A. When the gate turns off, the flyback diode across the coil carries the current and clamps the drain at about one diode drop above the supply.',
    sim: sim(0.15, 0.015, 5e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.vpu('VG', 9, 4, 'G', { v1: 0, v2: 5, delay: 5e-3, width: 70e-3, period: 0.5, rise: 1e-6, fall: 1e-6 });
    L.two('L1', 'solenoid', [30, 8], 'd', 6, { v_rated: 12, r: 24 }, 'pull', ['V12', 'DRAIN']);
    L.two('D1', 'diode', [38, 8], 'd', 6, {}, 'rectifier', ['DRAIN', 'V12']);
    L.sym('Q1', 'nmos', [34, 22], 'r', NP, 'power', ['DRAIN', 'G', 'GND']);
    probes(L, 'G', 'DRAIN');
    L.probeI('I coil', 'L1');
  });

  def({ slug: 'solenoid-valve-peak-and-hold', category: 'Electromechanical', name: 'Valve solenoid with peak and hold drive from an AND and an OR gate',
    description: 'A valve solenoid needs the full voltage only to pull the plunger in; afterwards a fraction of the current holds it and the rest is heat. The command goes through an AND gate with an OR gate behind it: for the first 30 ms the OR passes a steady high from the peak timer, afterwards it passes a 1 kHz, 40 percent PWM wave. The coil current is 0.5 A for the pull-in and about 0.18 A average during the hold, a little above the 0.15 A drop-out current of the coil.',
    sim: sim(0.15, 0.015, 5e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.vpl('VC', 9, 4, 'CMD', [[0, 0], [5e-3, 0], [5.001e-3, 5], [0.12, 5], [0.12001, 0], [0.15, 0]]);
    L.vpl('VP', 15, 4, 'PEAK', [[0, 0], [5e-3, 0], [5.001e-3, 5], [35e-3, 5], [35.001e-3, 0], [0.15, 0]]);
    L.two('VW', 'vsquare', [21, 4], 'd', 4, { vlo: 0, vhi: 5, freq: 1000, duty: 0.4 }, undefined, ['PWM', 'GND']);
    L.sym('U1', 'or', [28, 16], 'r', {}, undefined, ['PEAK', 'PWM', 'DRIVE']);
    L.sym('U2', 'and', [40, 18], 'r', {}, undefined, ['CMD', 'DRIVE', 'G']);
    L.two('L1', 'solenoid', [58, 8], 'd', 6, { v_rated: 12, r: 24 }, 'valve', ['V12', 'DRAIN']);
    L.two('D1', 'diode', [64, 8], 'd', 6, {}, 'rectifier', ['DRAIN', 'V12']);
    L.sym('Q1', 'nmos', [60, 24], 'r', NP, 'power', ['DRAIN', 'G', 'GND']);
    probes(L, 'CMD', 'G', 'DRAIN');
    L.probeI('I coil', 'L1');
  });

  def({ slug: 'door-strike-555-one-shot-timer', category: 'Hobby circuits', name: 'Door strike released for 1.1 s by a 555 one-shot',
    description: 'An electric door strike is a lock solenoid. A press of the button triggers a 555 one-shot whose output stays high for 1.1 R C = 1.1 s (100 kΩ, 10 µF) and turns on a MOSFET that powers the strike from 12 V. After that the strike falls back and the door locks again, whether or not the button is still held. A flyback diode protects the MOSFET.',
    sim: sim(2.5, 0.25, 2e-4, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'VCC');
    L.vpl('VB', 9, 4, 'TRIG', [[0, 12], [0.2, 12], [0.2001, 0], [0.21, 0], [0.2101, 12], [2.5, 12]]);
    L.sym('U1', 'timer555', [32, 22], 'r', {}, undefined, ['GND', 'TRIG', 'OUT', 'VCC', 'CV', 'TC', 'TC', 'VCC']);
    L.two('RT', 'res', [16, 12], 'd', 4, { r: 100000 }, undefined, ['VCC', 'TC']);
    L.two('CT', 'cap', [16, 22], 'd', 4, { c: 10e-6 }, undefined, ['TC', 'GND']);
    L.two('CC', 'cap', [40, 32], 'd', 4, { c: 10e-9 }, undefined, ['CV', 'GND']);
    L.two('RG', 'res', [42, 22], 'r', 4, { r: 1000 }, undefined, ['OUT', 'G']);
    L.two('L1', 'solenoid', [60, 8], 'd', 6, { v_rated: 12, r: 24 }, 'lock', ['VCC', 'DRAIN']);
    L.two('D1', 'diode', [66, 8], 'd', 6, {}, 'rectifier', ['DRAIN', 'VCC']);
    L.sym('Q1', 'nmos', [62, 24], 'r', NP, 'power', ['DRAIN', 'G', 'GND']);
    probes(L, 'TRIG', 'OUT', 'DRAIN');
    L.probeI('I strike', 'L1');
  });

  def0({ slug: 'ir-remote-nec-receiver-indicator', category: 'Interface', name: 'IR receiver module turns the 38 kHz carrier of an NEC remote into pulses',
    description: 'A TSOP-type IR receiver module has a band-pass filter, a demodulator and an open-collector output. Its output is high while no 38 kHz carrier is present and low while one is, so the bursts of a remote control come out as clean pulses. Here the module replays an NEC frame (a 9 ms burst, a 4.5 ms gap and 32 bit slots, starting at 10 ms) and a LED from the supply to the output flickers with it.',
    sim: { dt: 5e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.09, maxStep: 1e-5 } } }, c => {
    const H = h2(c);
    H.rail('V5', 4, 14);
    c.sym('U1', 'irrx', [30, 14], 'r', { code: 16717031 });
    H.up('U1.vs', 2, 'VCC'); H.down('U1.gnd');
    c.two('C1', 'cap', [24, 10], 'd', 4, { c: 100e-9 }); H.lab('VCC', [24, 10]); H.gnd([24, 14]);
    c.two('D1', 'led', [44, 14], 'l', 4, { color: 'green' });
    c.two('R1', 'res', [44, 14], 'r', 3, { r: 330 }); H.lab('VCC', [47, 14]);
    H.w('U1.out', [40, 14]);
    H.pr('OUT', [37, 14]);
  });

  def({ slug: 'ir-burst-counter-nec-frame', category: 'Interface', name: 'Counting the bursts of an NEC remote frame with a 4-bit counter',
    description: 'An NEC frame is one leader burst, 32 data bursts and a final burst: 34 bursts in all. The IR receiver module turns each into a low pulse and an inverter and a 4-bit counter count them, one count per burst. The counter wraps every 16, so after the whole frame it reads 34 mod 16 = 2. A decoder would instead measure the gaps between the bursts, but the count already tells a complete frame from a stray flash.',
    sim: { dt: 5e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.09, maxStep: 1e-5 } } }, L => {
    L.vdc('V5', 3, 4, 5, 'VCC');
    L.sym('U1', 'irrx', [28, 14], 'r', { code: 16717031 }, undefined, ['OUT', 'GND', 'VCC']);
    L.two('C1', 'cap', [20, 8], 'd', 4, { c: 100e-9 }, undefined, ['VCC', 'GND']);
    L.sym('U2', 'not', [40, 14], 'r', {}, undefined, ['OUT', 'BURST']);
    L.sym('U3', 'counter4', [54, 18], 'r', {}, undefined, ['BURST', 'Q0', 'Q1', 'Q2', 'Q3']);
    L.ledh('D0', 62, 12, 'Q0', 'red'); L.ledh('D1', 62, 16, 'Q1', 'yellow'); L.ledh('D2', 62, 20, 'Q2', 'green'); L.ledh('D3', 62, 24, 'Q3', 'blue');
    probes(L, 'OUT', 'BURST', 'Q0', 'Q1', 'Q2', 'Q3');
  });

  def({ slug: 'ir-receiver-3v3-level-shifter-5v-lamp', category: 'Interface', name: 'A 3.3 V IR receiver module feeding a 5 V indicator through a level shifter',
    description: 'The receiver module runs from 3.3 V, so its open-collector output only swings to 3.3 V. A one-bit level translator moves the signal to the 5 V rail of the indicator side: its A side is on 3.3 V, its B side on 5 V and DIR is tied high so data flows from A to B. The green lamp on the 5 V side lights through a resistor to 5 V while the remote carrier is received.',
    sim: { dt: 5e-6, speed: 5e-3, vRange: 5, simulate: { stop: 0.09, maxStep: 1e-5 } } }, L => {
    L.vdc('V3', 3, 4, 3.3, 'V33'); L.vdc('V5', 9, 4, 5, 'V50');
    L.sym('U1', 'irrx', [28, 14], 'r', { code: 16717031 }, undefined, ['OUT', 'GND', 'V33']);
    L.sym('U2', 'lvlshift', [44, 14], 'r', {}, '1t45', { vcca: 'V33', gnd: 'GND', a: 'OUT', b: 'OUT5', dir: 'V33', vccb: 'V50' });
    L.two('C1', 'cap', [20, 8], 'd', 4, { c: 100e-9 }, undefined, ['V33', 'GND']);
    L.two('RL', 'res', [56, 8], 'r', 4, { r: 330 }, undefined, ['V50', 'LA']);
    L.two('D1', 'led', [60, 12], 'd', 4, { color: 'green' }, undefined, ['LA', 'OUT5']);
    probes(L, 'OUT', 'OUT5');
  });


  def0({ slug: 'ir-link-555-38khz-transmitter-receiver', category: 'Interface', name: 'IR link: a 555 keys an IR LED at 38 kHz and the receiver module answers',
    description: 'The transmitter is a 555 astable at 38 kHz (10 kΩ, 14 kΩ and 1 nF) whose RESET pin is the data input: the carrier only runs while DATA is high. An NPN transistor drives the IR LED with a 100 ohm resistor. The receiver module is linked to that LED, so its output goes low whenever enough 38 kHz light arrives, and the short bursts of the data line come out inverted.',
    sim: { dt: 2e-7, speed: 3e-4, vRange: 5, simulate: { stop: 3e-3, maxStep: 5e-7 } } }, c => {
    const H = h2(c);
    H.rail('V5', 4, 14);
    H.pw('VD', 20, 10, 'DATA', [[0, 0], [4e-4, 0], [4.001e-4, 5], [1e-3, 5], [1.001e-3, 0], [1.6e-3, 0], [1.6001e-3, 5], [2.2e-3, 5], [2.2001e-3, 0], [3e-3, 0]]);
    irTx(c, H);
    c.sym('U2', 'irrx', [62, 22], 'r', { link: 'D1' });
    H.up('U2.vs', 2, 'VCC'); H.down('U2.gnd');
    c.two('D2', 'led', [76, 22], 'l', 4, { color: 'green' });
    c.two('R3', 'res', [76, 22], 'r', 3, { r: 330 }); H.lab('VCC', [79, 22]);
    H.w('U2.out', [72, 22]);
    H.pr('DATA', [24, 10]); H.pr('CLK', [36, 22]); H.pr('OUT', [69, 22]); c.i('I led', 'D1');
  });

  def0({ slug: 'ir-remote-toggle-lamp-tff', category: 'Interface', name: 'IR toggle switch: each remote burst flips a lamp through a T flip-flop',
    description: 'One press of a remote key sends one burst of the 38 kHz carrier. The receiver module turns it into a low pulse on OUT, and a toggle flip-flop clocked by the rising edge at the end of the pulse flips its output, so the first press lights the lamp and the second switches it off. The 555 transmitter and IR LED are drawn on the same sheet and the module is linked to the LED.',
    sim: { dt: 2e-7, speed: 1e-3, vRange: 5, simulate: { stop: 6e-3, maxStep: 5e-7 } } }, c => {
    const H = h2(c);
    H.rail('V5', 4, 14);
    H.pw('VD', 20, 10, 'DATA', [[0, 0], [1e-3, 0], [1.001e-3, 5], [1.6e-3, 5], [1.601e-3, 0], [3.5e-3, 0], [3.501e-3, 5], [4.1e-3, 5], [4.101e-3, 0], [6e-3, 0]]);
    irTx(c, H);
    c.sym('U2', 'irrx', [62, 22], 'r', { link: 'D1' });
    H.up('U2.vs', 2, 'VCC'); H.down('U2.gnd');
    c.sym('U3', 'tff', [82, 22], 'r', {});
    H.w('U2.out', [70, 22], [70, 23], 'U3.clk');
    H.vcc('U3.t'); H.up('U3.s', 2, 'GND'); H.down('U3.r');
    H.lamp('D2', 'U3.q', 'yellow', -3); H.lamp('D3', 'U3.qn', 'red', 3);
    H.pr('DATA', [24, 10]); H.pr('OUT', [70, 22]); H.pr('LAMP', 'U3.q');
  });

  def({ slug: 'touch-lamp-ttp223-direct-mode', category: 'Interface', name: 'Touch switch with a TTP223: the output follows the finger',
    description: 'The TTP223 is a one-key capacitive touch controller: it senses a finger on its pad pin and drives Q. With the TOG pin low it works in direct mode and Q is high only while the pad is touched (the chip takes 60 ms to answer in the live view), and AHLB low makes the output active high. A resistor and an LED on Q show the state. The pad is drawn as a 5 pF capacitor to ground. The sheet is drawn with the pad touched.',
    sim: sim(0.15, 0.015, 1e-4, 3.3) }, L => {
    L.vdc('V3', 3, 4, 3.3, 'VCC');
    L.sym('U1', 'touch', [30, 16], 'r', { touch: 1 }, undefined, ['Q', 'GND', 'PAD', 'GND', 'VCC', 'GND']);
    L.two('CP', 'cap', [18, 14], 'd', 4, { c: 5e-12 }, undefined, ['PAD', 'GND']);
    L.two('RP', 'res', [22, 14], 'd', 4, { r: 10e6 }, undefined, ['PAD', 'GND']);
    L.two('C1', 'cap', [26, 6], 'd', 4, { c: 100e-9 }, undefined, ['VCC', 'GND']);
    L.ledh('D1', 40, 16, 'Q', 'green', 330);
    probes(L, 'Q');
  });

  def({ slug: 'touch-lamp-ttp223-npn-driver', category: 'Interface', name: 'Touch lamp: a TTP223 drives a 12 V lamp through an NPN transistor',
    description: 'The TTP223 can only drive a few milliamps, so a 12 V, 6 W lamp (0.5 A) needs a transistor. Q drives the base of an NPN through a 220 ohm resistor: with the pad touched Q is high, the transistor saturates and the lamp lights. The sheet is drawn with the pad touched.',
    sim: sim(0.3, 0.03, 2e-4, 12) }, L => {
    L.vdc('V3', 3, 4, 3.3, 'VCC'); L.vdc('V12', 9, 4, 12, 'V12');
    L.sym('U1', 'touch', [30, 16], 'r', { touch: 1 }, undefined, ['Q', 'GND', 'PAD', 'GND', 'VCC', 'GND']);
    L.two('CP', 'cap', [18, 14], 'd', 4, { c: 5e-12 }, undefined, ['PAD', 'GND']);
    L.two('RP', 'res', [22, 14], 'd', 4, { r: 10e6 }, undefined, ['PAD', 'GND']);
    L.two('C1', 'cap', [26, 6], 'd', 4, { c: 100e-9 }, undefined, ['VCC', 'GND']);
    L.two('RB', 'res', [40, 16], 'r', 4, { r: 220 }, undefined, ['Q', 'B']);
    L.sym('Q1', 'npn', [50, 18], 'r', {}, undefined, ['C', 'B', 'GND']);
    L.two('LA', 'lamp', [54, 6], 'd', 6, { v_rated: 12, p_rated: 6 }, undefined, ['V12', 'C']);
    probes(L, 'Q', 'C');
    L.probeI('I lamp', 'LA');
  });

  def({ slug: 'touch-high-side-pmos-active-low', category: 'Interface', name: 'Touch-controlled load switch: active-low TTP223 output turns on a PMOS',
    description: 'With AHLB tied to the supply the TTP223 output is active low: Q is high while nobody touches the pad and falls when it is touched. That is exactly what a P-channel MOSFET in the high side of the supply wants, so Q drives its gate directly from the same 5 V rail. With the pad touched the PMOS is on and a 100 ohm load gets the full 5 V (4.997 V); without a touch the gate sits at 5 V and the load sees nothing.',
    sim: sim(0.15, 0.015, 1e-4, 5) }, L => {
    L.vdc('V5', 3, 4, 5, 'VCC');
    L.sym('U1', 'touch', [30, 16], 'r', { touch: 1 }, undefined, ['Q', 'GND', 'PAD', 'VCC', 'VCC', 'GND']);
    L.two('CP', 'cap', [18, 14], 'd', 4, { c: 5e-12 }, undefined, ['PAD', 'GND']);
    L.two('RP', 'res', [22, 14], 'd', 4, { r: 10e6 }, undefined, ['PAD', 'GND']);
    L.sym('M1', 'pmos', [50, 16], 'mx', PP, 'power', ['LOAD', 'Q', 'VCC']);
    L.two('RL', 'res', [58, 20], 'd', 4, { r: 100 }, undefined, ['LOAD', 'GND']);
    probes(L, 'Q', 'LOAD');
  });
}
