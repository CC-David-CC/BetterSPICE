import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 2, batch C: constant-current diodes, current-controlled sources, a bidirectional current-sense amplifier. Hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const ZENER = { is: 1e-14, n: 1.5, rs: 8, bv: 5.1, ibv: 0.005 };

export default function (def) {
  def({ slug: 'crd-555-linear-sawtooth-generator', category: 'Diode circuits', name: 'Linear sawtooth from a 555 timer charged by a current-regulating diode',
    description: 'A 555 timer normally charges its timing capacitor through a resistor, which gives a curved exponential ramp. A 1 mA current-regulating diode charges the 100 nF capacitor with a constant current instead, so the voltage rises in a straight line from one third to two thirds of the 15 V supply, 5 V to 10 V. The timer discharges the capacitor when it reaches the upper level. The result is a sawtooth of 5 V peak to peak at about 1.8 kHz.',
    tags: ['crd', '555', 'sawtooth', 'constant current'],
    sim: sim(5e-3, 5e-4, 1e-6, 15) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 8, { v: 15 }, 'VCC');
    c.two('X1', 'crd', [18, 10], 'd', 4, { ip: 1e-3, vk: 2.5 }); H.lab('VCC', 'X1.0');
    c.sym('U1', 'timer555', [24, 18], 'r', {});
    H.w('X1.1', [18, 23]);
    H.w('U1.trig', [18, 16]); H.w('U1.thr', [18, 18]); H.w('U1.dis', [18, 20]);
    c.two('C1', 'cap', [18, 23], 'd', 4, { c: 100e-9 }); H.gnd('C1.1');
    H.w('U1.reset', [23, 10], [25, 10], 'U1.vcc'); H.lab('VCC', [25, 10]);
    H.gnd('U1.gnd');
    c.two('C2', 'cap', [25, 24], 'd', 4, { c: 10e-9 }); H.w('U1.ctrl', 'C2.0'); H.gnd('C2.1');
    H.w('U1.out', [36, 18]);
    H.tp('SAW', [18, 21]); H.tp('OUT', [36, 18]); c.add('TP1', 'tp', [[36, 18]], {}, 'pad');
    H.i('I crd', 'X1');
  });

  def({ slug: 'crd-zener-reference-wide-input-range', category: 'Diode circuits', name: 'Zener reference fed by a current-regulating diode over a 8 to 30 V input',
    description: 'A 5.1 V zener fed through a resistor changes its current with the input voltage, so the reference moves. A 5 mA current-regulating diode instead of the resistor supplies a nearly constant current to the zener and a 2 kΩ load whatever the input is. The input rises from 8 V to 30 V in 20 ms and the 5.1 V reference changes by only a few millivolts.',
    tags: ['crd', 'zener', 'reference', 'line regulation'],
    sim: sim(20e-3, 2e-3, 1e-5, 30) }, c => {
    const H = hand(c);
    c.two('V1', 'vpwl', [4, 8], 'd', 4, { points: [[0, 8], [20e-3, 30]] }); H.gnd('V1.1');
    c.two('X1', 'crd', [16, 8], 'd', 4, { ip: 5e-3, vk: 2.5 }); H.w('V1.0', 'X1.0');
    c.two('DZ', 'diode', [24, 16], 'u', 4, ZENER, 'zener'); H.gnd('DZ.0');
    c.two('RL', 'res', [30, 12], 'd', 4, { r: 2000 }); H.gnd('RL.1');
    H.w('X1.1', [30, 12]);
    H.pr('VIN', [10, 8]); H.tp('REF', [20, 12]);
    H.i('I zener', 'DZ'); H.i('I crd', 'X1');
  });

  def({ slug: 'ccvs-4-20ma-loop-receiver', category: 'Basics', name: 'Receiver for a 4 to 20 mA current loop: the loop current becomes 1 to 5 V',
    description: 'An industrial 2-wire transmitter varies a loop current between 4 mA and 20 mA with the measured quantity. The receiver converts the current to a voltage with a current-controlled voltage source of 250 Ω, the transresistance of the usual 250 Ω receiver resistor, so 4 mA gives 1 V and 20 mA gives 5 V. A 1 kΩ and 1 µF filter and a 5.1 V zener protect the input of the converter.',
    tags: ['ccvs', '4-20 ma', 'current loop', 'receiver'],
    sim: sim(40e-3, 4e-3, 2e-5, 6) }, c => {
    const H = hand(c);
    H.vsrc('V24', 'vdc', 4, 8, { v: 24 }, 'V24');
    c.two('TX', 'ifunc', [10, 12], 'u', 4, { wave: 'triangle', freq: 50, ipp: 16e-3, levels: 'custom', offset: 12e-3 });
    H.w('V24.0', [10, 8]);
    c.sym('X1', 'ccvs', [20, 14], 'r', { rt: 250 });
    H.w('TX.0', [10, 13], 'X1.s+');
    H.w('X1.s-', [18, 18], [20, 18]); H.w('X1.-', [20, 18]); H.gnd([20, 18]);
    c.two('R1', 'res', [24, 10], 'r', 4, { r: 1000 });
    H.w('X1.+', [20, 10], 'R1.0');
    c.two('C1', 'cap', [32, 10], 'd', 4, { c: 1e-6 }); H.gnd('C1.1');
    c.two('DZ', 'diode', [36, 14], 'u', 4, ZENER, 'zener'); H.gnd('DZ.0');
    H.w('R1.1', [36, 10]);
    H.tp('OUT', [22, 10]); H.tp('ADC', [34, 10]);
    H.i('I loop', 'TX');
  });

  def({ slug: 'ccvs-dc-wattmeter-with-multiplier', category: 'Basics', name: 'DC wattmeter: a current-controlled voltage source and an analog multiplier',
    description: 'Power is voltage times current. A current-controlled voltage source of 1 V per ampere turns the load current into a voltage and an AD633-type multiplier multiplies it with the 12 V supply and divides by 10. The output reads 0.1 V for every watt. The load current is a 0 to 4 A triangle at 10 Hz, so the power goes from 0 to 48 W and the output from 0 to 4.8 V.',
    tags: ['ccvs', 'wattmeter', 'multiplier', 'power'],
    sim: sim(0.1, 0.01, 1e-4, 6) }, c => {
    const H = hand(c);
    H.vsrc('V12', 'vdc', 4, 8, { v: 12 }, 'V12');
    c.sym('X1', 'ccvs', [16, 14], 'r', { rt: 1 });
    c.two('IL', 'ifunc', [8, 22], 'u', 4, { wave: 'triangle', freq: 10, ipp: 4, levels: 'from0' }); H.gnd('IL.0');
    c.sym('M1', 'mult', [30, 14], 'r', { scale: 10 });
    c.two('VP', 'vdc', [4, 18], 'd', 4, { v: 15 }); H.lab('VP15', 'VP.0'); H.gnd('VP.1');
    c.two('VN', 'vdc', [4, 30], 'u', 4, { v: 15 }); H.gnd('VN.0'); H.lab('VN15', 'VN.1');
    H.w('V12.0', [10, 8], [10, 13], 'X1.s+');
    H.w('X1.s-', [8, 15], 'IL.1');
    H.gnd('X1.-');
    H.w('X1.+', [16, 11], 'M1.x1');
    H.w('M1.x2', [25, 13]); H.gnd([25, 13]);
    H.w('M1.y1', [25, 15]); H.lab('V12', [25, 15]);
    H.w('M1.y2', [25, 17]); H.gnd([25, 17]);
    H.w('M1.z', [35, 13]); H.gnd([35, 13]);
    H.lab('VP15', 'M1.v+'); H.lab('VN15', 'M1.v-');
    H.w('M1.w', [38, 15]);
    H.tp('IOUT', [20, 11]); H.tp('WATT', [38, 15]); c.add('TP1', 'tp', [[38, 15]], {}, 'pad');
    H.i('I load', 'IL');
  });

  def({ slug: 'cccs-current-transformer-burden-rectifier', category: 'Sensors', name: 'Current transformer on a mains lead: a 1000 to 1 current source, burden and rectifier',
    description: 'A split-core current transformer clipped on a mains lead gives a secondary current of one thousandth of the primary current. A current-controlled current source of gain 0.001 models it. A 330 Ω burden resistor turns the secondary current into a voltage, a bridge rectifier and a 10 µF capacitor turn it into a DC level that a controller can read. A 10 A rms load current at 50 Hz gives 14.1 mA peak in the secondary, 4.3 V peak across the burden and about 2.8 V of DC.',
    tags: ['cccs', 'current transformer', 'mains', 'burden'],
    sim: sim(0.12, 0.012, 1e-4, 6) }, c => {
    const H = hand(c);
    c.two('IP', 'isin', [6, 11], 'd', 4, { amp: 14.14, freq: 50 }); H.gnd('IP.1');
    c.sym('X1', 'cccs', [16, 14], 'r', { gain: 1e-3 });
    H.w('IP.0', [10, 11], [10, 13], 'X1.s+');
    H.w('X1.s-', [6, 15]);
    c.two('RB', 'res', [24, 12], 'd', 4, { r: 330 });
    H.w('X1.+', 'RB.0'); H.w('X1.-', 'RB.1');
    c.sym('B1', 'bridge', [32, 14], 'd', { irated: 1 });
    H.w('RB.0', 'B1.ac1'); H.w('RB.1', 'B1.ac2');
    H.w('B1.-', [28, 14]); H.gnd([28, 14]);
    c.two('C1', 'cap', [40, 14], 'd', 4, { c: 10e-6 }); H.gnd('C1.1');
    c.two('RL', 'res', [46, 14], 'd', 4, { r: 10000 }); H.gnd('RL.1');
    H.w('B1.+', [46, 14]);
    c.vd('V burden', [28, 12], [28, 16]); H.tp('DC', [37, 14]);
    H.i('I primary', 'IP');
  });
}
