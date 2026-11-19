import { withLay } from './_lay.mjs';

// 0.9.0 examples run, agent EX1: power, protection and passive parts that had fewer than three examples.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'sync-buck-ic-24v-to-5v', category: 'Switching converters', name: 'Synchronous buck converter IC, 24 V to 5 V at 1 A',
    description: 'A TPS5430-class synchronous buck IC with an internal high-side and low-side switch steps 24 V down to 5 V. The feedback divider 52.3 kΩ over 10 kΩ sets 0.8 V × (1 + 52.3 / 10) = 4.98 V, a 27 µH inductor and 47 µF capacitor smooth the 500 kHz switching and a 1 A load takes 5 W. The power-good pin is an open-drain output and is left open here.',
    tags: ['buckic', 'sync buck', 'tps5430'],
    sim: sim(3e-3, 3e-4, 5e-8, 24) }, L => {
    L.vdc('VIN', 3, 4, 24, 'VIN'); L.label('VIN'); L.label('FB');
    L.two('CIN', 'cap', [12, 4], 'd', 4, { c: 22e-6, esr: 0.01 }, undefined, ['VIN', 'GND']);
    L.sym('U1', 'buckic', [30, 14], 'r', { vref: 0.8, fsw: 5e5, ilim: 3, ss_time: 5e-4, ripple: 1 }, 'sync', ['VIN', 'SW', 'GND', 'FB', 'VIN', 'BST', 'PG']);
    L.two('CB', 'cap', [34, 4], 'r', 6, { c: 100e-9 }, undefined, ['BST', 'SW']);
    L.two('L1', 'ind', [44, 12], 'r', 8, { l: 27e-6, dcr: 0.03 }, undefined, ['SW', 'OUT']);
    L.two('CO', 'cap', [58, 12], 'd', 4, { c: 47e-6, esr: 0.01 }, undefined, ['OUT', 'GND']);
    L.two('R1', 'res', [66, 12], 'd', 4, { r: 52300 }, undefined, ['OUT', 'FB']);
    L.two('R2', 'res', [66, 20], 'd', 4, { r: 10000 }, undefined, ['FB', 'GND']);
    L.two('RL', 'res', [74, 12], 'd', 5, { r: 5 }, undefined, ['OUT', 'GND']);
    probes(L, 'SW', 'OUT', 'FB');
    L.probeI('I L1', 'L1');
  });

  def({ slug: 'boost-ic-mt3608-5v-to-12v', category: 'Switching converters', name: 'Boost converter IC (MT3608 class), 5 V to 12 V',
    description: 'An MT3608-class boost IC switches the 10 µH inductor to ground at 1.2 MHz. The feedback divider 191 kΩ over 10 kΩ sets 0.6 V × (1 + 191 / 10) = 12.1 V from a 5 V input, a Schottky diode charges the 22 µF output capacitor and a 100 Ω load takes about 120 mA. The converter starts with a soft start.',
    tags: ['boostic', 'mt3608', 'boost'],
    sim: sim(1.5e-3, 1.5e-4, 2e-8, 12) }, L => {
    L.vdc('VIN', 3, 4, 5, 'VIN'); L.label('VIN');
    L.two('CIN', 'cap', [12, 8], 'd', 4, { c: 10e-6, esr: 0.01 }, undefined, ['VIN', 'GND']);
    L.two('L1', 'ind', [20, 8], 'r', 8, { l: 10e-6, dcr: 0.05 }, undefined, ['VIN', 'SW']);
    L.sym('U1', 'boostic', [34, 16], 'r', { vref: 0.6, fsw: 1.2e6, ilim: 4, ss_time: 3e-4 }, 'async', ['SW', 'GND', 'FB', 'VIN', 'VIN']);
    L.two('D1', 'diode', [38, 8], 'r', 6, {}, 'schottky', ['SW', 'OUT']);
    L.two('CO', 'cap', [50, 12], 'd', 4, { c: 22e-6, esr: 0.01 }, undefined, ['OUT', 'GND']);
    L.two('R1', 'res', [58, 8], 'd', 4, { r: 191000 }, undefined, ['OUT', 'FB']);
    L.two('R2', 'res', [58, 16], 'd', 4, { r: 10000 }, undefined, ['FB', 'GND']);
    L.two('RL', 'res', [66, 12], 'd', 5, { r: 100 }, undefined, ['OUT', 'GND']);
    probes(L, 'SW', 'OUT', 'FB');
    L.probeI('I L1', 'L1');
  });

  def({ slug: 'hlk-pm01-mains-supply-fuse-mov', category: 'Power management', name: 'Mains to 5 V with an HLK-PM01 module, a fuse and a varistor',
    description: 'A 230 V, 50 Hz mains input (325 V peak) feeds an HLK-PM01 AC-DC module through a fast fuse. A varistor across the line clamps surges: at 60 ms a 1.5 kV spike with 20 ohm of line impedance is cut to about 655 V by the MOV, which carries a peak of 42 A and absorbs 1.4 J of its 20 J rating, and the fuse survives. The module gives a stiff 4.98 V with a 10 ohm load.',
    tags: ['psu_module', 'acdc', 'mov', 'fuse', 'mains'],
    sim: sim(0.1, 0.01, 2e-6, 400) }, L => {
    L.vsn('VM', 10, 4, 'AC1', { amp: 325, freq: 50 });
    L.two('VSG', 'vpwl', [3, 4], 'd', 4, { points: [[0, 0], [60e-3, 0], [60.0001e-3, 1500], [60.05e-3, 1500], [60.0501e-3, 0], [100e-3, 0]] }, undefined, ['AC2', 'AC1']);
    L.two('RLN', 'res', [18, 8], 'r', 5, { r: 20 }, undefined, ['AC2', 'LINE']);
    L.two('F1', 'fuse', [28, 8], 'r', 6, { irated: 1 }, 'fast', ['LINE', 'LF']);
    L.two('Z1', 'mov', [38, 12], 'd', 6, { v1ma: 430, alpha: 30, e_max: 20 }, undefined, ['LF', 'GND']);
    L.sym('U1', 'psu_module', [52, 14], 'r', { vout: 5, pout: 3 }, 'acdc', ['LF', 'GND', 'VO', 'GND']);
    L.two('CO', 'cap', [62, 12], 'd', 4, { c: 100e-6, esr: 0.05 }, undefined, ['VO', 'GND']);
    L.two('RL', 'res', [68, 12], 'd', 4, { r: 10 }, undefined, ['VO', 'GND']);
    probes(L, 'LINE', 'LF', 'VO');
    L.probeI('I mov', 'Z1');
  });

  def({ slug: 'b0505s-isolated-rs485-supply-ferrite', category: 'Power management', name: 'Isolated 5 V supply for an RS-485 port with a B0505S module and a ferrite filter',
    description: 'A B0505S 1 W isolated DC-DC module gives the bus side of an RS-485 interface its own 5 V rail, galvanically separate from the controller. A ferrite bead with a feed-through capacitor filters the module switching noise on its input, and the isolated output has its own ground. With 25 mA drawn by the transceiver the output holds close to 5 V.',
    tags: ['psu_module', 'dcdc_iso', 'ferrite', 'cap3', 'rs-485'],
    sim: sim(5e-3, 5e-4, 5e-6, 5) }, L => {
    L.vdc('V5', 3, 4, 5, 'VIN');
    L.two('FB1', 'ferrite', [12, 8], 'r', 6, { z100: 600, dcr: 0.15, irated: 0.5 }, undefined, ['VIN', 'VF']);
    L.sym('C3', 'cap3', [24, 14], 'r', { c: 100e-9 }, undefined, ['VF', 'VM', 'GND']);
    L.sym('U1', 'psu_module', [40, 14], 'r', { vout: 5, pout: 1 }, 'dcdc_iso', ['VM', 'GND', 'VO', 'ISO']);
    L.two('CO', 'cap', [50, 12], 'd', 4, { c: 4.7e-6, esr: 0.05 }, undefined, ['VO', 'ISO']);
    L.two('RL', 'res', [58, 12], 'd', 4, { r: 200 }, undefined, ['VO', 'ISO']);
    L.sym('GI', 'gnd', [52, 24], 'r', { net: 'ISO1' }, 'iso', ['ISO']);
    probes(L, 'VF', 'VM', 'VO');
    L.probeI('I load', 'RL');
  });

  def({ slug: 'ferrite-feedthrough-supply-filter-sweep', category: 'Filters', name: 'Supply filter with a ferrite bead and a feed-through capacitor, 1 MHz to 1 GHz',
    description: 'A ferrite bead (600 Ω at 100 MHz) in series and a three-terminal feed-through capacitor (100 nF) to ground make a low-pass filter for a noisy 50 Ω source and a 50 Ω load. The AC sweep from 10 kHz to 1 GHz shows 6 dB at low frequency (the two 50 Ω resistors divide the source), a corner near 60 kHz where the capacitor takes over, 30 dB at 1 MHz and 90 dB at 100 MHz at the output.',
    tags: ['ferrite', 'cap3', 'emi', 'filter'],
    sim: sim(1e-6, 1e-7, 1e-9, 1, { ac: { source: 'V1', fStart: 1e4, fStop: 1e9, ppd: 40 } }) }, L => {
    L.vsn('V1', 3, 4, 'SRC', { amp: 1, freq: 100e6 });
    L.two('RS', 'res', [12, 8], 'r', 5, { r: 50 }, undefined, ['SRC', 'A']);
    L.two('FB1', 'ferrite', [22, 8], 'r', 6, { z100: 600, dcr: 0.15, irated: 0.5 }, undefined, ['A', 'B']);
    L.sym('C3', 'cap3', [38, 14], 'r', { c: 100e-9 }, undefined, ['B', 'OUT', 'GND']);
    L.two('RL', 'res', [48, 12], 'd', 4, { r: 50 }, undefined, ['OUT', 'GND']);
    probes(L, 'A', 'B', 'OUT');
  });

  def({ slug: 'crd-led-constant-current-supply-sweep', category: 'Diode circuits', name: 'LED string with a current-regulating diode over a wide supply range',
    description: 'A current-regulating diode (10 mA, the two-terminal equivalent of a current source) in series with three LEDs holds the LED current almost constant while the supply is swept from 8 V to 28 V in 20 ms. A resistor would give a current proportional to the extra voltage, the diode only drifts a little. The LEDs stay equally bright from a bad battery to a full one.',
    tags: ['crd', 'led', 'constant current'],
    sim: sim(20e-3, 2e-3, 1e-5, 28) }, L => {
    L.vpl('VS', 3, 4, 'VIN', [[0, 8], [20e-3, 28]]);
    L.two('X1', 'crd', [20, 6], 'd', 5, { ip: 10e-3, vk: 2.5 }, undefined, ['VIN', 'A']);
    L.two('D1', 'led', [20, 13], 'd', 3, { color: 'green' }, undefined, ['A', 'B']);
    L.two('D2', 'led', [20, 18], 'd', 3, { color: 'green' }, undefined, ['B', 'C']);
    L.two('D3', 'led', [20, 23], 'd', 3, { color: 'green' }, undefined, ['C', 'GND']);
    probes(L, 'VIN', 'A');
    L.probeI('I led', 'D1');
  });
}
