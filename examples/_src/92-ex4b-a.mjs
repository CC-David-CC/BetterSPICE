import { hand, sim, swPwl } from './_ex4b.mjs';

// 0.9.0 examples run, agent EX4b, batch A: basics, hand-placed.
export default function (def) {
  def({ slug: 'thevenin-equivalent-network-vs-original-load-step', category: 'Basics', name: 'Thevenin equivalent: a three-resistor network and its 8 V and 1.67 kΩ stand-in',
    description: 'A 12 V source feeds a network of 1 kΩ, 2 kΩ and 1 kΩ that ends in a 1 kΩ load. Below it the Thevenin equivalent, 8 V behind 1.667 kΩ, feeds an identical load. At 5 ms a second 1 kΩ load is switched in parallel on both sides and the two load voltages stay equal, 3.00 V before and 1.85 V after.',
    tags: ['thevenin', 'equivalent circuit', 'load step', 'resistor network'],
    sim: sim(0.012, 2e-5, 10) }, c => {
    const H = hand(c);
    const load = (y, tag) => {
      c.two('RL' + tag, 'res', [22, y], 'd', 4, { r: 1000 }); H.gnd('RL' + tag + '.1');
      c.two('RX' + tag, 'res', [26, y], 'd', 4, { r: 1000 });
      swPwl(H, c, 'S' + tag, 26, y + 6, [[0, 0], [5e-3, 0], [5.0001e-3, 5], [12e-3, 5]]);
      H.w('RX' + tag + '.1', 'S' + tag + '.a'); H.gnd('S' + tag + '.b'); H.w([22, y], [26, y]);
    };
    c.two('V1', 'vdc', [4, 8], 'd', 4, { v: 12 }); H.gnd('V1.1');
    c.two('R1', 'res', [8, 8], 'r', 4, { r: 1000 }); H.w('V1.0', 'R1.0');
    c.two('R2', 'res', [14, 8], 'd', 4, { r: 2000 }); H.gnd('R2.1'); H.w('R1.1', [14, 8]);
    c.two('R3', 'res', [14, 8], 'r', 4, { r: 1000 }); H.w('R3.1', [22, 8]);
    load(8, 'A');
    H.tp('LOAD A', [22, 8]);
    c.two('VT', 'vdc', [4, 26], 'd', 4, { v: 8 }); H.gnd('VT.1');
    c.two('RT', 'res', [8, 26], 'r', 4, { r: 1666.67 }); H.w('VT.0', 'RT.0'); H.w('RT.1', [22, 26]);
    load(26, 'B');
    H.tp('LOAD B', [22, 26]);
    H.i('I load A', 'RLA'); H.i('I load B', 'RLB');
  });

  def({ slug: 'kirchhoff-two-loop-network-mesh-currents', category: 'Basics', name: 'Kirchhoff laws: two batteries and three resistors, branch currents and node voltage',
    description: 'A 10 V and a 4 V battery share a 200 Ω resistor between two meshes. Kirchhoff current law at the middle node and voltage law around each loop give 5.14 V at the node and branch currents of 48.6 mA, 25.7 mA and 22.9 mA. Change any resistor and the three currents still add up at the node.',
    tags: ['kirchhoff', 'mesh', 'node', 'network analysis'],
    sim: sim(0.002, 1e-5, 12) }, c => {
    const H = hand(c);
    c.two('V1', 'vdc', [4, 8], 'd', 4, { v: 10 }); c.two('R1', 'res', [8, 8], 'r', 4, { r: 100 }); H.w('V1.0', 'R1.0');
    c.two('R3', 'res', [16, 8], 'd', 4, { r: 200 }); H.w('R1.1', 'R3.0');
    c.two('R2', 'res', [20, 8], 'r', 4, { r: 50 }); H.w('R3.0', 'R2.0');
    c.two('V2', 'vdc', [28, 8], 'd', 4, { v: 4 }); H.w('R2.1', 'V2.0');
    H.w('V1.1', [4, 16], [28, 16], 'V2.1'); H.w('R3.1', [16, 16]); H.gnd([16, 16]);
    H.tp('NODE A', [16, 8]); H.i('I1', 'R1'); H.i('I3', 'R3'); H.i('I2', 'R2');
  });

  def({ slug: 't-pad-attenuator-two-10db-pads-50-ohm', category: 'Basics', name: 'Two 10 dB T-pad attenuators in a 50 Ω system: 10 dB at the middle, 20 dB at the load',
    description: 'A 50 Ω source drives two T-pads of 26.1 Ω, 34.8 Ω and 26.1 Ω into a 50 Ω load. Each pad costs 10.06 dB and still looks like 50 Ω from both sides, so the level falls by 10 dB at the middle and by 20 dB at the load, measured from the point after the source resistor. The sweep is flat because the pads are plain resistors.',
    tags: ['attenuator', 't-pad', 'impedance matching', '50 ohm'],
    sim: sim(0.001, 1e-5, 1), ac: ['V1', 1e3, 1e8] }, c => {
    const H = hand(c);
    c.two('V1', 'vsin', [4, 8], 'd', 4, { amp: 1, freq: 1000 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 8], 'r', 4, { r: 50 }); H.w('V1.0', 'RS.0');
    const pad = (n, x) => {
      c.two('RA' + n, 'res', [x, 8], 'r', 4, { r: 26.1 }); c.two('RB' + n, 'res', [x + 8, 8], 'r', 4, { r: 26.1 });
      c.two('RC' + n, 'res', [x + 6, 8], 'd', 4, { r: 34.8 }); H.gnd('RC' + n + '.1');
      H.w('RA' + n + '.1', 'RB' + n + '.0');
    };
    pad(1, 16); pad(2, 34);
    H.w('RS.1', 'RA1.0'); H.w('RB1.1', 'RA2.0');
    c.two('RL', 'res', [52, 8], 'd', 4, { r: 50 }); H.w('RB2.1', 'RL.0'); H.gnd('RL.1');
    H.tp('IN', [12, 8]); H.tp('MID', [30, 8]); H.tp('OUT', [52, 8]);
  });

  def({ slug: 'capacitive-divider-with-leakage-dc-vs-ac-split', category: 'Basics', name: 'Capacitive voltage divider with leakage: a fast step divides by the capacitors, then settles to the resistors',
    description: 'A 10 nF capacitor over a 30 nF capacitor divides a fast change by four, so a 5 V step at 20 ms first appears as about 1.3 V at the middle. A 1 MΩ and a 10 MΩ leakage resistor across the capacitors decide the DC level, and the middle point drifts to 4.55 V with a time constant of 36 ms. A 2 V peak 1 kHz sine on top is divided by four the whole time.',
    tags: ['capacitive divider', 'leakage', 'dc bias', 'step response'],
    sim: sim(0.3, 2e-5, 8) }, c => {
    const H = hand(c);
    c.two('VS', 'vpwl', [4, 12], 'd', 4, { points: [[0, 0], [0.02, 0], [0.0201, 5], [0.3, 5]] }); H.gnd('VS.1');
    c.two('VA', 'vsin', [4, 8], 'd', 4, { amp: 2, freq: 1000 }); H.w('VA.1', 'VS.0');
    H.w('VA.0', [4, 6], [16, 6]);
    c.two('C1', 'cap', [16, 6], 'd', 4, { c: 10e-9 }); c.two('C2', 'cap', [16, 14], 'd', 4, { c: 30e-9 });
    H.w('C1.1', [16, 14]); H.gnd('C2.1');
    c.two('R1', 'res', [22, 6], 'd', 4, { r: 1e6 }); c.two('R2', 'res', [22, 14], 'd', 4, { r: 10e6 });
    H.w([16, 6], [22, 6]); H.w('R1.1', 'R2.0'); H.gnd('R2.1'); H.w([16, 14], [22, 14]);
    H.tp('TOP', [4, 6]); H.tp('MID', [16, 14]);
  });

  def({ slug: 'delta-wye-transformation-equivalent-networks', category: 'Basics', name: 'Delta to wye transformation: a resistor triangle and its star give the same terminal voltages',
    description: 'A 120 Ω, 180 Ω and 300 Ω delta and its wye equivalent of 60 Ω, 36 Ω and 90 Ω are connected to the same source and the same two loads. Every terminal voltage of the delta, 8.09 V, 4.87 V and 4.42 V, appears again on the wye, because the transformation keeps the resistance seen between each pair of terminals.',
    tags: ['delta wye', 'star delta', 'network', 'equivalent'],
    sim: sim(0.002, 1e-5, 12) }, c => {
    const H = hand(c);
    // delta on top
    c.two('V1', 'vdc', [4, 8], 'd', 4, { v: 12 }); H.gnd('V1.1');
    c.two('RS', 'res', [8, 8], 'r', 4, { r: 100 }); H.w('V1.0', 'RS.0');
    c.two('RAB', 'res', [16, 8], 'r', 4, { r: 120 }); H.w('RS.1', 'RAB.0');
    c.two('RCA', 'res', [16, 8], 'd', 4, { r: 300 });
    H.w('RAB.1', [28, 8]); c.two('RBC', 'res', [28, 8], 'd', 4, { r: 180 });
    H.w('RCA.1', [16, 16], [22, 16]); H.w('RBC.1', [28, 16], [22, 16]);
    H.w([28, 8], [32, 8]); c.two('RLB', 'res', [32, 8], 'd', 4, { r: 200 }); H.gnd('RLB.1');
    c.two('RLC', 'res', [22, 16], 'd', 4, { r: 300 }); H.gnd('RLC.1');
    H.tp('A delta', [16, 8]); H.tp('B delta', [28, 8]); H.tp('C delta', [22, 16]);
    // wye below
    c.two('V2', 'vdc', [4, 30], 'd', 4, { v: 12 }); H.gnd('V2.1');
    c.two('RS2', 'res', [8, 30], 'r', 4, { r: 100 }); H.w('V2.0', 'RS2.0');
    c.two('RA', 'res', [16, 30], 'r', 4, { r: 60 }); H.w('RS2.1', 'RA.0');
    c.two('RB', 'res', [22, 30], 'r', 4, { r: 36 }); H.w('RA.1', 'RB.0');
    c.two('RC', 'res', [22, 30], 'd', 4, { r: 90 });
    H.w('RB.1', [28, 30], [32, 30]); c.two('RLB2', 'res', [32, 30], 'd', 4, { r: 200 }); H.gnd('RLB2.1');
    c.two('RLC2', 'res', [22, 34], 'd', 4, { r: 300 }); H.gnd('RLC2.1');
    H.tp('A wye', [16, 30]); H.tp('B wye', [28, 30]); H.tp('C wye', [22, 34]);
  });
}
