import { hand, sim, ledLoad } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, protection: varistor, polymer fuse, gas discharge tube and TVS array, hand-placed.
export default function (def) {
  def({ slug: 'mov-24v-dc-input-surge-clamp-with-fuse', category: 'Protection', name: '24 V DC input protected by a fuse and a varistor against a voltage spike',
    description: 'A 24 V industrial input has a 5 A fast fuse and a varistor (47 V at 1 mA, 38 V DC rated) across the line. A switching spike of 150 V and 200 µs arrives through 2 Ω of line impedance. The varistor clamps the rail to 91 V and carries a peak of 25 A, the 10 µF input capacitor and the 24 Ω load see only the clamped spike. Without the varistor the rail would reach 138 V.',
    tags: ['mov', 'varistor', 'surge', 'fuse', '24 V'],
    sim: sim(3e-3, 3e-4, 1e-6, 150) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vpwl', 4, 6, { points: [[0, 24], [1e-3, 24], [1.001e-3, 150], [1.2e-3, 150], [1.201e-3, 24], [3e-3, 24]] });
    c.two('RS', 'res', [8, 6], 'r', 4, { r: 2 });
    c.two('F1', 'fuse', [14, 6], 'r', 4, { irated: 5 }, 'fast');
    H.w('VS.0', 'RS.0'); H.w('RS.1', 'F1.0');
    c.two('MV1', 'mov', [24, 6], 'd', 4, { v1ma: 47, alpha: 30, e_max: 20 }); H.gnd('MV1.1');
    c.two('CL', 'cap', [28, 6], 'd', 4, { c: 10e-6, esr: 0.05 }); H.gnd('CL.1');
    c.two('RL', 'res', [32, 6], 'd', 4, { r: 24 }); H.gnd('RL.1');
    H.w('F1.1', [32, 6]);
    H.tp('SPIKE', [6, 6]); H.tp('RAIL', [26, 6]);
    H.i('I mov', 'MV1'); H.i('I fuse', 'F1');
  });

  def({ slug: 'usb-port-polyfuse-short-circuit-fault-lamp', category: 'Protection', name: 'USB host port with a resettable polyfuse and a fault lamp on a shorted cable',
    description: 'A 5 V USB host port feeds a device (12 Ω, 0.42 A) and a 100 µF capacitor through a polymer PTC fuse (0.5 A hold, 1 A trip). At 10 ms a short on the cable pulls the output to ground. The fuse carries a peak of 17 A, which falls as it heats up, to 0.4 A after 40 ms, and finally to 55 mA while the short stays. A comparator lights the fault lamp when VBUS falls below 4 V.',
    tags: ['pptc', 'polyfuse', 'usb', 'short circuit', 'fault lamp'],
    sim: sim(0.5, 0.05, 2e-4, 6) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 }, 'VCC');
    c.two('F1', 'pptc', [12, 6], 'r', 4, { ihold: 0.5, itrip: 1 });
    H.lab('VCC', 'F1.0');
    c.two('CB', 'cap', [20, 6], 'd', 4, { c: 100e-6, esr: 0.05 }); H.gnd('CB.1');
    c.two('RL', 'res', [24, 6], 'd', 4, { r: 12 }); H.gnd('RL.1');
    c.sym('S1', 'vswitch', [32, 8], 'md', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 });
    c.two('VF', 'vpwl', [38, 8], 'd', 4, { points: [[0, 0], [0.01, 0], [0.0101, 5], [0.5, 5]] });
    H.w('F1.1', 'S1.a');
    H.w('S1.b', [32, 12]); H.gnd([32, 12]);
    H.w('S1.c+', 'VF.0'); H.w('S1.c-', [36, 10]); H.gnd([36, 10]); H.gnd('VF.1');
    c.two('R1', 'res', [16, 14], 'd', 4, { r: 10000 }); H.lab('VCC', 'R1.0');
    c.two('R2', 'res', [16, 18], 'd', 4, { r: 40200 }); H.gnd('R2.1');
    c.sym('U1', 'comparator', [26, 20], 'r', {}); H.lab('VCC', 'U1.v+'); H.gnd('U1.v-');
    H.w([16, 18], [19, 18], [19, 21], 'U1.in+');
    H.w([22, 6], [22, 19], 'U1.in-');
    H.w('U1.out', [34, 20]); ledLoad(H, '3', 34, 20, 'red');
    H.tp('VBUS', [30, 6]); H.tp('REF', [17, 18]); H.tp('FAULT', [32, 20]);
    H.i('I fuse', 'F1');
  });

  def({ slug: 'telecom-line-gdt-pptc-tvs-lightning-surge', category: 'Protection', name: 'Telephone line protected by a gas discharge tube, polyfuses and a TVS array',
    description: 'A 1000 V lightning surge (1.2 µs rise, 50 µs decay) with 40 Ω of source impedance hits the tip wire of a telephone line. The two polymer fuses (8 Ω each) isolate the line card, where a TVS array clamps the first part of the surge at 10 V. After 1.5 µs the tip has reached 208 V, the 3-electrode gas discharge tube (90 V DC spark-over) fires and carries 22 A to earth, and the tip falls to 26 V. The card then sees only 6.8 V.',
    tags: ['gdt', 'pptc', 'esd', 'telecom', 'lightning', 'surge'],
    sim: sim(1.5e-4, 1.5e-5, 2e-8, 100) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vpwl', 4, 10, { points: [[0, 0], [1e-7, 0], [1.3e-6, 1000], [50e-6, 500], [100e-6, 100], [150e-6, 0]] });
    c.two('RS', 'res', [8, 10], 'r', 4, { r: 40 });
    H.w('VS.0', 'RS.0'); H.w('RS.1', [16, 10]);
    c.sym('G1', 'gdt', [16, 12], 'd', { v_spark: 90 }, '3pin');
    H.w('G1.gnd', [10, 12]); H.gnd([10, 12]);
    H.w([16, 10], 'G1.a');
    c.two('RR', 'res', [12, 14], 'd', 4, { r: 1 }); H.gnd('RR.1');
    H.w('RR.0', [16, 14], 'G1.b');
    c.two('F1', 'pptc', [18, 10], 'r', 4, { ihold: 0.15, itrip: 0.3, r_min: 8, rmax: 12, r1max: 20, vmax: 250 });
    c.two('F2', 'pptc', [18, 14], 'r', 4, { ihold: 0.15, itrip: 0.3, r_min: 8, rmax: 12, r1max: 20, vmax: 250 });
    H.w([16, 10], 'F1.0'); H.w([16, 14], 'F2.0');
    c.two('RL', 'res', [26, 10], 'd', 4, { r: 600 });
    c.sym('T1', 'esd', [32, 12], 'r', { vrwm: 5, ipp: 30 }, '2ch'); H.gnd('T1.gnd');
    H.w('F1.1', [28, 10], [28, 11], 'T1.io1'); H.w('F2.1', [28, 14], [28, 13], 'T1.io2');
    H.tp('LINE', [14, 10]); H.tp('CARD', [24, 10]);
    H.i('I gdt', 'G1', 'gnd'); H.i('I fuse', 'F1');
  });
}
