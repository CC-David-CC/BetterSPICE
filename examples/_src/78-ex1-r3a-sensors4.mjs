import { hand, sim, ledLoad } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, batch 4: temperature and strain sensors (rtd, strain, tcouple), hand-placed.
export default function (def) {
  def({ slug: 'pt100-four-wire-measurement-lead-resistance', category: 'Sensors', name: 'Four-wire Pt100 measurement that ignores the resistance of the leads',
    description: 'A Pt100 sensor at the end of a long cable is driven by a 1 mA current source through two excitation leads, while two separate sense leads carry the voltage across the sensor itself to an instrumentation amplifier with gain 20. The sense leads carry no current, so the 5 Ω of each lead does not matter. At 100 degrees the sensor is 138.5 Ω, the amplifier reads 2.76 V, and the same reading is obtained with 50 Ω leads.',
    tags: ['rtd', 'pt100', 'four-wire', 'inamp', 'current source'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('I1', 'idc', [8, 10], 'd', 4, { i: 1e-3 }); H.gnd('I1.1');
    c.two('RL1', 'res', [12, 10], 'r', 4, { r: 5 });
    H.w('I1.0', 'RL1.0'); H.w('RL1.1', [20, 10], [20, 12]);
    c.two('RT', 'rtd', [20, 12], 'd', 4, { r0: 100, t_amb: 100 }, 'pt100');
    c.two('RL4', 'res', [20, 16], 'd', 4, { r: 5 }); H.gnd('RL4.1');
    c.two('RL2', 'res', [22, 12], 'r', 4, { r: 5 });
    c.two('RL3', 'res', [22, 16], 'r', 4, { r: 5 });
    H.w('RT.0', 'RL2.0'); H.w('RT.1', 'RL3.0');
    c.sym('U1', 'inamp', [36, 14], 'r', { rf: 24700, rail: 0.05 }, 'rg');
    H.w('RL2.1', [28, 12], [28, 11], 'U1.in+');
    H.w('RL3.1', [27, 16], [27, 13], 'U1.in-');
    c.two('RG', 'res', [29, 15], 'd', 4, { r: 2610 });
    H.w('U1.rg1', 'RG.0'); H.w('U1.rg2', [32, 17], [32, 19], 'RG.1');
    H.lab('VCC', 'U1.v+'); H.w('U1.ref', [35, 23], [37, 23], 'U1.v-'); H.gnd([37, 23]);
    c.two('R9', 'res', [40, 14], 'r', 4, { r: 1000 });
    c.two('C9', 'cap', [44, 14], 'd', 4, { c: 100e-9 }); H.gnd('C9.1');
    H.w('U1.out', 'R9.0'); H.w('R9.1', [48, 14]); H.lab('VOUT', [48, 14]);
    c.vd('RTD', [21, 12], [21, 16]);
    H.tp('VOUT', [46, 14]);
    c.vd('SENSE', [27, 12], [27, 15]);
  });

  def({ slug: 'ni1000-room-thermostat-bridge-comparator-relay', category: 'Sensors', name: 'Room thermostat with a Ni1000 sensor, a bridge, a comparator and a relay',
    description: 'A Ni1000 nickel sensor (1000 Ω at 0 degrees, +0.55 percent per degree) forms a divider with 10 kΩ, and a fixed 1.12 kΩ resistor with another 10 kΩ sets the target at about 20.4 degrees. A comparator with 2 MΩ of positive feedback closes a relay for a 12 V heater lamp when the room is colder than the target and opens it about 1 degree above. At 18 degrees the sensor is 1.10 kΩ and the heater is on, at 23 degrees it is off.',
    tags: ['rtd', 'ni1000', 'thermostat', 'relay', 'comparator'],
    sim: sim(0.03, 0.003, 5e-5, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('R2', 'res', [14, 6], 'd', 4, { r: 10000 }); H.lab('VCC', 'R2.0');
    c.two('RS', 'res', [14, 10], 'd', 4, { r: 1120 }); H.gnd('RS.1');
    c.two('R1', 'res', [22, 6], 'd', 4, { r: 10000 }); H.lab('VCC', 'R1.0');
    c.two('RT', 'rtd', [22, 10], 'd', 4, { r0: 1000, t_amb: 18 }, 'ni1000'); H.gnd('RT.1');
    c.sym('U1', 'comparator', [32, 15], 'r', {}); H.lab('VCC', 'U1.v+'); H.gnd('U1.v-');
    H.w('RT.0', [25, 10], [25, 14], 'U1.in-');
    H.w('RS.0', [16, 10], [16, 18], [27, 18], [27, 16], 'U1.in+');
    c.two('RH', 'res', [24, 20], 'r', 4, { r: 2e6 });
    H.w('RH.0', [16, 20], [16, 18]); H.w('U1.out', [38, 15], [38, 20], 'RH.1');
    c.sym('Q1', 'nmos', [44, 16], 'r', { vto: 2, kp: 20 }, 'power');
    H.w('U1.out', [40, 15], [40, 16], 'Q1.g'); H.gnd('Q1.s');
    c.sym('K1', 'relay', [52, 8], 'r', { vcoil: 5, rcoil: 70, t_op: 5e-3, t_rel: 3e-3 }, 'spst_no');
    H.w('Q1.d', [45, 11], 'K1.coil-');
    c.two('D1', 'diode', [46, 11], 'u', 6, {});
    H.w('D1.1', 'K1.coil+'); H.lab('VCC', 'K1.coil+');
    H.vsrc('V2', 'vdc', 60, 13, { v: 12 });
    H.w('K1.com', [54, 13], 'V2.0');
    c.two('LP', 'lamp', [58, 5], 'd', 4, { v_rated: 12, p_rated: 5 }, 'lamp');
    H.w('K1.no', 'LP.0'); H.gnd('LP.1');
    H.tp('SET', [15, 10]); H.tp('TEMP', [24, 10]); H.tp('OUT', [38, 17]); H.tp('HEAT', [56, 5]);
    H.i('I coil', 'K1', 'coil+');
  });

  def({ slug: 'strain-gauge-dummy-gauge-temperature-compensation-inamp', category: 'Sensors', name: 'Strain gauge with a dummy gauge for temperature compensation and an instrumentation amplifier',
    description: 'An active 350 Ω strain gauge and an unstrained dummy gauge of the same type share a divider leg, two fixed 350 Ω resistors make the other leg. The dummy gauge sits next to the active one, so a temperature change moves both gauges the same way and cancels. With gauge factor 2 and 1000 microstrain the bridge gives 5 V × 2 × 1000 µε / 4 = 2.5 mV, which an instrumentation amplifier with 124 Ω (gain 400) lifts to 1.0 V.',
    tags: ['strain', 'gauge', 'dummy gauge', 'bridge', 'inamp'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('R1', 'res', [14, 6], 'd', 4, { r: 350 }); H.lab('VCC', 'R1.0');
    c.two('R2', 'res', [14, 10], 'd', 4, { r: 350 }); H.gnd('R2.1');
    c.two('GD', 'strain', [22, 6], 'd', 4, { r0: 350, gf: 2, strain: 0 }); H.lab('VCC', 'GD.0');
    c.two('GA', 'strain', [22, 10], 'd', 4, { r0: 350, gf: 2, strain: 1000 }); H.gnd('GA.1');
    c.sym('U1', 'inamp', [40, 14], 'r', { rf: 24700, rail: 0.05 }, 'rg');
    H.w('GA.0', [26, 10], [26, 11], 'U1.in+');
    H.w('R1.1', [16, 10], [16, 25], [30, 25], [30, 13], 'U1.in-');
    c.two('RG', 'res', [33, 15], 'd', 4, { r: 124 });
    H.w('U1.rg1', 'RG.0'); H.w('U1.rg2', [36, 17], [36, 19], 'RG.1');
    H.lab('VCC', 'U1.v+'); H.w('U1.ref', [39, 23], [41, 23], 'U1.v-'); H.gnd([41, 23]);
    c.two('R9', 'res', [44, 14], 'r', 4, { r: 1000 });
    c.two('C9', 'cap', [48, 14], 'd', 4, { c: 100e-9 }); H.gnd('C9.1');
    H.w('U1.out', 'R9.0'); H.w('R9.1', [52, 14]); H.lab('VOUT', [52, 14]);
    c.vd('BRIDGE', [24, 10], [15, 10]);
    H.tp('VOUT', [50, 14]);
  });

  def({ slug: 'strain-gauge-half-bridge-difference-amplifier', category: 'Sensors', name: 'Half-bridge strain gauge on a bending beam with a discrete difference amplifier',
    description: 'Two strain gauges are bonded to opposite faces of a bending beam: one is stretched and the other compressed by the same amount, so the half bridge gives twice the signal of one gauge. With gauge factor 2 and 500 microstrain the mid-point moves by 2.5 mV from 2.5 V. An op-amp difference amplifier (10 kΩ and 2 MΩ resistors) amplifies the difference between the mid-point and a fixed 2.5 V reference by about 200 (197 with the source resistance of the bridge), so the output is 0.49 V.',
    tags: ['strain', 'gauge', 'half bridge', 'difference amplifier', 'op-amp'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'VCC');
    c.two('R1', 'res', [14, 6], 'd', 4, { r: 350 }); H.lab('VCC', 'R1.0');
    c.two('R2', 'res', [14, 10], 'd', 4, { r: 350 }); H.gnd('R2.1');
    c.two('GT', 'strain', [22, 6], 'd', 4, { r0: 350, gf: 2, strain: -500 }); H.lab('VCC', 'GT.0');
    c.two('GC', 'strain', [22, 10], 'd', 4, { r0: 350, gf: 2, strain: 500 }); H.gnd('GC.1');
    c.sym('U1', 'opamp', [40, 16], 'r', {}, '3pin');
    c.two('RI1', 'res', [31, 15], 'r', 4, { r: 10000 });
    c.two('RI2', 'res', [31, 17], 'r', 4, { r: 10000 });
    c.two('RF', 'res', [36, 10], 'r', 4, { r: 2e6 });
    c.two('RG', 'res', [36, 17], 'd', 4, { r: 2e6 }); H.gnd('RG.1');
    H.w('R1.1', [16, 10], [16, 2], [30, 2], [30, 15], 'RI1.0');
    H.w('GT.1', [25, 10], [25, 17], 'RI2.0');
    H.w('RI1.1', 'U1.in-'); H.w('RI2.1', 'U1.in+');
    H.w([36, 15], 'RF.0'); H.w('RF.1', [46, 10], [46, 16], 'U1.out');
    c.two('R9', 'res', [48, 16], 'r', 4, { r: 1000 });
    c.two('C9', 'cap', [52, 16], 'd', 4, { c: 1e-6 }); H.gnd('C9.1');
    H.w([46, 16], 'R9.0'); H.w('R9.1', [56, 16]); H.lab('VOUT', [56, 16]);
    H.tp('BEAM', [24, 10]); H.tp('REF', [15, 10]); H.tp('VOUT', [54, 16]);
  });

  def({ slug: 'type-k-thermocouple-cold-junction-compensation-lm35', category: 'Sensors', name: 'Type K thermocouple amplifier with cold-junction compensation from a temperature sensor',
    description: 'A type K thermocouple makes 41 µV per degree of difference between its hot end and the terminals on the board. An LM35 class sensor on the board (10 mV per degree) feeds a 410 Ω and 100 kΩ divider that adds 40.8 µV per degree of board temperature in series with the thermocouple, so the sum follows the hot-end temperature alone. An amplifier with gain 244 gives about 10 mV per degree: 300 degrees reads 2.98 V, with the board at 25 degrees and also with the board at 40.',
    tags: ['tcouple', 'thermocouple', 'cold junction', 'asensor', 'lm35'],
    sim: sim(5e-3, 5e-4, 1e-5, 12) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 12 }, 'V12');
    c.sym('U1', 'asensor', [14, 12], 'r', { x: 25, sens: 0.01, offset: 0 }, 'temp');
    H.lab('V12', 'U1.vcc'); H.gnd('U1.gnd');
    c.two('R1', 'res', [20, 12], 'r', 4, { r: 100000 });
    c.two('R2', 'res', [24, 12], 'd', 4, { r: 410 }); H.gnd('R2.1');
    H.w('U1.out', 'R1.0');
    c.two('T1', 'tcouple', [28, 12], 'd', 4, { t_hot: 300, t_cold: 25, r: 10 }, 'K');
    H.w('T1.1', [26, 16], [26, 12], 'R2.0');
    c.sym('U2', 'opamp', [38, 12], 'r', { rail: 0.05 }, '5pin');
    H.lab('V12', 'U2.v+'); H.gnd('U2.v-');
    H.w('T1.0', [30, 12], [30, 13], 'U2.in+');
    H.w('U2.in-', [33, 11], [33, 5]);
    c.two('RG', 'res', [29, 9], 'r', 4, { r: 100 }); H.gnd('RG.0');
    c.two('RF', 'res', [33, 5], 'r', 4, { r: 24300 });
    H.w('RG.1', [33, 9]);
    H.w('RF.1', [44, 5], [44, 12], 'U2.out');
    H.w('U2.out', [47, 12]); H.lab('VOUT', [47, 12]);
    H.tp('BOARD', [19, 12]); H.tp('COMP', [25, 12]); H.tp('VIN', [30, 12]); H.tp('VOUT', [45, 12]);
  });
}
