import { withLay } from './_lay.mjs';

// 0.9.0 examples run, agent EX1: controlled sources, sensors and protection parts that had no example.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'ccvs-current-to-voltage-converter', category: 'Basics', name: 'Current-controlled voltage source as a current to voltage converter',
    description: 'A current-controlled voltage source (CCVS) with a transresistance of 100 Ω turns a current into a voltage: its sense port is an ideal ammeter in the path of a 10 mA, 50 Hz current, and the output is 100 Ω times that current, a 1 V amplitude sine. The sense port adds no voltage drop, unlike a shunt resistor.',
    tags: ['ccvs', 'transresistance', 'dependent source'],
    sim: sim(40e-3, 4e-3, 1e-4, 1.5) }, L => {
    L.two('I1', 'isin', [4, 8], 'd', 4, { amp: 10e-3, freq: 50 }, undefined, ['IN', 'GND']);
    L.sym('X1', 'ccvs', [20, 14], 'r', { rt: 100 }, undefined, ['OUT', 'GND', 'IN', 'SN']);
    L.two('RS', 'res', [14, 22], 'd', 4, { r: 47 }, undefined, ['SN', 'GND']);
    L.two('RL', 'res', [32, 12], 'd', 4, { r: 10000 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'SN', 'OUT');
  });

  def({ slug: 'cccs-current-mirror-gain-10-led', category: 'Basics', name: 'Current-controlled current source: a 1 mA signal drives a 10 mA LED',
    description: 'A current-controlled current source (CCCS) multiplies the current through its sense port by 10. A 5 kΩ resistor from 5 V sets 1 mA through the sense port, and the source pulls 10 mA through the LED and its 220 Ω resistor, independent of the LED voltage. It is a current amplifier with a gain of 10.',
    tags: ['cccs', 'current gain', 'dependent source'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.vdc('V5', 3, 4, 5, 'VCC');
    L.two('R1', 'res', [14, 8], 'd', 5, { r: 5000 }, undefined, ['VCC', 'IN']);
    L.two('R2', 'res', [24, 8], 'd', 4, { r: 220 }, undefined, ['VCC', 'A']);
    L.two('D1', 'led', [24, 12], 'd', 4, { color: 'green' }, undefined, ['A', 'K']);
    L.sym('X1', 'cccs', [20, 20], 'r', { gain: 10 }, undefined, ['K', 'GND', 'IN', 'GND']);
    probes(L, 'IN', 'K');
    L.probeI('I led', 'D1');
  });

  def({ slug: 'vccs-gm-c-integrator-triangle', category: 'Basics', name: 'Voltage-controlled current source and a capacitor make an integrator',
    description: 'A voltage-controlled current source with a transconductance of 1 mS charges a 1 µF capacitor. A ±0.1 V square wave at 100 Hz drives ±100 µA into it, so the capacitor voltage ramps up and down: a triangle wave of 0.5 V peak to peak, 0.1 V per millisecond, starting from zero. A 10 MΩ resistor gives the node a DC path.',
    tags: ['vccs', 'transconductance', 'integrator'],
    sim: sim(30e-3, 3e-3, 2e-5, 1) }, L => {
    L.vpl('V1', 3, 4, 'IN', [[0, 0], [0.0001, 0.1], [0.005, 0.1], [0.005, -0.1], [0.01, -0.1], [0.0101, 0.1], [0.015, 0.1], [0.015, -0.1], [0.02, -0.1], [0.0201, 0.1], [0.025, 0.1], [0.025, -0.1], [0.03, -0.1]]);
    L.sym('G1', 'vccs', [20, 14], 'r', { gm: 1e-3 }, undefined, ['GND', 'OUT', 'IN', 'GND']);
    L.two('C1', 'cap', [32, 12], 'd', 4, { c: 1e-6 }, undefined, ['OUT', 'GND']);
    L.two('RB', 'res', [38, 12], 'd', 4, { r: 10e6 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'ota-voltage-controlled-amplifier', category: 'Audio', name: 'Voltage-controlled amplifier with an LM13700-style OTA',
    description: 'An operational transconductance amplifier turns its input voltage into a current Iabc × tanh(Vin / 52 mV), so its gain is set by the bias current at the Iabc pin. A 5 V control voltage through 10 kΩ gives about 1.9 mA, and a 5 mV, 1 kHz input produces a current across the 10 kΩ load of about 1.8 V peak. Change the control voltage and the gain follows.',
    tags: ['ota', 'vca', 'lm13700'],
    sim: sim(5e-3, 5e-4, 5e-6, 5) }, L => {
    L.label('VP'); L.label('VN'); L.label('CTL'); L.label('IABC'); L.label('SIG'); L.vdc('VP', 3, 4, 15, 'VP'); L.vdc('VN', 9, 4, -15, 'VN'); L.vdc('VC', 15, 4, 5, 'CTL');
    L.vsn('VI', 21, 4, 'SIG', { amp: 5e-3, freq: 1000 });
    L.two('RC', 'res', [30, 8], 'd', 5, { r: 10000 }, undefined, ['CTL', 'IABC']);
    L.sym('U1', 'ota', [44, 16], 'r', {}, undefined, ['SIG', 'GND', 'IABC', 'OUT', 'VP', 'VN']);
    L.two('RL', 'res', [56, 14], 'd', 5, { r: 10000 }, undefined, ['OUT', 'GND']);
    probes(L, 'SIG', 'OUT');
  });

  def({ slug: 'thermocouple-type-j-inamp-single-supply', category: 'Sensors', name: 'Type J thermocouple read by an instrumentation amplifier from 5 V',
    description: 'A type J thermocouple makes about 51 µV per degree between the hot junction and the cold junction on the board. At 200 degrees with the board at 25 degrees the difference is 9.5 mV, and an instrumentation amplifier with a gain of 100 turns it into 0.95 V. The cold-junction temperature is a separate error that a real design must measure and add.',
    tags: ['tcouple', 'thermocouple', 'inamp'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.supply(3, 4);
    L.two('T1', 'tcouple', [18, 8], 'd', 4, { t_hot: 200, t_cold: 25 }, 'J', ['TP', 'GND']);
    L.sym('U1', 'inamp', [38, 14], 'r', { gain: 100, rail: 0.05 }, 'fixed', ['TP', 'GND', 'GND', 'OUT', 'VCC', 'GND']);
    L.ledh('D1', 46, 14, 'OUT', 'green', 4700);
    probes(L, 'TP', 'OUT');
  });

  def({ slug: 'hall-switch-door-sensor-led', category: 'Sensors', name: 'Hall switch as a door sensor with an indicator LED',
    description: 'A unipolar Hall switch (A3144 style) has an open-drain output that is pulled low when a magnetic field above 10 mT is present. A magnet on the door brings it near the sensor, the output goes low and the LED lights through its resistor. A 10 kΩ pull-up gives a clean logic level for a controller.',
    tags: ['hall', 'magnet', 'door sensor'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.supply(3, 4);
    L.two('RP', 'res', [16, 8], 'd', 4, { r: 10000 }, undefined, ['VCC', 'OUT']);
    L.sym('H1', 'hall', [28, 14], 'r', { b: 20, bop: 10, brp: 7 }, 'switch', ['VCC', 'GND', 'OUT']);
    L.ledl('D1', 36, 8, 'OUT', 'green', 1000);
    probes(L, 'OUT');
  });

  def({ slug: 'acs712-overcurrent-comparator', category: 'Sensors', name: 'Hall current sensor with an overcurrent comparator',
    description: 'An ACS712-5B style sensor outputs 2.5 V plus 185 mV per ampere. A comparator trips an alarm LED when the output passes 3.2 V, that is when the current passes 3.8 A. With a 3 A load the output is 3.05 V and the alarm is off. At 5 A it is 3.43 V and the alarm is on.',
    tags: ['isense_hall', 'acs712', 'overcurrent'],
    sim: sim(5e-3, 5e-4, 1e-5, 5) }, L => {
    L.supply(3, 4); L.vdc('VT', 9, 4, 3.2, 'THR');
    L.two('I1', 'idc', [15, 4], 'd', 4, { i: 3 }, undefined, ['IPP', 'IPN']);
    L.sym('U1', 'isense_hall', [32, 22], 'r', { sens: 0.185 }, undefined, ['IPP', 'IPN', 'VCC', 'GND', 'OUT', 'FILT']);
    L.two('CF', 'cap', [40, 30], 'd', 3, { c: 1e-9 }, undefined, ['FILT', 'GND']);
    L.two('RN', 'res', [22, 30], 'd', 2, { r: 0.01 }, undefined, ['IPN', 'GND']);
    L.sym('C1', 'comparator', [52, 22], 'r', {}, undefined, ['OUT', 'THR', 'ALARM', 'VCC', 'GND']);
    L.ledh('D1', 60, 22, 'ALARM', 'red', 470);
    probes(L, 'OUT', 'ALARM');
  });

  def({ slug: 'csa-low-side-shunt-monitor-gain-50', category: 'Power management', name: 'Current-sense amplifier on a 10 mΩ shunt, gain 50',
    description: 'An INA180-class current-sense amplifier measures the voltage across a 10 mΩ shunt in the supply line of a 12 V load. With 2 A flowing the shunt drops 20 mV and the amplifier, with a gain of 50, outputs 0.99 V, a reading of 0.5 V per ampere that an ADC can use. The common-mode voltage of 12 V is no problem for the part.',
    tags: ['csa', 'current sense', 'shunt'],
    sim: sim(5e-3, 5e-4, 1e-5, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'VBAT'); L.vdc('V5', 9, 4, 5, 'VS');
    L.two('RS', 'res', [18, 8], 'r', 6, { r: 0.01 }, undefined, ['VBAT', 'LOAD']);
    L.two('RL', 'res', [32, 12], 'd', 5, { r: 6 }, undefined, ['LOAD', 'GND']);
    L.sym('U1', 'csa', [30, 24], 'r', { gain: 50 }, 'uni', ['VBAT', 'LOAD', 'OUT', 'VS', 'GND']);
    L.two('CO', 'cap', [44, 24], 'd', 4, { c: 10e-9 }, undefined, ['OUT', 'GND']);
    probes(L, 'LOAD', 'OUT');
  });

  def({ slug: 'ptc-resettable-overcurrent-limiter', category: 'Protection', name: 'PTC thermistor as a self-resetting overcurrent limiter',
    description: 'A ceramic PTC thermistor of 2 Ω in series with a 10 Ω load passes the normal 1 A without heating much. When the load is shorted at 5 s the current jumps, the PTC heats within a second past its switching temperature and its resistance climbs by orders of magnitude, so the fault current falls from a 5.9 A peak to 0.31 A within a second or two and stays there until the short is removed and the part cools.',
    tags: ['ptc', 'overcurrent', 'resettable'],
    sim: sim(20, 2, 0.01, 12) }, L => {
    L.vdc('V12', 3, 4, 12, 'VCC');
    L.vpl('VF', 9, 4, 'FAULT', [[0, 0], [5, 0], [5.001, 5], [20, 5]]);
    L.two('PT', 'ptc', [20, 8], 'r', 6, { r25: 2, t_c: 80, slope: 0.15, dissipation: 0.05, tau: 5 }, 'switching', ['VCC', 'LOAD']);
    L.two('RL', 'res', [34, 12], 'd', 5, { r: 10 }, undefined, ['LOAD', 'GND']);
    L.sym('S1', 'vswitch', [44, 12], 'r', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 }, undefined, ['LOAD', 'GND', 'FAULT', 'GND']);
    probes(L, 'LOAD', 'FAULT');
    L.probeI('I load', 'PT');
  });
}
