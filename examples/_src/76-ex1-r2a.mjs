import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 2, batch A: supervisors and overcurrent protection blocks, hand-placed.
// supervisor pins: vin gnd out (variants reset, uvlo, window); ocp pins: cs out gnd.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'mcu-reset-supervisor-brown-out-pushbutton', category: 'Power management', name: 'Microcontroller reset supervisor with a brown-out dip and a pushbutton',
    description: 'A reset supervisor (MAX809R class, 2.93 V threshold) holds the RESET line of a 3.3 V microcontroller low until the supply has been good for 100 ms. The open-drain output has a 10 kΩ pull-up so a pushbutton can also pull it low. A 10 ms dip of the supply to 2.2 V at 250 ms asserts reset at once and the line is released again 100 ms after the supply recovers.',
    tags: ['supervisor', 'reset', 'brown-out', 'mcu'],
    sim: sim(0.6, 0.06, 2e-4, 4) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vpwl', 4, 8, { points: [[0, 0], [0.02, 3.3], [0.25, 3.3], [0.2502, 2.2], [0.26, 2.2], [0.2602, 3.3], [0.6, 3.3]] }, 'VCC');
    c.two('C1', 'cap', [12, 8], 'd', 4, { c: 100e-9 }); H.lab('VCC', 'C1.0'); H.gnd('C1.1');
    c.sym('U1', 'supervisor', [24, 12], 'r', { vth: 2.93, hys: 0.03, delay: 0.1, open_drain: 1 }, 'reset');
    H.lab('VCC', 'U1.vin'); H.gnd('U1.gnd');
    c.two('RP', 'res', [32, 6], 'd', 4, { r: 10000 }); H.lab('VCC', 'RP.0');
    c.sym('SB', 'vswitch', [40, 16], 'r', { von: 2.5, voff: 2.5, ron: 0.1, roff: 1e9 });
    H.w('U1.out', [38, 12], 'SB.a'); H.w('RP.1', [32, 12]);
    H.w('SB.b', [44, 16]); H.gnd([44, 16]);
    c.two('VB', 'vpwl', [39, 22], 'd', 4, { points: [[0, 0], [0.45, 0], [0.4502, 5], [0.5, 5], [0.5002, 0], [0.6, 0]] });
    H.w('SB.c+', 'VB.0'); H.w('SB.c-', [41, 28], [39, 28], 'VB.1'); H.gnd([41, 28]);
    c.two('RD1', 'res', [14, 20], 'r', 4, { r: 1000 }); H.lab('VCC', 'RD1.0');
    c.two('D1', 'led', [18, 20], 'r', 4, { color: 'red' });
    H.w('RD1.1', 'D1.0'); H.w('D1.1', [34, 20], [34, 12]);
    H.pr('VCC', 'VS.0'); H.tp('RST', [30, 12]);
  });

  def({ slug: 'window-supervisor-5v-rail-load-switch', category: 'Power management', name: 'Window supervisor that connects a load only while the 5 V rail is inside 4.5 to 5.5 V',
    description: 'A window supervisor watches a 5 V rail and its output goes high when the rail is outside 4.5 V to 5.5 V. That output drives the gate of a P-channel load switch whose source is on the rail, so the load is connected only while the rail is healthy. The rail steps to 6.2 V and then to 4.0 V: both times the switch opens and the 50 Ω load loses its supply.',
    tags: ['supervisor', 'window', 'over-voltage', 'load switch'],
    sim: sim(0.16, 0.016, 5e-5, 7) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vpwl', 4, 10, { points: [[0, 0], [0.01, 5], [0.04, 5], [0.0402, 6.2], [0.06, 6.2], [0.0602, 5], [0.09, 5], [0.0902, 4], [0.11, 4], [0.1102, 5], [0.16, 5]] }, 'VIN');
    c.sym('U1', 'supervisor', [24, 16], 'r', { vth: 4.5, vth_hi: 5.5, hys: 0.1, active_high: 1 }, 'window');
    H.lab('VIN', 'U1.vin'); H.gnd('U1.gnd');
    c.sym('Q1', 'pmos', [38, 14], 'mx', { vto: -2, kp: 20 }, 'power');
    H.w('Q1.s', [39, 10]); H.lab('VIN', [39, 10]);
    H.w('U1.out', [36, 16], 'Q1.g');
    H.w('Q1.d', [39, 18], [58, 18]);
    c.two('RL', 'res', [48, 18], 'd', 4, { r: 50 }); H.gnd('RL.1');
    c.two('CL', 'cap', [58, 18], 'd', 4, { c: 10e-6, esr: 0.05 }); H.gnd('CL.1');
    H.pr('VIN', 'VS.0'); H.tp('FLT', [30, 16]); H.tp('LOAD', [44, 18]);
  });

  def({ slug: 'battery-undervoltage-lockout-supervisor-switch', category: 'Power management', name: 'Battery undervoltage lockout with a supervisor and a low-side switch',
    description: 'A single Li-ion cell runs a 10 Ω load through an N-channel switch. A UVLO supervisor on the cell turns the switch off when the voltage falls below 3.0 V and back on only above 3.2 V, so the cell is not drained into damage and the load does not flicker around the threshold. Here the cell falls from 4.2 V to 2.6 V in 100 ms and is then recharged.',
    tags: ['supervisor', 'uvlo', 'battery', 'load switch'],
    sim: sim(0.22, 0.022, 1e-4, 5) }, c => {
    const H = hand(c);
    H.vsrc('VB', 'vpwl', 4, 10, { points: [[0, 4.2], [0.1, 2.6], [0.12, 2.6], [0.2, 4.2], [0.22, 4.2]] }, 'VBAT');
    c.sym('U1', 'supervisor', [24, 16], 'r', { vth: 3.0, hys: 0.2 }, 'uvlo');
    H.lab('VBAT', 'U1.vin'); H.gnd('U1.gnd');
    c.two('RL', 'res', [45, 8], 'd', 4, { r: 10 }); H.lab('VBAT', 'RL.0');
    c.sym('Q1', 'nmos', [44, 18], 'r', { vto: 1, kp: 20 }, 'power');
    H.w('RL.1', 'Q1.d'); H.w('U1.out', [34, 16], [34, 18], 'Q1.g');
    H.w('Q1.s', [45, 22]); H.gnd([45, 22]);
    H.pr('VBAT', 'VB.0'); H.tp('EN', [30, 16]); H.tp('LOADN', [45, 14]);
    H.i('I load', 'RL');
  });

  // the fault switch, the load and the protected switch with its shunt: shared by the e-fuse and the hiccup port
  const fuse = (c, o) => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 8, { v: o.v }, o.rail);
    c.two('VF', 'vpwl', [44, 8], 'd', 4, { points: o.fault });
    c.two('RL', 'res', [24, 6], 'd', 4, { r: o.rl }); H.lab(o.rail, 'RL.0');
    c.sym('S1', 'vswitch', [36, 9], 'md', { von: 2.5, voff: 2.5, ron: o.ron, roff: 1e9 });
    c.sym('Q1', 'nmos', [30, 16], 'r', { vto: 2, kp: 20 }, 'power');
    c.two('RS', 'res', [31, 20], 'd', 4, { r: o.rs });
    c.sym('U1', 'ocp', [20, 22], 'ml', o.ocp);
    H.w('S1.a', [36, 6]); H.lab(o.rail, [36, 6]);
    H.w('S1.c+', 'VF.0'); H.w('S1.c-', [40, 10]); H.gnd([40, 10]); H.gnd('VF.1');
    H.w('RL.1', [24, 12], [36, 12], 'S1.b'); H.w([31, 12], 'Q1.d');
    H.w('Q1.s', 'RS.0'); H.gnd('RS.1');
    H.gnd('U1.gnd');
    H.w([31, 19], [27, 19], [27, 22], 'U1.cs');
    H.w('U1.out', [16, 16], 'Q1.g');
    H.tp('LOAD', [28, 12]); H.tp('GATE', [22, 16]); H.tp('CS', [29, 19]);
    H.i('I shunt', 'RS');
    if (o.cap) { c.two('CL', 'cap', [20, 6], 'd', 4, { c: o.cap, esr: 0.02 }); H.lab(o.rail, 'CL.0'); H.w('CL.1', [20, 12], [24, 12]); }
  };

  def({ slug: 'latching-electronic-fuse-12v-ocp-shunt', category: 'Protection', name: 'Latching electronic fuse for a 12 V rail with a shunt and an overcurrent block',
    description: 'A 20 mΩ shunt in the ground return and an N-channel switch protect a 12 V load. The overcurrent block compares the shunt voltage with 0.1 V, which is 5 A, and turns the switch off 50 µs after the limit is crossed, then keeps it off until power is cycled. The load draws 1 A. At 20 ms a fault adds a 2 Ω path across it, the current jumps above 5 A and the fuse opens and stays open.',
    tags: ['ocp', 'e-fuse', 'latch', 'shunt'],
    sim: sim(0.06, 0.006, 5e-6, 13) }, c => fuse(c, { v: 12, rail: 'V12', rl: 12, ron: 2, rs: 0.02, fault: [[0, 0], [0.02, 0], [0.0201, 5], [0.06, 5]],
    ocp: { vth: 0.1, tdelay: 50e-6, latch: 1, invert: 1, vhi: 5 } }));

  def({ slug: 'usb-port-short-circuit-hiccup-ocp', category: 'Protection', name: 'USB port short-circuit protection that retries every 5 ms (hiccup mode)',
    description: 'A 5 V port with a 50 mΩ shunt and an N-channel switch feeds a 10 Ω device that draws 0.5 A. The overcurrent block trips at 2 A (0.1 V across the shunt) after 20 µs and tries to switch on again every 5 ms. A short from 15 ms to 42 ms then costs only current pulses of about 20 µs every 5 ms, and the port restores itself on the first retry after the short is removed.',
    tags: ['ocp', 'hiccup', 'usb', 'short circuit'],
    sim: sim(0.06, 0.006, 5e-6, 6) }, c => fuse(c, { v: 5, rail: 'VBUS', rl: 10, ron: 0.2, rs: 0.05, fault: [[0, 0], [0.015, 0], [0.0151, 5], [0.042, 5], [0.0421, 0], [0.06, 0]],
    ocp: { vth: 0.1, tdelay: 20e-6, latch: 0, tretry: 5e-3, invert: 1, vhi: 5 }, cap: 10e-6 }));

  def({ slug: 'lamp-inrush-tolerant-overcurrent-trip-csa', category: 'Protection', name: 'Lamp circuit protection that ignores the cold-filament inrush but trips on a short',
    description: 'A 21 W, 12 V lamp has a cold filament that draws up to ten times its running current for the first milliseconds. A current-sense amplifier (gain 50) on a 10 mΩ high-side shunt gives 0.5 V per ampere and an overcurrent block trips at 2.0 V, which is 4 A, but only after the current has stayed above it for 25 ms. The inrush is shorter than that and passes, a short at 200 ms is cut at 225 ms.',
    tags: ['ocp', 'csa', 'lamp', 'inrush'],
    sim: sim(0.3, 0.03, 2e-5, 13) }, c => {
    const H = hand(c);
    c.two('V12', 'vpwl', [4, 8], 'd', 4, { points: [[0, 0], [1e-3, 12], [0.3, 12]] }); H.gnd('V12.1');
    H.vsrc('V5', 'vdc', 4, 20, { v: 5 }, 'VCC');
    c.two('RS', 'res', [13, 8], 'r', 5, { r: 0.01 });
    c.sym('Q1', 'pmos', [30, 10], 'mx', { vto: -2, kp: 20 }, 'power');
    c.sym('U1', 'csa', [16, 15], 'md', { gain: 50 }, 'uni');
    c.two('LP', 'lamp', [36, 14], 'd', 6, { v_rated: 12, p_rated: 21 }, 'lamp'); H.gnd('LP.1');
    c.sym('S1', 'vswitch', [44, 17], 'md', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 });
    c.two('VF', 'vpwl', [50, 16], 'd', 4, { points: [[0, 0], [0.2, 0], [0.2001, 5], [0.3, 5]] });
    c.sym('U2', 'ocp', [24, 22], 'r', { vth: 2, tdelay: 25e-3, latch: 1, vhi: 12 });
    H.w('V12.0', 'RS.0'); H.w('RS.1', 'Q1.s');
    H.w([9, 8], [9, 12], 'U1.in+'); H.w([21, 8], [21, 12], 'U1.in-');
    H.lab('VCC', 'U1.vs'); H.gnd('U1.gnd');
    H.w('Q1.d', [31, 14], [44, 14]);
    H.w('S1.a', [44, 14]); H.w('S1.b', [44, 20]); H.gnd([44, 20]);
    H.w('S1.c+', 'VF.0'); H.w('S1.c-', [48, 18]); H.gnd([48, 18]); H.gnd('VF.1');
    H.gnd('U2.gnd');
    H.w('U1.out', [16, 22], 'U2.cs'); H.w('U2.out', [28, 10], 'Q1.g');
    H.tp('IOUT', [18, 22]); H.tp('GATE', [28, 16]); H.tp('LAMP', [33, 14]);
    H.i('I lamp', 'LP');
  });
}
