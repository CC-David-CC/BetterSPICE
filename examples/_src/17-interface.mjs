import { vert, horz } from './_h.mjs';
import { BSS138 } from './_models.mjs';

// rs485 (O): ro (-3,-3) nre (-3,-1) de (-3,1) di (-3,3) gnd (0,7) a (3,-1) b (3,1) vcc (0,-7); 'ml' mirrors x.
// can:5v (O): txd (-4,-2) rxd (-4,0) s (-4,2) vcc (0,-6) gnd (0,6) vref (4,-2) canl (4,0) canh (4,2)
// lvlshift:txs2 (O): vcca (-1,-6) vccb (1,-6) oe (-3,-2) gnd (0,6) a1 (-3,0) a2 (-3,2) b1 (3,-1) b2 (3,1)
// isolator:2ch (O): vcc1 (-1,-5) ina (-3,-1) inb (-3,1) gnd1 (-1,5) gnd2 (1,5) outb (3,-1) outa (3,1) vcc2 (1,-5)

export default function (def) {
  const cat = 'Interface';

  def({ slug: 'rs485-link', category: cat, name: 'RS-485 half-duplex link',
    description: 'U1 drives the bus (DE high) with a 500 kbit/s test pattern; U2 listens (nRE low). The driver (2 V into 54 Ω, here 60 Ω of terminations through its 25 Ω output) puts about ±1.1 V of differential signal on A/B, and U2’s receiver turns it back into logic at RX. Watch A − B swing symmetrically around 2.5 V common mode while RX copies TX about 0.11 µs later (measured at the 50 % points; a 3.3 V transceiver is specified at tens of ns).',
    sim: { dt: 1e-9, speed: 2e-6, vRange: 5, simulate: { stop: 2e-5, maxStep: 5e-9 } } }, c => {
    c.sym('U1', 'rs485', [10, 10], 'r', { vod: 2, tpd: 5e-8 });  // ro (7,7) nre (7,9) de (7,11) di (7,13) gnd (10,17) a (13,9) b (13,11) vcc (10,3)
    c.sym('U2', 'rs485', [30, 10], 'ml', { vod: 2, tpd: 5e-8 }); // ro (33,7) nre (33,9) de (33,11) di (33,13) gnd (30,17) a (27,9) b (27,11) vcc (30,3)
    c.wire([13, 9], [27, 9]); c.wire([13, 11], [27, 11]);
    c.add('RT1', 'res', [[16, 9], [16, 11]], { r: 120 });
    c.add('RT2', 'res', [[24, 9], [24, 11]], { r: 120 });
    // U1: driver enabled, receiver disabled
    c.wire([7, 9], [5, 9]); c.wire([7, 11], [5, 11]); c.wire([5, 9], [5, 11]);
    c.wire([5, 9], [5, 7]); c.label('V5', [5, 7]);
    c.label('RO1', [7, 7]);
    c.wire([7, 13], [3, 13]);
    c.add('VTX', 'vpulse', [[3, 13], [3, 17]], { v1: 0, v2: 5, rise: 5e-9, fall: 5e-9, width: 2e-6, period: 6e-6 });
    c.wire([3, 17], [3, 19]);
    // U2: receiver enabled, driver disabled
    c.wire([33, 9], [35, 9]); c.wire([33, 11], [35, 11]); c.wire([33, 13], [35, 13]);
    c.wire([35, 9], [35, 11]); c.wire([35, 11], [35, 13]); c.gnd([35, 13]);
    c.wire([33, 7], [37, 7]); c.label('RX', [37, 7]);
    c.wire([10, 3], [10, 2]); c.wire([30, 3], [30, 2]);
    c.wire([10, 2], [40, 2]);
    vert(c, 'VCC', 'vdc', 40, 2, 19, { v: 5 });
    c.label('V5', [40, 2]);
    c.wire([10, 17], [10, 19]); c.wire([30, 17], [30, 19]);
    c.wire([3, 19], [40, 19]);
    c.gnd([20, 19]);
    c.label('TX', [7, 13]).label('A', [20, 9]).label('B', [20, 11]);
    c.v('TX', [7, 13]).v('A', [20, 9]).v('B', [20, 11]).vd('A − B', [20, 9], [20, 11]).v('RX', [37, 7]);
  });

  def({ slug: 'can-bus-link', category: cat, name: 'CAN bus between two transceivers',
    description: 'U1 sends a bit pattern on TXD. Recessive bits leave CANH and CANL both at 2.5 V; a dominant bit (TXD low) pushes CANH up and CANL down, about 1.1 V apart across the two 120 Ω terminations (the transceiver’s 25 Ω drivers into 60 Ω). Both receivers see it: RX1 echoes the node’s own bits (how CAN arbitration works) and RX2 copies them at the other end.',
    sim: { dt: 1e-9, speed: 5e-6, vRange: 5, simulate: { stop: 2e-5, maxStep: 5e-9 } } }, c => {
    c.sym('U1', 'can', [12, 10], 'r', { v_dom: 2, tpd: 1e-7 }, '5v');  // txd (8,8) rxd (8,10) s (8,12) vref (16,8) canl (16,10) canh (16,12) vcc (12,4) gnd (12,16)
    c.sym('U2', 'can', [32, 10], 'ml', { v_dom: 2, tpd: 1e-7 }, '5v'); // txd (36,8) rxd (36,10) s (36,12) vref (28,8) canl (28,10) canh (28,12) vcc (32,4) gnd (32,16)
    c.wire([16, 10], [28, 10]); c.wire([16, 12], [28, 12]);
    c.add('RT1', 'res', [[18, 10], [18, 12]], { r: 120 });
    c.add('RT2', 'res', [[26, 10], [26, 12]], { r: 120 });
    c.label('VREF1', [16, 8]).label('VREF2', [28, 8]);
    c.wire([8, 8], [4, 8]);
    c.add('VTX', 'vpulse', [[4, 8], [4, 12]], { v1: 5, v2: 0, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 2e-6, period: 5e-6 });
    c.wire([4, 12], [4, 18]);
    c.label('RX1', [8, 10]);
    c.wire([8, 12], [7, 12], [7, 14]); c.gnd([7, 14]);
    c.label('V5', [36, 8]);
    c.label('RX2', [36, 10]);
    c.wire([36, 12], [37, 12], [37, 14]); c.gnd([37, 14]);
    c.wire([12, 4], [12, 2]); c.wire([32, 4], [32, 2]);
    c.wire([12, 2], [41, 2]);
    vert(c, 'VCC', 'vdc', 41, 2, 18, { v: 5 });
    c.label('V5', [41, 2]);
    c.wire([12, 16], [12, 18]); c.wire([32, 16], [32, 18]);
    c.wire([4, 18], [41, 18]);
    c.gnd([22, 18]);
    c.label('TXD', [8, 8]).label('CANH', [22, 12]).label('CANL', [22, 10]);
    c.v('TXD', [8, 8]).v('CANH', [22, 12]).v('CANL', [22, 10]).vd('CANH − CANL', [22, 12], [22, 10]).v('RX1', [8, 10]).v('RX2', [36, 10]);
  });

  def({ slug: 'i2c-level-shifter-txs0102', category: cat, name: 'I2C level shifter 3.3 V ↔ 5 V (TXS0102)',
    description: 'A 3.3 V master (M1 on SDA, M2 on SCL, open drain) talks to a 5 V device through a TXS0102. Each line is bidirectional: when the master pulls SDA or SCL low on the A side the B side follows to 0 V, and when the 5 V device acknowledges (M3 pulls SDA_5V low at 25 µs) the 3.3 V side follows too. Released lines float up to their own rail through the shifter’s internal pull-ups.',
    sim: { dt: 1e-9, speed: 5e-6, vRange: 5, simulate: { stop: 5e-5, maxStep: 2e-8 } } }, c => {
    c.sym('U1', 'lvlshift', [16, 10], 'r', { r_pu: 10e3 }, 'txs2'); // vcca (15,4) vccb (17,4) oe (13,8) gnd (16,16) a1 (13,10) a2 (13,12) b1 (19,9) b2 (19,11)
    c.wire([15, 4], [15, 3]); c.label('V33', [15, 3]);
    c.wire([17, 4], [17, 3]); c.label('V5', [17, 3]);
    c.wire([13, 8], [12, 8]); c.label('V33', [12, 8]);
    // 3.3 V master: open-drain SDA (M1) and SCL (M2)
    c.wire([13, 10], [7, 10], [7, 11]);
    c.sym('M1', 'nmos', [6, 13], 'r', BSS138); // d (7,11) g (4,13) s (7,15)
    c.gnd([7, 15]);
    c.wire([4, 13], [2, 13]);
    c.add('VSDA', 'vpulse', [[2, 13], [2, 17]], { v1: 0, v2: 3.3, delay: 2e-6, rise: 1e-8, fall: 1e-8, width: 1.5e-5, period: 1 });
    c.gnd([2, 17]);
    c.wire([13, 12], [11, 12], [11, 15]);
    c.sym('M2', 'nmos', [10, 17], 'r', BSS138); // d (11,15) g (8,17) s (11,19)
    c.gnd([11, 19]);
    c.wire([8, 17], [8, 19]);
    c.add('VSCL', 'vpulse', [[8, 19], [8, 23]], { v1: 0, v2: 3.3, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 5e-6, period: 1e-5 });
    c.gnd([8, 23]);
    // 5 V device: acknowledges by pulling SDA low (M3)
    c.wire([19, 9], [26, 9]);
    c.sym('M3', 'nmos', [25, 11], 'r', BSS138); // d (26,9) g (23,11) s (26,13)
    c.gnd([26, 13]);
    c.wire([23, 11], [22, 11]); c.label('ACK', [22, 11]);
    c.wire([19, 11], [20, 11], [20, 15], [28, 15]); c.label('SCL5', [28, 15]);
    c.wire([16, 16], [16, 18]); c.gnd([16, 18]);
    vert(c, 'VACK', 'vpulse', 31, 4, 12, { v1: 0, v2: 5, delay: 2.5e-5, rise: 1e-8, fall: 1e-8, width: 8e-6, period: 1 });
    c.label('ACK', [31, 4]); c.gnd([31, 12]);
    vert(c, 'V3', 'vdc', 35, 4, 12, { v: 3.3 });
    c.label('V33', [35, 4]); c.gnd([35, 12]);
    vert(c, 'V5S', 'vdc', 39, 4, 12, { v: 5 });
    c.label('V5', [39, 4]); c.gnd([39, 12]);
    c.label('SDA33', [10, 10]).label('SCL33', [11, 13]).label('SDA5', [26, 9]);
    c.v('SDA 3.3 V', [10, 10]).v('SDA 5 V', [26, 9]).v('SCL 3.3 V', [11, 13]).v('SCL 5 V', [28, 15]);
  });

  def({ slug: 'digital-isolator-ground-shift', category: cat, name: 'Digital isolator across a 50 V ground shift',
    description: 'Side 2 of the isolator sits on a ground that is 50 V above side 1 (VSHIFT), as on a motor drive or a battery stack. The two logic signals still cross: OUTA and OUTB, measured against their own ground GND2, copy INA and INB after 10 ns, while against side-1 ground they ride at 50 to 53.3 V. No current flows through the barrier.',
    sim: { dt: 1e-9, speed: 2e-6, vRange: 60, simulate: { stop: 4e-5, maxStep: 1e-8 } } }, c => {
    c.sym('U1', 'isolator', [16, 10], 'r', { tpd: 1e-8 }, '2ch'); // vcc1 (15,5) ina (13,9) inb (13,11) gnd1 (15,15) gnd2 (17,15) outb (19,9) outa (19,11) vcc2 (17,5)
    // side 1
    vert(c, 'V1', 'vdc', 2, 3, 17, { v: 3.3 });
    c.wire([2, 3], [15, 3], [15, 5]);
    c.add('VA', 'vpulse', [[6, 9], [6, 13]], { v1: 0, v2: 3.3, rise: 1e-9, fall: 1e-9, width: 5e-6, period: 1e-5 });
    c.wire([6, 9], [13, 9]);
    c.wire([6, 13], [6, 17]);
    c.add('VB', 'vpulse', [[10, 11], [10, 15]], { v1: 0, v2: 3.3, rise: 1e-9, fall: 1e-9, width: 1e-5, period: 2e-5 });
    c.wire([10, 11], [13, 11]);
    c.wire([10, 15], [10, 17]);
    c.wire([15, 15], [15, 17]);
    c.wire([2, 17], [15, 17]);
    c.gnd([8, 17]);
    // side 2 on GND2 = 50 V
    c.wire([17, 5], [17, 1], [30, 1]);
    vert(c, 'V2', 'vdc', 30, 1, 19, { v: 3.3 });
    c.wire([19, 11], [22, 11]);
    vert(c, 'RA', 'res', 22, 11, 19, { r: 10e3 });
    c.wire([19, 9], [26, 9]);
    vert(c, 'RB', 'res', 26, 9, 19, { r: 10e3 });
    c.wire([17, 15], [17, 19]);
    c.wire([17, 19], [33, 19]);
    vert(c, 'VSHIFT', 'vdc', 33, 19, 25, { v: 50 });
    c.gnd([33, 25]);
    c.label('INA', [13, 9]).label('INB', [13, 11]).label('OUTA', [22, 11]).label('OUTB', [26, 9]).label('GND2', [17, 19]);
    c.v('INA', [13, 9]).v('INB', [13, 11]).vd('OUTA − GND2', [22, 11], [17, 19]).vd('OUTB − GND2', [26, 9], [17, 19]).v('OUTA (to side-1 ground)', [22, 11]);
  });
}
