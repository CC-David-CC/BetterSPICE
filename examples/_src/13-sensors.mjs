import { vert, horz, splitSupply, opampRails } from './_h.mjs';
import { OPA, BSS138 } from './_models.mjs';

const OA3 = { gain: 2e5, gbw: 3e6, slew: 1.3e7, rail: 1.5, rout: 50 };

export default function (def) {
  const cat = 'Sensors';

  def({ slug: 'wheatstone-strain-gauge', category: cat, name: 'Wheatstone bridge strain gauge with amplifier',
    description: 'Three 1 kΩ resistors and a 1 kΩ strain gauge (RG, here strained to 1002 Ω) form a bridge on 5 V. The 2.5 mV imbalance is amplified by the difference amplifier (RF / RA = 100, but 95 in practice because the 500 Ω output resistance of the bridge adds to the 10 kΩ input resistors) to about 0.24 V. Edit RG to see the output follow the strain. Equal resistors give 0 V.',
    sim: { dt: 1e-5, speed: 1e-2, vRange: 5 } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 18, { v: 5 });
    c.wire([2, 2], [12, 2]); c.wire([2, 18], [12, 18]);
    c.add('R1', 'res', [[8, 2], [8, 10]], { r: 1000 });
    c.add('R2', 'res', [[8, 10], [8, 18]], { r: 1000 });
    c.add('R3', 'res', [[12, 2], [12, 10]], { r: 1000 });
    c.add('RG', 'res', [[12, 10], [12, 18]], { r: 1002 });
    c.label('BA', [8, 10]).label('BB', [12, 10]);
    c.sym('U1', 'opamp', [27, 9], 'r', OA3, '3pin'); // in- (24,8), in+ (24,10), out (30,9)
    horz(c, 'RA', 'res', 8, 16, 22, { r: 10000 }); c.label('BA', [16, 8]);
    horz(c, 'RB', 'res', 10, 16, 22, { r: 10000 }); c.label('BB', [16, 10]);
    c.wire([22, 8], [24, 8]); c.wire([22, 10], [24, 10]);
    c.wire([22, 8], [22, 5]);
    horz(c, 'RF', 'res', 5, 22, 32, { r: 1e6 });
    c.wire([32, 5], [32, 9]);
    c.wire([30, 9], [32, 9], [34, 9]);
    c.add('RH', 'res', [[22, 10], [22, 16]], { r: 1e6 });
    c.wire([22, 16], [22, 18]); c.gnd([22, 18]);
    c.gnd([5, 18]);
    c.label('VOUT', [34, 9]);
    c.v('Bridge A', [8, 10]).v('Bridge B', [12, 10]).v('V out', [34, 9]);
  });

  def({ slug: 'ntc-thermostat', category: cat, name: 'NTC thermistor thermostat with hysteresis',
    description: 'RNTC (10 kΩ at 25 °C, about 3.6 kΩ at 50 °C, top) and R1 (bottom) divide the supply. When the sensor warms up its resistance falls, V sense rises past 2.6 V and the comparator turns the fan LED on. It only turns off again below 2.4 V. VT’s slow ramp of the divider supply stands in for the temperature sweep. Edit RNTC to see the same effect.',
    sim: { dt: 1e-4, speed: 1, vRange: 5, simulate: { stop: 10, maxStep: 1e-3 } } }, c => {
    vert(c, 'VT', 'vpwl', 2, 6, 18, { points: [[0, 3.5], [5, 6.5], [10, 3.5]] });
    c.wire([2, 6], [8, 6]);
    c.add('RNTC', 'res', [[8, 6], [8, 10]], { r: 10000 });
    c.add('R1', 'res', [[8, 10], [8, 14]], { r: 10000 });
    c.wire([8, 14], [8, 18]);
    c.sym('U1', 'comparator', [17, 11], 'r', { hyst: 0.2, tpd: 1e-6 }); // in- (14,10) top, in+ (14,12), out (20,11), v+ (17,9) top, v- (17,13)
    c.wire([8, 10], [10, 10], [10, 12], [14, 12]);
    // the 2.5 V reference from above, into the - input
    c.add('VREF', 'vref', [[12, 4], [12, 8]], { v: 2.5, rout: 0.1 });
    c.gnd([12, 8]);
    c.wire([12, 4], [14, 4], [14, 10]);
    c.wire([17, 9], [17, 7]); c.label('V5', [17, 7]);
    c.wire([17, 13], [17, 14]); c.gnd([17, 14]);
    c.wire([20, 11], [22, 11]);
    horz(c, 'R2', 'res', 11, 22, 28, { r: 330 });
    vert(c, 'D1', 'led', 28, 11, 18, { color: 'blue' });
    vert(c, 'V5', 'vdc', 32, 11, 18, { v: 5 });
    c.label('V5', [32, 11]);
    c.wire([2, 18], [32, 18]);
    c.gnd([24, 18]);
    c.label('SENSE', [8, 10]);
    c.v('V sense', [8, 10]).v('Comparator out', [20, 11]).i('I fan LED', 'D1');
  });

  def({ slug: 'photodiode-tia', category: cat, name: 'Photodiode transimpedance amplifier',
    description: 'I1 models a photodiode: 5 µA of ambient light plus a 4 µA, 1 kHz modulated signal. The op-amp holds the diode at 0 V (virtual ground) and turns the current into a voltage: V out = I·RF = 0.5 V ± 0.4 V (I1 draws the photocurrent out of the summing node). CF keeps the loop stable and sets a 160 kHz bandwidth.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 1, simulate: { stop: 0.01, maxStep: 1e-6 } } }, c => {
    c.add('I1', 'isin', [[6, 10], [6, 6]], { amp: 4e-6, freq: 1000, offset: 5e-6 });
    c.add('CD', 'cap', [[9, 6], [9, 10]], { c: 20e-12 });
    c.wire([6, 6], [14, 6]); c.wire([6, 10], [9, 10], [9, 14]);
    c.sym('U1', 'opamp', [17, 7], 'r', OA3, '3pin'); // in- (14,6) in+ (14,8) out (20,7)
    c.wire([14, 8], [14, 14]);
    c.wire([12, 6], [12, 3], [12, 0]);
    horz(c, 'RF', 'res', 3, 12, 22, { r: 100000 });
    horz(c, 'CF', 'cap', 0, 12, 22, { c: 10e-12 });
    c.wire([22, 0], [22, 3], [22, 7]);
    c.wire([20, 7], [22, 7], [25, 7]);
    c.wire([9, 14], [14, 14]); c.gnd([11, 14]);
    c.label('VOUT', [25, 7]);
    c.v('V out', [25, 7]).i('Photocurrent', 'I1');
  });

  def({ slug: 'thermocouple-amplifier', category: cat, name: 'Thermocouple amplifier (type K, ×101)',
    description: 'A type-K thermocouple makes about 41 µV/°C: VTC stands for 4.1 mV at 100 °C plus 0.2 mV of 50 Hz pickup. The non-inverting amplifier (gain 1 + RF/RG = 101) gives 10 mV/°C, i.e. about 0.41 V. CF rolls the gain off above 16 Hz so the hum is suppressed.',
    sim: { dt: 1e-5, speed: 2e-2, vRange: 1, simulate: { stop: 0.2, maxStep: 2e-5 } } }, c => {
    c.add('VTC', 'vdc', [[4, 6], [4, 10]], { v: 4.1e-3 });
    c.add('VN', 'vsin', [[4, 10], [4, 14]], { amp: 0.2e-3, freq: 50 });
    c.wire([4, 14], [4, 18]);
    c.sym('U1', 'opamp', [15, 7], 'mx', OA3, '3pin'); // in+ (12,6) in- (12,8) out (18,7)
    c.wire([4, 6], [12, 6]);
    c.wire([12, 8], [12, 11]);
    horz(c, 'RF', 'res', 11, 12, 20, { r: 100000 });
    c.wire([12, 11], [12, 14]);
    horz(c, 'CF', 'cap', 14, 12, 20, { c: 100e-9 });
    c.wire([20, 14], [20, 11], [20, 7]);
    c.wire([18, 7], [20, 7], [24, 7]);
    c.wire([12, 11], [10, 11]);
    vert(c, 'RG', 'res', 10, 11, 18, { r: 1000 });
    c.wire([4, 18], [10, 18]); c.gnd([7, 18]);
    c.label('VOUT', [24, 7]);
    c.v('Thermocouple', [4, 6]).v('V out', [24, 7]);
  });

  def({ slug: 'low-side-current-sense', category: cat, name: 'Low-side current sense amplifier',
    description: 'The load current returns through the 0.1 Ω shunt RS. The non-inverting amplifier (gain 21) turns 0.1 V per amp into 2.1 V per amp. The load switches between 0.5 A and 1.5 A, so V out steps between about 1 V and 3.2 V.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 12, simulate: { stop: 0.02, maxStep: 2e-6 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 18, { v: 12 });
    c.wire([2, 2], [12, 2]);
    c.add('RL1', 'res', [[8, 2], [8, 10]], { r: 24 });
    c.add('RL2', 'res', [[12, 2], [12, 6]], { r: 12 });
    c.add('S1', 'vswitch', [[12, 6], [12, 10], [10, 7], [10, 9]], { von: 2.5, voff: 2.4, ron: 0.01 });
    c.add('VS', 'vpulse', [[6, 11], [6, 15]], { v1: 0, v2: 5, delay: 5e-3, width: 5e-3, period: 1e-2, rise: 1e-6, fall: 1e-6 });
    c.wire([10, 7], [9, 7]); c.label('LOADON', [9, 7]); c.label('LOADON', [6, 11]);
    c.wire([10, 9], [10, 10]); c.gnd([10, 10]); c.wire([6, 15], [6, 18]);
    c.wire([8, 10], [8, 12], [12, 12], [12, 10]);
    c.wire([12, 12], [12, 14]);
    c.add('RS', 'res', [[12, 14], [12, 18]], { r: 0.1 });
    c.wire([2, 18], [12, 18]);
    c.gnd([4, 18]);
    c.sym('U1', 'opamp', [21, 13], 'mx', OA3, '3pin'); // in+ (18,12) in- (18,14) out (24,13)
    c.wire([12, 14], [16, 14], [16, 12], [18, 12]);
    c.wire([18, 14], [18, 16]);
    horz(c, 'RF', 'res', 16, 18, 26, { r: 20000 });
    c.wire([26, 16], [26, 13]);
    c.wire([24, 13], [26, 13], [28, 13]);
    c.add('RG', 'res', [[18, 16], [18, 20]], { r: 1000 });
    c.gnd([18, 20]);
    c.label('ISENSE', [12, 14]).label('VOUT', [28, 13]);
    c.v('V shunt', [12, 14]).v('V out', [28, 13]).i('I load', 'RS');
  });

  def({ slug: 'rtd-pt100', category: cat, name: 'PT100 RTD with current excitation',
    description: 'A 1 mA current source excites the PT100 (138.5 Ω at 100 °C). It gives 138.5 mV. The amplifier computes 26·V_RTD − 25·V_OFS. VOFS = 104 mV cancels the 100 Ω a PT100 has at 0 °C, leaving 10 mV/°C, so V out ≈ 1.0 V at 100 °C.',
    sim: { dt: 1e-5, speed: 1e-2, vRange: 2 } }, c => {
    c.add('I1', 'idc', [[4, 2], [4, 6]], { i: 1e-3 });
    c.wire([4, 6], [4, 14]);
    c.wire([4, 2], [10, 2]);
    c.add('RTD', 'res', [[10, 2], [10, 6]], { r: 138.5 });
    c.wire([10, 6], [10, 14]);
    c.sym('U1', 'opamp', [21, 7], 'mx', OA3, '3pin'); // in+ (18,6) in- (18,8) out (24,7)
    c.wire([10, 2], [14, 2], [14, 6], [18, 6]);
    c.add('VOFS', 'vdc', [[12, 10], [12, 14]], { v: 0.104 });
    horz(c, 'RG', 'res', 10, 12, 18, { r: 1000 }, { len: 4 });
    c.wire([18, 10], [18, 8]);
    c.wire([18, 10], [18, 12]);
    horz(c, 'RF', 'res', 12, 18, 26, { r: 25000 });
    c.wire([26, 12], [26, 7]);
    c.wire([24, 7], [26, 7], [28, 7]);
    c.wire([4, 14], [12, 14]);
    c.gnd([8, 14]);
    c.label('VRTD', [14, 6]).label('VOUT', [28, 7]);
    c.v('V RTD', [14, 6]).v('V out', [28, 7]);
  });

  def({ slug: 'bss138-level-shifter', category: cat, name: 'BSS138 bidirectional 3.3 V ↔ 5 V level shifter',
    description: 'The I²C-style shifter: M2 (an open-drain output on the 3.3 V side) pulls LV low. M1’s source follows, V_GS rises above threshold and the channel pulls HV low too. When M2 releases, both pull-ups take their sides high. The 3.3 V signal appears on the 5 V side with full 5 V swing.',
    sim: { dt: 1e-8, speed: 2e-5, vRange: 5, simulate: { stop: 1e-4, maxStep: 2e-8 } } }, c => {
    c.add('V33', 'vdc', [[2, 2], [2, 6]], { v: 3.3 });
    c.wire([2, 6], [2, 8]); c.gnd([2, 8]);
    c.add('V5', 'vdc', [[28, 2], [28, 6]], { v: 5 });
    c.wire([28, 6], [28, 8]); c.gnd([28, 8]);
    c.wire([2, 2], [10, 2]);
    c.add('R1', 'res', [[10, 2], [10, 7]], { r: 10000 });
    c.sym('M1', 'nmos', [16, 8], 'mu', BSS138, 'enh'); // s (14,7) g (16,10) d (18,7)
    c.wire([10, 7], [14, 7]);
    c.wire([16, 10], [16, 12]); c.label('V3V3', [16, 12]); c.label('V3V3', [2, 2]);
    c.add('R2', 'res', [[22, 2], [22, 7]], { r: 10000 });
    c.wire([22, 2], [28, 2]);
    c.wire([18, 7], [24, 7]);
    c.add('CL', 'cap', [[24, 7], [24, 11]], { c: 20e-12 });
    c.wire([24, 11], [24, 13]); c.gnd([24, 13]);
    c.sym('M2', 'nmos', [9, 12], 'r', BSS138, 'enh'); // d (10,10) g (7,12) s (10,14)
    c.wire([10, 7], [10, 10]);
    c.wire([10, 14], [10, 16]); c.gnd([10, 16]);
    c.add('VIN', 'vpulse', [[4, 12], [4, 16]], { v1: 0, v2: 3.3, width: 2.5e-5, period: 5e-5, rise: 1e-8, fall: 1e-8 });
    c.wire([4, 12], [7, 12]);
    c.wire([4, 16], [4, 18]); c.gnd([4, 18]);
    c.label('LV', [14, 7]).label('HV', [24, 7]);
    c.v('LV (3.3 V side)', [14, 7]).v('HV (5 V side)', [24, 7]).v('Drive', [4, 12]);
  });
}
