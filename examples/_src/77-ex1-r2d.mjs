import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 2, batch D: dual-gang potentiometers, ceramic resonators, resistor networks, off-line switcher IC. Hand-placed.
// pot_dual pins a1 b1 w1 a2 b2 w2 (position pos counts from the a end); resonator 2pin a b, 3pin in gnd out; rnet iso4 a1 b1 .. a4 b4, bus4 com r1 .. r4, bus8 com r1 .. r8.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'pot-dual-log-stereo-volume-control', category: 'Audio', name: 'Stereo volume control with a dual-gang logarithmic potentiometer',
    description: 'A stereo volume control must change the left and the right channel by the same amount. A dual-gang potentiometer does that with one shaft: both wipers move together. The logarithmic (audio) taper makes the level follow the way the ear hears loudness, so the middle of the control gives about one sixth of the level, not one half. The left channel is a 1 kHz tone of 1 V amplitude, the right channel a 1.5 kHz tone of 0.5 V, each into 10 kΩ, and the control is at the middle.',
    tags: ['pot_dual', 'volume', 'stereo', 'log taper'],
    sim: sim(5e-3, 5e-4, 5e-6, 2) }, c => {
    const H = hand(c);
    c.two('VL', 'vsin', [6, 10], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('VL.1');
    c.two('VR', 'vsin', [6, 22], 'd', 4, { amp: 0.5, freq: 1500 }); H.gnd('VR.1');
    c.sym('P1', 'pot_dual', [28, 16], 'ml', { r: 10000, pos: 0.5 }, 'log');
    H.w('VL.0', [6, 8], [24, 8], [24, 15], 'P1.b1'); H.w('VR.0', [6, 20], [24, 20], [24, 19], 'P1.b2');
    H.w('P1.a1', [33, 15]); H.gnd([33, 15]); H.w('P1.a2', [33, 19]); H.gnd([33, 19]);
    c.two('RL1', 'res', [42, 11], 'd', 4, { r: 10000 }); H.w('P1.w1', [28, 11], 'RL1.0'); H.gnd('RL1.1');
    c.two('RL2', 'res', [42, 21], 'd', 4, { r: 10000 }); H.w('P1.w2', [28, 21], [42, 21]); H.gnd('RL2.1');
    H.pr('LIN', [20, 8]); H.pr('RIN', [20, 20]); H.tp('LOUT', [34, 11]); H.tp('ROUT', [38, 21]);
  });

  def({ slug: 'pot-dual-sallen-key-tunable-low-pass', category: 'Filters', name: 'Tunable Sallen-Key low-pass filter with a dual-gang potentiometer as its two resistors',
    description: 'A second-order Sallen-Key low-pass filter needs two equal resistors. Here the two gangs of one dual potentiometer, used as variable resistors of 20 kΩ × position, are those resistors, so one shaft moves the cutoff frequency and keeps the filter shape. With 20 nF and 10 nF the capacitor ratio of 2 gives a Butterworth response (Q = 0.707). At the middle position, 10 kΩ each, the cutoff is 1.1 kHz and at one quarter it is 2.2 kHz.',
    tags: ['pot_dual', 'sallen-key', 'low-pass', 'tunable filter'],
    sim: sim(2e-3, 2e-4, 1e-6, 2, { ac: { source: 'V1', fStart: 20, fStop: 20000, ppd: 20 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [6, 10], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('V1.1');
    c.sym('P1', 'pot_dual', [28, 16], 'r', { r: 20000, pos: 0.5 }, 'lin');
    H.w('V1.0', [6, 8], [24, 8], [24, 15], 'P1.a1');
    H.w('P1.b1', [30, 13], 'P1.w1'); H.w('P1.w1', [28, 11], [38, 11]); H.lab('N1', [38, 11]);
    H.lab('N1', 'P1.a2');
    H.w('P1.w2', [28, 21], [30, 21], 'P1.b2'); H.w([30, 21], [40, 21], [40, 18], [41, 18]);
    c.two('C1', 'cap', [38, 11], 'r', 4, { c: 20e-9 });
    c.two('C2', 'cap', [36, 21], 'd', 4, { c: 10e-9 }); H.gnd('C2.1');
    c.sym('U1', 'opamp', [44, 17], 'r', {}, '3pin');
    H.w('U1.out', [50, 17], [50, 11], [42, 11]); H.w([50, 13], [39, 13], [39, 16], 'U1.in-');
    H.tp('N2', [34, 21]); H.tp('VOUT', [50, 15]);
  });

  def({ slug: 'pot-dual-pan-control-mono-to-stereo', category: 'Audio', name: 'Pan control that places a mono signal between the left and right channels',
    description: 'A pan pot moves a mono source from the left speaker to the right one. The two gangs of a dual potentiometer are wired in opposite directions: the first gang feeds the left channel with the signal from its a end, the second feeds the right channel from its b end. When the wipers move together, one channel rises as the other falls. The 1 V, 1 kHz source is at the middle position: each channel gets half of the signal.',
    tags: ['pot_dual', 'pan', 'stereo', 'mono'],
    sim: sim(5e-3, 5e-4, 5e-6, 2) }, c => {
    const H = hand(c);
    c.two('VM', 'vsin', [6, 12], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('VM.1');
    c.sym('P1', 'pot_dual', [28, 16], 'r', { r: 10000, pos: 0.5 }, 'lin');
    H.w('VM.0', [6, 10], [24, 10], [24, 15], 'P1.a1'); H.w([6, 10], [4, 10], [4, 28], [46, 28], [46, 19], 'P1.b2');
    H.w('P1.b1', [33, 15]); H.gnd([33, 15]); H.w('P1.a2', [23, 19]); H.gnd([23, 19]);
    c.two('RL1', 'res', [42, 11], 'd', 4, { r: 10000 }); H.w('P1.w1', [28, 11], 'RL1.0'); H.gnd('RL1.1');
    c.two('RL2', 'res', [42, 21], 'd', 4, { r: 10000 }); H.w('P1.w2', [28, 21], [42, 21]); H.gnd('RL2.1');
    H.tp('LEFT', [34, 11]); H.tp('RIGHT', [38, 21]); H.pr('MONO', [14, 10]);
  });

  def({ slug: 'ceramic-resonator-8mhz-impedance-sweep-series-parallel', category: 'RF', name: 'Impedance of an 8 MHz ceramic resonator: a series resonance and a parallel resonance',
    description: 'A ceramic resonator has two resonances close together: the series resonance, where its impedance is smallest (only the motional resistance of 10 Ω), and a little above it the parallel resonance, where it is largest. A 100 Ω resistor in series with the resonator turns its impedance into a voltage divider that the AC sweep can show: the output dips by 17 dB at the series resonance, 7.72 MHz, and is back to 0 dB at the parallel resonance, 8.16 MHz. An oscillator circuit works at a frequency between the two, which is why the 8 MHz of the part lies between them.',
    tags: ['resonator', 'ceramic resonator', 'impedance', 'ac sweep'],
    sim: sim(1e-5, 1e-6, 1e-8, 2, { ac: { source: 'V1', fStart: 7.5e6, fStop: 8.5e6, ppd: 400 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [6, 10], 'd', 4, { amp: 1, freq: 8e6 }); H.gnd('V1.1');
    c.two('R1', 'res', [12, 10], 'r', 4, { r: 100 }); H.w('V1.0', 'R1.0');
    c.sym('X1', 'resonator', [24, 12], 'r', { freq: 8e6, rm: 10, c0: 20e-12, cm: 2e-12 }, '2pin');
    H.w('R1.1', [22, 10], [22, 12], 'X1.a'); H.gnd('X1.b');
    H.tp('IN', [9, 10]); H.tp('A', [20, 10]);
    H.i('I res', 'R1');
  });

  def({ slug: 'ceramic-resonator-3-pin-8mhz-band-pass-sweep', category: 'RF', name: 'Three-pin ceramic resonator as a narrow band-pass filter at 8 MHz',
    description: 'A three-pin ceramic resonator has its two load capacitors of 15 pF built in, from its input and output pins to the centre ground pin. Between two 1 kΩ resistors it makes a band-pass filter with the shape of a resonance: the AC sweep shows a peak of -6.3 dB at 7.90 MHz and a rejection of -35 dB at 8.1 MHz, just above it. This is how a resonator is used as a narrow IF or reference filter without any extra component.',
    tags: ['resonator', 'ceramic resonator', '3-pin', 'band-pass'],
    sim: sim(1e-5, 1e-6, 1e-8, 2, { ac: { source: 'V1', fStart: 7.5e6, fStop: 8.5e6, ppd: 400 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [6, 10], 'd', 4, { amp: 1, freq: 8e6 }); H.gnd('V1.1');
    c.two('R1', 'res', [12, 10], 'r', 4, { r: 1000 }); H.w('V1.0', 'R1.0');
    c.sym('X1', 'resonator', [24, 10], 'r', { freq: 8e6, rm: 10, cl_int: 15e-12 }, '3pin');
    H.w('R1.1', 'X1.in'); H.gnd('X1.gnd');
    c.two('R2', 'res', [30, 10], 'd', 4, { r: 1000 }); H.w('X1.out', 'R2.0'); H.gnd('R2.1');
    H.tp('IN', [9, 10]); H.tp('OUT', [28, 10]);
  });

  def({ slug: 'ceramic-resonator-455khz-if-filter-sweep', category: 'Filters', name: '455 kHz ceramic filter: a resonator passes a narrow band between two resistors',
    description: 'A ceramic resonator in series between two resistors passes the signals at its series resonance and blocks the others, which is how the 455 kHz intermediate frequency filters of AM radios work. V1 and R1 (1 kΩ) drive the resonator X1 (455 kHz, 30 Ω motional resistance) and R2 (1 kΩ) is the load. At resonance the loss is only the divider, -6 dB. Away from it the resonator blocks the signal. The AC sweep shows a peak of -6.2 dB at 455.5 kHz, a pass band 4.2 kHz wide at -3 dB and a rejection of 35 dB 20 kHz above the peak.',
    tags: ['resonator', 'if filter', '455 khz', 'ac sweep'],
    sim: sim(1e-3, 1e-4, 5e-8, 2, { ac: { source: 'V1', fStart: 440e3, fStop: 480e3, ppd: 200 } }) }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [6, 10], 'd', 4, { amp: 1, freq: 455e3 }); H.gnd('V1.1');
    c.two('R1', 'res', [12, 10], 'r', 4, { r: 1000 }); H.w('V1.0', 'R1.0');
    c.sym('X1', 'resonator', [24, 10], 'r', { freq: 472e3, rm: 30, c0: 20e-12, cm: 2e-12 }, '2pin');
    H.w('R1.1', 'X1.a');
    c.two('R2', 'res', [30, 10], 'd', 4, { r: 1000 }); H.w('X1.b', 'R2.0'); H.gnd('R2.1');
    H.tp('IN', [9, 10]); H.tp('OUT', [28, 10]);
  });

  def({ slug: 'rnet-iso4-matched-difference-amplifier', category: 'Op-amp circuits', name: 'Difference amplifier with four matched resistors from one resistor network',
    description: 'The gain of a difference amplifier is exact only if its four resistors are equal, and its rejection of a common-mode voltage is as good as their match. One resistor network with four resistors of the same value, made together on one chip, is the standard choice. Here the four resistors of an isolated network (10 kΩ) set a gain of exactly 1: the output is V2 - V1 = 0.4 V - 0.2 V sin. The 2.5 V common to both inputs does not reach the output.',
    tags: ['rnet', 'matched resistors', 'difference amplifier', 'op-amp'],
    sim: sim(3e-3, 3e-4, 5e-6, 5) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.two('V1', 'vsin', [4, 14], 'd', 4, { amp: 0.2, freq: 1000, offset: 2.5 }); H.gnd('V1.1');
    c.two('V2', 'vdc', [4, 22], 'd', 4, { v: 2.9 }); H.gnd('V2.1');
    c.sym('N1', 'rnet', [14, 16], 'r', { r: 10000 }, 'iso4');
    c.sym('U1', 'opamp', [26, 16], 'r', {}, '5pin');
    H.w('V1.0', [4, 13], 'N1.a1'); H.w('V2.0', [10, 22], [10, 17], 'N1.a3'); H.gnd('N1.a4'); H.lab('OUT', 'N1.a2');
    H.w('N1.b1', [19, 13], [19, 15], 'U1.in-'); H.w('N1.b2', [19, 15]);
    H.w('N1.b3', [19, 17], 'U1.in+'); H.w('N1.b4', [19, 19], [19, 17]);
    H.lab('VCC', 'U1.v+'); H.gnd('U1.v-');
    H.w('U1.out', [32, 16]); H.lab('OUT', [32, 16]); c.add('TP1', 'tp', [[32, 16]], {}, 'pad');
    H.tp('OUT', [30, 16]);
  });

  def({ slug: 'rnet-bus8-pull-up-network-dip-switch-port', category: 'Interface', name: 'Pull-up network on an 8-bit DIP switch port: one bussed resistor package for eight lines',
    description: 'An 8-bit address or configuration port reads eight DIP switches. Each line needs a pull-up resistor to the supply so that it is high when its switch is open. A bussed resistor network (eight 10 kΩ resistors with one common pin) does the eight pull-ups in one package and one connection to the supply. A closed switch pulls its line to 0 V, an open one leaves it at 5 V. The switches are set to the pattern 10100101: lines 1, 3, 6 and 8 are low.',
    tags: ['rnet', 'pull-up', 'dip switch', 'bus'],
    sim: sim(1e-3, 1e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 8, { v: 5 }, 'VCC');
    c.sym('S1', 'sw', [18, 20], 'r', { state: 165 }, 'dip8');
    c.sym('N1', 'rnet', [30, 20], 'd', { r: 10000 }, 'bus8');
    for (let i = 1; i <= 8; i++) { H.w('S1.a' + i, 'N1.r' + i); H.w('S1.com' + i, [14, 13 + 2 * (i - 1)]); }
    H.w([14, 13], [14, 27]); H.gnd([14, 27]);
    H.lab('VCC', 'N1.com');
    for (let i = 1; i <= 8; i++) H.pr('L' + i, [24, 13 + 2 * (i - 1)]);
  });

  def({ slug: 'rnet-bus4-led-array-counter-pattern', category: 'Basics', name: 'Four LEDs on a 4-bit counter with one bussed resistor package for their current limits',
    description: 'A binary counter shows its four bits on four LEDs. Each LED needs its own current-limiting resistor, and a bussed network of four 330 Ω resistors with a common pin does it in one package: the LEDs go from the counter outputs to the four resistor pins and the common pin goes to ground. The counter runs from a 10 Hz clock, so the LEDs count in binary from 0 to 15 every 1.6 s. Each lit LED carries 9 mA.',
    tags: ['rnet', 'led array', 'counter', 'bussed network'],
    sim: sim(1.7, 0.17, 1e-3, 5) }, c => {
    const H = hand(c);
    c.two('VC', 'vsquare', [4, 12], 'd', 4, { vlo: 0, vhi: 5, freq: 10 }); H.gnd('VC.1');
    c.sym('U1', 'counter4', [10, 16], 'r', {});
    H.w('VC.0', [2, 12], [2, 18], [7, 18], 'U1.clk'); H.pr('CLK', [2, 15]);
    for (let i = 0; i < 4; i++) {
      c.two('D' + i, 'led', [16, 13 + 2 * i], 'r', 4, { color: ['red', 'yellow', 'green', 'blue'][i] });
      H.w('U1.q' + i, 'D' + i + '.0'); H.w('D' + i + '.1', [22, 13 + 2 * i]);
    }
    c.sym('N1', 'rnet', [24, 16], 'd', { r: 330 }, 'bus4');
    for (let i = 0; i < 4; i++) H.w('D' + i + '.1', 'N1.r' + (i + 1));
    H.gnd('N1.com');
    for (let i = 0; i < 4; i++) H.pr('Q' + i, [14, 13 + 2 * i]);
  });

  // averaged off-line switcher IC in its current-limit mode (FB tied to S): the IC passes 0.125 A (half of ilim) from D to S
  const off = (c, o) => {
    const H = hand(c);
    o.src(c, H);
    c.sym('U1', 'offline', [30, 18], 'r', { ilim: 0.25 }, o.variant);
    H.w([30, 8], 'U1.d');
    c.two('RFB', 'res', [24, 17], 'd', 4, { r: 1000 }); H.w('U1.fb', [24, 17]); H.w('RFB.1', [24, 25]);
    c.two('CB', 'cap', [27, 19], 'd', 4, { c: 100e-9 }); H.w('U1.' + (o.variant === 'flyback' ? 'vdd' : 'bp'), 'CB.0'); H.w('CB.1', [27, 25]);
    H.w('U1.s', [30, 25]); H.w([24, 25], [33, 25]);
    c.two('D2', 'diode', [31, 29], 'u', 4, {}, 'rectifier'); H.gnd('D2.0');
    c.two('L1', 'ind', [33, 25], 'r', 8, { l: 2e-3, dcr: 2 });
    o.load(c, H);
    return H;
  };

  def({ slug: 'offline-buck-mains-led-lamp-driver-constant-current', category: 'Power management', name: 'Off-line switcher IC as a mains LED lamp driver that holds 125 mA in current-limit mode',
    description: 'An off-line switcher IC (LNK304 class) is used as a constant-current driver for four white LEDs from half-wave rectified 230 V mains. With the feedback pin tied to the source pin the IC always works at its current limit, so the average current is half of the 0.25 A limit, 125 mA, whatever the line voltage and its ripple are. L1 and the freewheel diode D2 smooth it. The model of the IC is averaged: its input current equals its output current, so it does not show the efficiency of a real switcher.',
    tags: ['offline', 'led driver', 'mains', 'constant current'],
    sim: sim(0.06, 0.006, 4e-6, 400, { simulate: { stop: 0.06, maxStep: 1e-5 } }) }, c => off(c, { variant: 'buck',
    src: (c, H) => {
      c.two('VM', 'vsin', [4, 8], 'd', 4, { amp: 325, freq: 50 }); H.gnd('VM.1');
      c.two('D1', 'diode', [8, 8], 'r', 4, {}, 'rectifier'); H.w('VM.0', 'D1.0');
      c.two('RF', 'res', [14, 8], 'r', 4, { r: 10 }); H.w('D1.1', 'RF.0');
      c.two('C1', 'cap', [18, 8], 'd', 4, { c: 47e-6, esr: 0.5 }); H.gnd('C1.1'); H.w('RF.1', [30, 8]);
      H.pr('BUS', [24, 8]);
    },
    load: (c, H) => {
      c.two('LD1', 'led', [41, 25], 'd', 3, { color: 'white' }); c.two('LD2', 'led', [41, 28], 'd', 3, { color: 'white' });
      c.two('LD3', 'led', [41, 31], 'd', 3, { color: 'white' }); c.two('LD4', 'led', [41, 34], 'd', 3, { color: 'white' }); H.gnd('LD4.1');
      H.w('L1.1', 'LD1.0');
      c.two('CO', 'cap', [46, 25], 'd', 4, { c: 10e-6, esr: 0.2 }); H.gnd('CO.1'); H.w([41, 25], [46, 25]);
      H.tp('OUT', [43, 25]); H.pr('SW', [31, 25]);
      H.i('I led', 'LD1');
    } }));

  def({ slug: 'offline-flyback-variant-bridge-lead-acid-charger', category: 'Batteries and charging', name: 'Off-line switcher IC with a bridge rectifier as a 125 mA charger for a 12 V lead-acid battery',
    description: 'A VIPer22A-class off-line switcher IC (its supply pin is VDD, 10 V) runs in current-limit mode from full-wave rectified 230 V mains and gives a constant 125 mA to a 12 V lead-acid battery, a trickle charge that does not need a mains transformer. The feedback pin is tied to the source. The battery voltage rises while the current stays at 125 mA. The model of the IC is averaged: its input current equals its output current.',
    tags: ['offline', 'charger', 'lead-acid', 'bridge'],
    sim: sim(0.06, 0.006, 4e-6, 400, { simulate: { stop: 0.06, maxStep: 1e-5 } }) }, c => off(c, { variant: 'flyback',
    src: (c, H) => {
      c.two('VM', 'vsin', [4, 12], 'd', 4, { amp: 325, freq: 50 });
      c.sym('B1', 'bridge', [12, 12], 'r', { irated: 1 });
      H.w('VM.0', 'B1.ac1'); H.w('VM.1', [4, 18], [16, 18], [16, 12], 'B1.ac2');
      H.gnd('B1.-'); H.w('B1.+', [12, 8], [18, 8]);
      c.two('C1', 'cap', [18, 8], 'd', 4, { c: 47e-6, esr: 0.5 }); H.gnd('C1.1'); H.w([18, 8], [30, 8]);
      H.pr('BUS', [24, 8]);
    },
    load: (c, H) => {
      c.two('B2', 'battery', [41, 25], 'd', 4, { capacity_ah: 5e-4, soc: 0.5, r: 0.5, cells: 6 }, 'leadacid'); H.gnd('B2.1');
      H.tp('OUT', [41, 25]); H.pr('SW', [31, 25]);
      H.i('I battery', 'B2');
    } }));

  def({ slug: 'offline-buck-constant-current-over-line-voltage-sweep', category: 'Power management', name: 'Off-line switcher IC current source: the output current does not change with the bus voltage',
    description: 'The bus voltage of a rectified mains supply varies from 100 V (a low line) to 375 V (high line plus ripple). An off-line switcher IC in its current-limit mode keeps the output current at 125 mA across that whole range, so it can drive a 20 V load, here 160 Ω, directly. The bus is swept from 100 V to 375 V in 50 ms. The model of the IC is averaged: its input current equals its output current, so the efficiency of a real switcher is not shown.',
    tags: ['offline', 'line regulation', 'constant current', 'sweep'],
    sim: sim(0.055, 0.0055, 4e-6, 400, { simulate: { stop: 0.055, maxStep: 1e-5 } }) }, c => off(c, { variant: 'buck',
    src: (c, H) => {
      c.two('VB', 'vpwl', [4, 8], 'd', 4, { points: [[0, 0], [0.005, 100], [0.055, 375]] }); H.gnd('VB.1');
      H.w('VB.0', [30, 8]); H.pr('BUS', [16, 8]);
    },
    load: (c, H) => {
      c.two('RL', 'res', [41, 25], 'd', 5, { r: 160 }); H.gnd('RL.1'); H.w('L1.1', 'RL.0');
      c.two('CO', 'cap', [46, 25], 'd', 4, { c: 10e-6, esr: 0.2 }); H.gnd('CO.1'); H.w([41, 25], [46, 25]);
      H.tp('OUT', [43, 25]); H.pr('SW', [31, 25]);
      H.i('I load', 'RL');
    } }));
}
