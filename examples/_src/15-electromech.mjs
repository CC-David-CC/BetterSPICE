import { vert, horz } from './_h.mjs';
import { D1N4148, Q2N3904, IRLZ44N } from './_models.mjs';

// Relay symbols (origin O, 'r'): coil+ (O.x-2, O.y-3), coil- (O.x-2, O.y+3); pole p (0-based), B = O.x+1+4p:
// nc (B, O.y-3), no (B+2, O.y-3), com (B+1, O.y+3). Single-throw poles: contact straight above com.
// Dual-coil latching relay: set+ (O.x-4, O.y-3), set- (O.x-4, O.y+3), reset+ (O.x-2, O.y-3), reset- (O.x-2, O.y+3).
// NPN 'r' at centre C: c (C.x+1, C.y-2), b (C.x-2, C.y), e (C.x+1, C.y+2).
const RELAY5 = { vcoil: 5, rcoil: 70, ron: 0.05, t_op: 5e-3, t_rel: 3e-3 };
const RELAY12 = { vcoil: 12, rcoil: 400, ron: 0.05, t_op: 6e-3, t_rel: 4e-3 };

export default function (def) {
  const cat = 'Electromechanical';

  def({ slug: 'relay-driver-flyback', category: cat, name: 'Relay driver with flyback diode',
    description: 'Q1 switches the 5 V relay coil from a 0/5 V logic signal (20 ms on, 20 ms off). The contact moves about 5 ms after the coil current rises: the green LED on NO lights, the red LED on NC goes out. At turn-off D1 catches the coil current, so the collector only rises to about 5.7 V instead of a kilovolt spike. Delete D1 to see why it is there.',
    sim: { dt: 1e-5, speed: 0.02, vRange: 6, simulate: { stop: 0.08, maxStep: 2e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 20, { v: 5 });
    c.wire([2, 2], [12, 2]);
    c.label('V5', [2, 2]);
    c.sym('K1', 'relay', [14, 10], 'r', RELAY5, 'spdt'); // coil+ (12,7) coil- (12,13) com (16,13) no (17,7) nc (15,7)
    c.wire([12, 2], [12, 7]);
    c.add('D1', 'diode', [[9, 13], [9, 9]], D1N4148, 'signal');
    c.wire([9, 9], [9, 7], [12, 7]);
    c.wire([9, 13], [12, 13]);
    c.wire([12, 13], [12, 15]);
    c.sym('Q1', 'npn', [11, 17], 'r', Q2N3904); // c (12,15) b (9,17) e (12,19)
    c.wire([12, 19], [12, 20]);
    horz(c, 'RB', 'res', 17, 5, 9, { r: 1000 });
    c.add('VIN', 'vpulse', [[5, 17], [5, 20]], { v1: 0, v2: 5, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 0.02, period: 0.04 });
    c.wire([2, 20], [28, 20]);
    c.gnd([20, 20]);
    // contacts: COM from 5 V, NO -> green LED, NC -> red LED
    c.wire([16, 13], [16, 15]); c.label('V5', [16, 15]);
    c.wire([17, 7], [17, 5], [24, 5]);
    vert(c, 'R1', 'res', 24, 5, 11, { r: 330 });
    vert(c, 'D2', 'led', 24, 11, 20, { color: 'green' });
    c.wire([15, 7], [15, 3], [28, 3]);
    vert(c, 'R2', 'res', 28, 3, 11, { r: 330 });
    vert(c, 'D3', 'led', 28, 11, 20, { color: 'red' });
    c.label('COIL', [12, 13]).label('NO', [24, 5]).label('NC', [28, 3]);
    c.v('V collector', [12, 13]).v('V in', [5, 17]).i('I coil', 'K1', 'coil+').i('I green (NO)', 'D2').i('I red (NC)', 'D3');
  });

  def({ slug: 'latching-relay-set-reset', category: cat, name: 'Latching relay: set and reset buttons',
    description: 'A dual-coil latching relay keeps its contact position with no coil power. Press SET (SW1) and the contact flips to NO: the green LED lights and stays lit after you release the button, drawing nothing from the coil supply. Press RESET (SW2) to flip it back to NC (red LED). Watch I set / I reset: current flows only while a button is held.',
    sim: { dt: 1e-5, speed: 0.05, vRange: 6, simulate: { stop: 0.05, maxStep: 5e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 18, { v: 5 });
    c.wire([2, 2], [12, 2]);
    c.label('V5', [2, 2]);
    c.sym('SW1', 'sw', [6, 4], 'd', { ron: 0.02 }, 'push_no');  // com (6,2) a (6,6)
    c.sym('SW2', 'sw', [12, 4], 'd', { ron: 0.02 }, 'push_no'); // com (12,2) a (12,6)
    c.sym('K1', 'relay_latch', [14, 10], 'r', { vcoil: 5, rcoil: 125, t_op: 3e-3, pulse_min: 10e-3, state: 0 }, 'dual_coil');
    // set+ (10,7) set- (10,13) reset+ (12,7) reset- (12,13) com (16,13) no (17,7) nc (15,7)
    c.wire([6, 6], [6, 7], [10, 7]);
    c.wire([12, 6], [12, 7]);
    c.wire([10, 13], [10, 18]);
    c.wire([12, 13], [12, 18]);
    c.wire([2, 18], [28, 18]);
    c.gnd([20, 18]);
    c.wire([16, 13], [16, 15]); c.label('V5', [16, 15]);
    c.wire([17, 7], [17, 5], [24, 5]);
    vert(c, 'R1', 'res', 24, 5, 11, { r: 330 });
    vert(c, 'D1', 'led', 24, 11, 18, { color: 'green' });
    c.wire([15, 7], [15, 3], [28, 3]);
    vert(c, 'R2', 'res', 28, 3, 11, { r: 330 });
    vert(c, 'D2', 'led', 28, 11, 18, { color: 'red' });
    c.label('NO', [24, 5]).label('NC', [28, 3]);
    c.v('NO side', [24, 5]).v('NC side', [28, 3]).i('I set', 'SW1').i('I reset', 'SW2').i('I green', 'D1').i('I red', 'D2');
  });

  def({ slug: 'dpdt-motor-reversing', category: cat, name: 'DPDT relay reversing a DC motor',
    description: 'The two poles of K1 swap the motor leads between +12 V and ground. Every 0.4 s Q1 energises the coil and the motor runs the other way: watch the motor current jump to a large negative value (plug braking, back-EMF adds to the supply) and the speed reverse through zero. D1 clamps the coil at turn-off. RS + CS absorb the motor inductance current while the contacts travel (delete them to see a 170 V spike).',
    sim: { dt: 2e-5, speed: 0.1, vRange: 12, simulate: { stop: 1.2, maxStep: 1e-4 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 5, 23, { v: 12 });
    c.label('V12', [2, 5]);
    c.sym('K1', 'relay', [14, 12], 'r', RELAY12, 'dpdt');
    // coil+ (12,9) coil- (12,15) com1 (16,15) no1 (17,9) nc1 (15,9) com2 (20,15) no2 (21,9) nc2 (19,9)
    c.wire([12, 9], [12, 7]); c.label('V12', [12, 7]);
    c.add('D1', 'diode', [[9, 15], [9, 9]], D1N4148, 'signal');
    c.wire([9, 9], [12, 9]);
    c.wire([9, 15], [12, 15]);
    c.wire([12, 15], [12, 17]);
    c.sym('Q1', 'npn', [11, 19], 'r', Q2N3904); // c (12,17) b (9,19) e (12,21)
    c.wire([12, 21], [12, 23]);
    horz(c, 'RB', 'res', 19, 5, 9, { r: 2200 });
    c.add('VIN', 'vpulse', [[5, 19], [5, 23]], { v1: 0, v2: 5, delay: 0.4, rise: 1e-5, fall: 1e-5, width: 0.4, period: 0.8 });
    c.wire([2, 23], [12, 23]);
    c.gnd([8, 23]);
    // contact pole 1: NO = +12 V, NC = ground; pole 2 the other way round
    c.wire([17, 9], [17, 7]); c.label('V12', [17, 7]);
    c.wire([15, 9], [15, 7]); c.gnd([15, 7]);
    c.wire([21, 9], [21, 7]); c.gnd([21, 7]);
    c.wire([19, 9], [19, 7]); c.label('V12', [19, 7]);
    c.wire([16, 15], [16, 19]);
    c.wire([20, 15], [20, 19]);
    c.add('M1', 'dcmotor', [[16, 19], [20, 19]], { v_rated: 12, rpm_noload: 6000, i_stall: 2, i_noload: 0.1, tau_mech: 0.05 }, 'brushed');
    // RC snubber: gives the motor inductance a path while the contacts are in flight
    c.wire([16, 19], [16, 22]); c.wire([20, 19], [20, 22]);
    c.add('RS', 'res', [[16, 22], [18, 22]], { r: 47 });
    c.add('CS', 'cap', [[18, 22], [20, 22]], { c: 1e-6 });
    c.label('MA', [16, 19]).label('MB', [20, 19]);
    c.v('Motor A', [16, 19]).v('Motor B', [20, 19]).i('I motor', 'M1').i('I coil', 'K1', 'coil+');
  });

  def({ slug: 'mux-scanner-4051', category: cat, name: '4051 analog mux scanning eight inputs',
    description: 'A 74HC161 counter clocked at 1 kHz steps the select lines S0–S2 of a 4051 8:1 analog mux. The mux connects one tap of the resistor ladder at a time to Z, so V Z walks down an 8-step staircase from 4.4 V to 0.56 V and starts over every 8 ms, like a microcontroller scanning eight sensors with one ADC pin.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 5, simulate: { stop: 0.02, maxStep: 5e-6 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 2, 29, { v: 5 });
    c.wire([2, 2], [38, 2]);
    c.label('V5', [2, 2]);
    // resistor ladder: nine 1 kOhm resistors, taps Y0 (top, 8/9 of 5 V) ... Y7 (1/9)
    c.wire([8, 2], [8, 7]);
    c.add('RL0', 'res', [[8, 7], [8, 9]], { r: 1000 });
    for (let k = 0; k < 7; k++) c.add('RL' + (k + 1), 'res', [[8, 9 + 2 * k], [8, 11 + 2 * k]], { r: 1000 });
    c.add('RL8', 'res', [[8, 23], [8, 25]], { r: 1000 });
    c.wire([8, 25], [8, 29]);
    c.sym('U1', 'amux', [20, 16], 'r', { ron: 100, family: 'hc' }, '1x8');
    // y0..y7 (16, 9..23), z (24,12) s0 (24,14) s1 (24,16) s2 (24,18) en (24,20) vdd (20,5) vss (19,27) vee (21,27)
    for (let k = 0; k < 8; k++) c.wire([8, 9 + 2 * k], [16, 9 + 2 * k]);
    c.wire([20, 5], [20, 2]);
    c.wire([19, 27], [19, 29]); c.wire([21, 27], [21, 29]);
    c.wire([24, 20], [26, 20]); c.gnd([26, 20]);
    for (const [k, y] of [[0, 14], [1, 16], [2, 18]]) { c.wire([24, y], [26, y]); c.label('S' + k, [26, y]); }
    c.wire([24, 12], [28, 12]);
    vert(c, 'RZ', 'res', 28, 12, 29, { r: 100e3 });
    // counter 74HC161: nclr (33,8) clk (33,10) a..d (33,12..18) enp (33,20) nload (33,22) ent (33,24) gnd (38,28) vcc (38,4)
    // qd (43,12) qc (43,14) qb (43,16) qa (43,18) rco (43,20)
    c.sym('U2', 'logic', [38, 16], 'r', { family: 'hc' }, '161');
    c.wire([38, 4], [38, 2]);
    c.wire([33, 8], [31, 8], [31, 2]);
    c.wire([33, 10], [30, 10]);
    c.add('VCLK', 'vpulse', [[30, 10], [30, 14]], { v1: 0, v2: 5, rise: 1e-8, fall: 1e-8, width: 5e-4, period: 1e-3 });
    c.gnd([30, 14]);
    for (const y of [12, 14, 16, 18]) c.wire([33, y], [32, y]);
    c.wire([32, 12], [32, 18]); c.gnd([32, 18]);
    for (const y of [20, 22, 24]) c.wire([33, y], [32, y]);
    c.wire([32, 20], [32, 24]); c.label('V5', [32, 24]);
    c.wire([38, 28], [38, 29]);
    c.wire([2, 29], [38, 29]);
    c.gnd([14, 29]);
    for (const [k, y] of [[0, 18], [1, 16], [2, 14]]) { c.wire([43, y], [45, y]); c.label('S' + k, [45, y]); }
    c.label('QD', [43, 12]).label('RCO', [43, 20]);
    c.label('Z', [28, 12]);
    c.v('V Z', [28, 12]).v('S0', [26, 14]).v('S1', [26, 16]).v('S2', [26, 18]).v('Clock', [30, 10]);
  });

  def({ slug: 'optocoupler-isolated-switch', category: cat, name: 'Optocoupler isolated MOSFET switch',
    description: 'A 5 V logic pulse drives the PC817 LED through R1 (about 11 mA). The phototransistor, on the 12 V side, pulls the MOSFET gate up through its emitter resistor RE and the 12 V LED load turns on, with no wire between the two sides other than the shared ground the simulator needs. Watch V gate follow V in with the opto’s few-µs delay.',
    sim: { dt: 1e-6, speed: 2e-3, vRange: 12, simulate: { stop: 4e-3, maxStep: 2e-6 } } }, c => {
    c.add('VIN', 'vpulse', [[2, 7], [2, 11]], { v1: 0, v2: 5, delay: 2e-4, rise: 1e-7, fall: 1e-7, width: 1e-3, period: 2e-3 });
    c.wire([2, 11], [2, 13], [7, 13]);
    horz(c, 'R1', 'res', 7, 2, 7, { r: 330 });
    c.sym('U1', 'opto', [10, 8], 'r', { ctr: 1, vf: 1.2 }, 'transistor'); // anode (7,7) cathode (7,9) collector (13,7) emitter (13,9)
    c.wire([7, 9], [7, 13]);
    c.gnd([5, 13]);
    // 12 V side
    c.wire([13, 7], [13, 2], [30, 2]);
    c.wire([13, 9], [13, 11]);
    vert(c, 'RE', 'res', 13, 11, 17, { r: 10e3 });
    c.wire([13, 11], [17, 11], [17, 13]);
    c.sym('M1', 'nmos', [19, 13], 'r', IRLZ44N, 'power'); // d (20,11) g (17,13) s (20,15)
    c.wire([20, 15], [20, 17]);
    c.add('RL', 'res', [[20, 2], [20, 6]], { r: 1000 });
    c.add('D1', 'led', [[20, 6], [20, 10]], { color: 'yellow' });
    c.wire([20, 10], [20, 11]);
    vert(c, 'V12', 'vdc', 30, 2, 17, { v: 12 });
    c.wire([13, 17], [30, 17]);
    c.gnd([25, 17]);
    c.label('VIN', [2, 7]).label('GATE', [17, 11]);
    c.v('V in', [2, 7]).v('V gate', [17, 11]).v('V drain', [20, 11]).i('I LED in', 'U1', 'anode').i('I load', 'D1');
  });

  def({ slug: 'ntc-thermal-shutdown', category: cat, name: 'NTC thermal shutdown with relay',
    description: 'RT1 (10 kΩ NTC, β 3950) and RB1 divide 12 V. The comparator trips when V sense rises above the 6 V reference, which happens when the thermistor itself reaches 49.9 °C (hand: 3600 Ω = 10 kΩ · exp(3950 · (1/T − 1/298.15)) gives 323.1 K). The model\'s self-heating (about 10 mW, +5 K) puts that at an ambient t_amb of 45 °C. RT1 is set to 60 °C, so the comparator output is low, Q1 and the relay are off and the heater load RH is cut. Drag RT1’s ambient temperature (t_amb) below about 44 °C and the relay pulls in again (0.2 V hysteresis on V sense: 5.9 V).',
    sim: { dt: 1e-5, speed: 0.05, vRange: 12, simulate: { stop: 0.05, maxStep: 5e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 4, 22, { v: 12 });
    c.label('V12', [2, 4]);
    c.wire([2, 4], [8, 4]);
    vert(c, 'RT1', 'ntc', 8, 4, 11, { r25: 10e3, beta: 3950, t_amb: 60 }, { variant: 'sensor' });
    vert(c, 'RB1', 'res', 8, 11, 22, { r: 3600 });
    vert(c, 'R2', 'res', 5, 4, 13, { r: 10e3 });
    vert(c, 'R3', 'res', 5, 13, 22, { r: 10e3 });
    c.label('VREF', [5, 13]);
    c.sym('U1', 'comparator', [15, 12], 'r', { hyst: 0.2, tpd: 1e-6 }); // in+ (12,13) in- (12,11) out (18,12) v+ (15,10) v- (15,14)
    c.wire([8, 11], [12, 11]);
    c.wire([12, 13], [11, 13]); c.label('VREF', [11, 13]);
    c.wire([15, 10], [15, 8]); c.label('V12', [15, 8]);
    c.wire([15, 14], [15, 16]); c.gnd([15, 16]);
    horz(c, 'RB', 'res', 12, 18, 22, { r: 4700 });
    c.sym('Q1', 'npn', [24, 12], 'r', Q2N3904); // c (25,10) b (22,12) e (25,14)
    c.wire([25, 14], [25, 22]);
    c.sym('K1', 'relay', [27, 5], 'r', RELAY12, 'spst_no'); // coil+ (25,2) coil- (25,8) com (29,8) no (29,2)
    c.wire([25, 8], [25, 10]);
    c.add('D1', 'diode', [[22, 8], [22, 2]], D1N4148, 'signal');
    c.wire([22, 2], [25, 2]); c.wire([22, 8], [25, 8]);
    c.label('V12', [22, 2]);
    c.wire([29, 8], [29, 10]); c.label('V12', [29, 10]);
    c.wire([29, 2], [33, 2]);
    vert(c, 'RH', 'res', 33, 2, 22, { r: 24 });
    c.wire([2, 22], [33, 22]);
    c.gnd([12, 22]);
    c.label('SENSE', [8, 11]).label('HEATER', [33, 2]);
    c.v('V sense', [8, 11]).v('V ref', [5, 13]).v('Comparator out', [18, 12]).i('I heater', 'RH').i('I coil', 'K1', 'coil+');
  });

  def({ slug: 'pptc-short-circuit', category: cat, name: 'Resettable PTC fuse tripping on a short',
    description: 'F1 (PPTC, 0.5 A hold, 1 A trip) feeds a 47 Ω load from 12 V. At 2 s the fault switch S1 shorts the output: a peak of about 28 A flows for a few milliseconds (about 7 ms above 5 A) until the polymer heats past its switching point, then F1 jumps to a high resistance and only a trickle keeps it hot. The short is removed at 4 s, but like a real polyfuse F1 stays latched: the load current alone keeps it hot (V load about 1 V). Only when the supply is switched off (5 to 6.5 s) does it cool down and reset, and the load gets its 12 V back.',
    sim: { dt: 1e-4, speed: 1, vRange: 12, simulate: { stop: 10, maxStep: 2e-3 } } }, c => {
    vert(c, 'VCC', 'vpwl', 2, 2, 14, { points: [[0, 12], [5, 12], [5.001, 0], [6.5, 0], [6.501, 12], [10, 12]] });
    horz(c, 'F1', 'pptc', 2, 2, 10, { ihold: 0.5, itrip: 1, r_min: 0.15, r1max: 0.6, t_trip: 0.1, vmax: 30 });
    c.wire([10, 2], [20, 2], [20, 6]);
    vert(c, 'RL', 'res', 14, 2, 14, { r: 47 });
    c.sym('S1', 'vswitch', [20, 8], 'd', { von: 1, voff: 0, ron: 0.05, roff: 1e9 }); // a (20,6) b (20,10) c+ (18,7) c- (18,9)
    c.wire([20, 10], [20, 14]);
    c.wire([18, 7], [17, 7]);
    c.add('VF', 'vpwl', [[17, 7], [17, 11]], { points: [[0, 0], [2, 0], [2.001, 5], [4, 5], [4.001, 0], [10, 0]] });
    c.wire([18, 9], [18, 11]); c.wire([17, 11], [18, 11]);
    c.gnd([18, 11]);
    c.wire([2, 14], [20, 14]);
    c.gnd([8, 14]);
    c.label('VLOAD', [14, 2]);
    c.v('V load', [14, 2]).vd('V across F1', [2, 2], [10, 2]).i('I F1', 'F1').i('I short', 'S1', 'a');
  });

  def({ slug: 'dip-switch-decoder-138', category: cat, name: 'DIP-switch address into a 74HC138 decoder',
    description: 'Switches 1–3 of the DIP switch set the address A, B, C (pulled down by R1–R3 when open). The 74HC138 pulls the matching output low and that LED lights. The switch is set to 1 + 4 = address 5, so LED Y5 is on. Click the switches to change the address. Switch 4 drives G2A and disables the decoder (all LEDs off).',
    sim: { dt: 1e-6, speed: 1e-3, vRange: 5, simulate: { stop: 1e-3, maxStep: 1e-5 } } }, c => {
    vert(c, 'VCC', 'vdc', 2, 3, 25, { v: 5 });
    c.label('V5', [2, 3]);
    c.sym('SW1', 'sw', [8, 10], 'r', { state: 5, ron: 0.05 }, 'dip4'); // com1..4 (6, 7/9/11/13) a1..4 (10, 7/9/11/13)
    c.wire([6, 7], [6, 9]); c.wire([6, 9], [6, 11]); c.wire([6, 11], [6, 13]);
    c.wire([6, 7], [6, 3]); c.label('V5', [6, 3]);
    c.sym('U1', 'logic', [22, 12], 'r', { family: 'hc' }, '138');
    // a (19,7) b (19,9) c (19,11) ng2a (19,13) ng2b (19,15) g1 (19,17) ny7..ny0 (25, 5..19) gnd (22,23) vcc (22,1)
    for (const y of [7, 9, 11, 13]) c.wire([10, y], [19, y]);
    c.label('A', [10, 7]).label('B', [10, 9]).label('C', [10, 11]).label('G2A', [10, 13]);
    c.label('V5', [19, 17]);
    c.wire([19, 15], [18, 15], [18, 25]);
    c.label('V5', [22, 1]);
    c.wire([22, 23], [22, 25]);
    // pull-downs
    ['A', 'B', 'C', 'G2A'].forEach((n, k) => {
      const x = 6 + 3 * k;
      c.wire([x, 17], [x, 18]); c.label(n, [x, 17]);
      vert(c, 'R' + (k + 1), 'res', x, 18, 25, { r: 10e3 });
    });
    c.wire([2, 25], [28, 25]);
    c.gnd([28, 25]);
    // one LED per output: V5 -> R -> LED -> /Yk
    for (let k = 0; k < 8; k++) {
      const y = 19 - 2 * k;
      c.wire([25, y], [27, y]);
      c.add('D' + k, 'led', [[31, y], [27, y]], { color: 'green' });
      c.add('RD' + k, 'res', [[31, y], [35, y]], { r: 680 });
      if (k < 7) c.wire([35, y], [35, y - 2]);
    }
    c.wire([35, 5], [35, 3]); c.label('V5', [35, 3]);
    c.v('A', [10, 7]).v('B', [10, 9]).v('C', [10, 11]).v('/Y5', [25, 9]).i('I LED Y5', 'D5');
  });
}
