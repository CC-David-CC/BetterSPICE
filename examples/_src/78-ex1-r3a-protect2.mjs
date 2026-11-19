import { hand, sim } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a, protection: common-mode chokes (cmc), TVS array (esd), mains input module (psu_module), hand-placed.
export default function (def) {
  def({ slug: 'usb-data-lines-common-mode-choke-esd-array', category: 'Protection', name: 'USB data lines with an ESD array and a common-mode choke against a discharge and noise',
    description: 'The D+ and D- pair of a USB cable carries a differential signal of 0.6 V (10 Mbit/s) on top of 1 V of common-mode noise at 20 MHz. A USBLC6 ESD array at the connector is followed by a common-mode choke (10 µH per winding) that passes the data but blocks the noise: at the 45 Ω receiver terminations the noise is only 60 mV, while the data keep 0.2 V on each line. At 2 ns an 8 kV discharge through 330 Ω hits D+: the array clamps D+ to 6.0 V and the choke lets 3.3 V reach the receiver for 60 ns.',
    tags: ['cmc', 'esd', 'usb', 'common mode', 'noise'],
    sim: sim(1.5e-6, 1.5e-7, 5e-10, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 28, 2, { v: 5 });
    c.two('VP', 'vpulse', [10, 8], 'l', 4, { v1: -0.3, v2: 0.3, width: 50e-9, period: 100e-9, rise: 5e-9, fall: 5e-9 });
    c.two('VN', 'vpulse', [10, 16], 'l', 4, { v1: 0.3, v2: -0.3, width: 50e-9, period: 100e-9, rise: 5e-9, fall: 5e-9 });
    H.w('VP.1', [4, 8], [4, 16], 'VN.1');
    c.two('VC', 'vsin', [4, 18], 'd', 4, { amp: 1, freq: 20e6 }); H.gnd('VC.1');
    H.w([4, 16], 'VC.0');
    c.two('RS1', 'res', [12, 8], 'r', 4, { r: 22 });
    c.two('RS2', 'res', [12, 16], 'r', 4, { r: 22 });
    H.w('VP.0', 'RS1.0'); H.w('VN.0', 'RS2.0');
    H.vsrc('VE', 'vpwl', 8, 0, { points: [[0, 0], [2e-9, 0], [2.7e-9, 8000], [6e-8, 8000], [6.1e-8, 0], [1.5e-6, 0]] });
    c.two('RE', 'res', [10, 0], 'r', 4, { r: 330 });
    H.w('VE.0', 'RE.0'); H.w('RE.1', [19, 0], [19, 8]);
    c.sym('U1', 'esd', [24, 12], 'r', { vrwm: 5, ipp: 30 }, 'usblc6');
    H.w('RS1.1', [19, 8], [19, 11], 'U1.io1a'); H.w('RS2.1', [19, 16], [19, 13], 'U1.io2a');
    H.w('V1.0', [24, 2], 'U1.vbus'); H.gnd('U1.gnd');
    c.sym('L1', 'cmc', [36, 12], 'r', { l: 10e-6, k: 0.9995, dcr: 0.1, irated: 0.5 });
    H.w('U1.io2b', [30, 11], [30, 10], 'L1.a1'); H.w('U1.io1b', [30, 13], [30, 14], 'L1.a2');
    c.two('RL1', 'res', [42, 10], 'd', 4, { r: 45 }); H.gnd('RL1.1');
    c.two('RL2', 'res', [46, 18], 'd', 4, { r: 45 }); H.gnd('RL2.1');
    H.w('L1.b1', 'RL1.0'); H.w('L1.b2', [38, 18], [46, 18]);
    H.tp('DP', [18, 8]); H.tp('RXN', [40, 10]); H.tp('RXP', [40, 18]);
    c.vd('DATA', [40, 18], [40, 10]);
  });

  def({ slug: 'mains-emi-filter-x2-cmc-y-capacitor-conducted-noise', category: 'Protection', name: 'Mains EMI filter with X2 capacitor, common-mode choke and a second capacitor against 150 kHz noise',
    description: 'A 230 V, 50 Hz input carries 10 V of 150 kHz noise from other equipment on the line, 20 Ω of line impedance. A 1 A fuse, a 100 nF X2 capacitor across the line, a 10 mH common-mode choke and a 470 nF capacitor form a low-pass filter before an IRM-05-5 style 5 V, 5 W module. The leakage inductance of the choke (100 µH, 1 percent of the winding) is the series inductor of the filter, with a corner at 23 kHz. The noise falls from 10 V to 5 V at the fuse and to 0.06 V across the module input, while the mains and the 4.98 V output are untouched.',
    tags: ['cmc', 'psu_module', 'mains', 'emi filter', 'conducted noise'],
    sim: sim(0.02, 0.002, 2e-7, 400) }, c => {
    const H = hand(c);
    c.two('VM', 'vsin', [4, 8], 'd', 4, { amp: 325, freq: 50 });
    c.two('VG', 'vsin', [12, 6], 'l', 4, { amp: 10, freq: 150e3 });
    H.w('VM.0', [4, 6], 'VG.1');
    c.two('RN', 'res', [14, 6], 'r', 4, { r: 20 });
    H.w('VG.0', 'RN.0');
    c.two('F1', 'fuse', [20, 6], 'r', 4, { irated: 1 }, 'fast');
    H.w('RN.1', 'F1.0');
    H.w([4, 12], [4, 14]); H.gnd([4, 14]);
    c.two('CX', 'cap', [32, 6], 'd', 8, { c: 100e-9 });
    c.sym('L1', 'cmc', [46, 10], 'r', { l: 10e-3, k: 0.99, dcr: 0.3, irated: 1 });
    c.sym('U1', 'psu_module', [58, 10], 'r', { vout: 5, pout: 5 }, 'acdc');
    c.two('CY', 'cap', [51, 8], 'd', 4, { c: 470e-9, esr: 0.05 });
    H.w('F1.1', [42, 6], [42, 8], 'L1.a1');
    H.w([4, 14], [42, 14], [42, 12], 'L1.a2');
    H.w('L1.b1', [54, 8], [54, 9], 'U1.l'); H.w('L1.b2', [54, 12], [54, 11], 'U1.n');
    c.two('RL', 'res', [68, 9], 'd', 4, { r: 10 }); H.gnd('RL.1');
    H.w('U1.v+', [68, 9]); H.w('U1.v-', [61, 13]); H.gnd([61, 13]);
    H.tp('LINE', [19, 6]); H.tp('FUSED', [26, 6]); H.tp('OUT', [65, 9]);
    c.vd('MODULE', [53, 8], [53, 12]);
    H.i('I fuse', 'F1');
  });
}
