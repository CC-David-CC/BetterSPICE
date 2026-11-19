import { h2 } from './_ex2.mjs';
import { IRLZ44N } from './_models.mjs';

// EX2 round 3, batch B: gate drive, dead time, relays and bridges, hand-placed.
const lines = (...l) => l.join('\n') + '\n';
const sim = (stop, speed, dt = 2e-8, vRange = 24, maxStep = dt * 2.5) => ({ dt, speed, vRange, simulate: { stop, maxStep } });

export default function (def) {
  def({ slug: 'isolated-gate-drivers-half-bridge-deadtime-buck', category: 'Power and drives', name: 'Synchronous buck stage with a dead-time block and two isolated gate drivers',
    description: 'A 50 kHz PWM goes through a dead-time block that makes the complementary HIN and LIN with 300 ns gaps. Two isolated gate drivers carry them to the two N-channel switches of a half bridge, the high-side driver with its own floating 12 V supply riding on the switch node SW. The bridge turns 24 V into a 12 V output across a 6 Ω load through a 100 µH inductor.',
    tags: ['deadtime', 'gatedrv', 'isolated', 'half bridge', 'buck'],
    sim: sim(1.5e-3, 1.5e-4, 2e-8, 26, 5e-8) }, c => {
    const H = h2(c);
    H.rail('V5', 4, 4, 5, 'VCC'); H.rail('VI', 4, 14, 24, 'VIN'); H.rail('VL', 4, 28, 12, 'VDL');
    H.sq('VP', 12, 24, 'PWM', 50000);
    c.sym('U1', 'deadtime', [20, 24], 'r', { td: 3e-7, vhi: 5 });
    H.w([12, 24], 'U1.in'); H.down('U1.gnd');
    H.stubs('U1', { outa: 'HIN', outb: 'LIN' });
    // high-side driver with its floating supply
    c.sym('U2', 'gatedrv', [38, 10], 'r', { vdd_uvlo: 4.2, vb_uvlo: 8 }, 'isolated');
    H.stubs('U2', { in: 'HIN', vdd1: 'VCC' }); H.up('U2.vdd2', 2, 'VDH'); H.down('U2.gnd1');
    c.two('VH', 'vdc', [28, 14], 'd', 4, { v: 12 }); H.lab('VDH', 'VH.0'); H.w('VH.1', [28, 19], [39, 19]); H.w('U2.gnd2', [39, 19], [57, 19]);
    // low-side driver
    c.sym('U3', 'gatedrv', [38, 36], 'r', { vdd_uvlo: 4.2, vb_uvlo: 8 }, 'isolated');
    H.stubs('U3', { in: 'LIN', vdd2: 'VDL', vdd1: 'VCC' }); H.down('U3.gnd1'); H.down('U3.gnd2');
    c.sym('M1', 'nmos', [56, 10], 'r', IRLZ44N, 'power');
    c.sym('M2', 'nmos', [56, 36], 'r', IRLZ44N, 'power');
    c.two('RG1', 'res', [46, 10], 'r', 4, { r: 4.7 }); H.w('U2.out', 'RG1.0'); H.w('RG1.1', 'M1.g');
    c.two('RG2', 'res', [46, 36], 'r', 4, { r: 4.7 }); H.w('U3.out', 'RG2.0'); H.w('RG2.1', 'M2.g');
    H.up('M1.d', 2, 'VIN'); H.w('M1.s', 'M2.d'); H.lab('SW', [57, 23]); H.down('M2.s');
    c.wire([57, 23], [60, 23]);
    c.two('L1', 'ind', [60, 23], 'r', 6, { l: 100e-6, dcr: 0.02 });
    c.two('C1', 'cap', [70, 23], 'd', 4, { c: 47e-6, esr: 0.01 }); H.w('L1.1', 'C1.0'); H.gnd('C1.1');
    c.two('RL', 'res', [76, 23], 'd', 4, { r: 6 }); H.w('C1.0', 'RL.0'); H.gnd('RL.1');
    H.pr('SW', [57, 23]); H.pr('HIN', [25, 23]); H.pr('LIN', [25, 25]); H.tp('VOUT', [68, 23]);
    H.tp('HG', [52, 10]); H.tp('LG', [52, 36]); H.i('I L1', 'L1');
  });

  // one leg of the full bridge: two switches, two floating gate sources (E1 on the switch node), s = +1 gate side left, -1 gate side right
  const leg = (c, H, k, s, Mx, hn, ln) => {
    const xc = Mx + s, Ex = Mx - 4 * s, o = s > 0 ? 'r' : 'ml', ro = s > 0 ? 'r' : 'l';
    c.sym('M1' + k, 'nmos', [Mx, 7], o, IRLZ44N, 'power'); c.sym('M2' + k, 'nmos', [Mx, 15], o, IRLZ44N, 'power');
    c.sym('E1' + k, 'vcvs', [Ex, 9], o, { gain: 2.4 }); c.sym('E2' + k, 'vcvs', [Ex, 17], o, { gain: 2.4 });
    c.two('RG1' + k, 'res', [Ex, 7], ro, 2, { r: 4.7 }); c.two('RG2' + k, 'res', [Ex, 15], ro, 2, { r: 4.7 });
    c.wire([xc, 9], [xc, 13]); c.wire([xc, 17], [xc, 28]); H.gnd([xc, 28]);
    H.w([Ex, 11], [xc, 11]);
    c.wire([Ex - 2 * s, 8], [Ex - 4 * s, 8]); c.label(hn, [Ex - 4 * s, 8]); H.gnd([Ex - 2 * s, 10]);
    c.wire([Ex - 2 * s, 16], [Ex - 4 * s, 16]); c.label(ln, [Ex - 4 * s, 16]);
    c.wire([Ex, 19], [Ex, 20]); c.wire([Ex - 2 * s, 18], [Ex - 2 * s, 20], [Ex, 20]); H.gnd([Ex, 20]);
    return xc;
  };

  def({ slug: 'phase-shift-full-bridge-two-deadtime-blocks', category: 'Power and drives', name: 'Phase-shift full bridge with a dead-time block for each leg',
    description: 'Two 20 kHz square waves, the second delayed by 7.5 µs, drive the two legs of a full bridge through one dead-time block per leg. Each block keeps its two switches from conducting together for 200 ns. The load is 4 Ω in series with 100 µH from one switch node to the other. The bridge puts the full 24 V across the load only while the legs disagree, so the delay sets the output power.',
    tags: ['deadtime', 'full bridge', 'phase shift', 'inverter'],
    sim: sim(300e-6, 3e-5, 1e-8, 26, 2e-8) }, c => {
    const H = h2(c);
    H.sq('VA', 6, 24, 'PWMA', 20000); H.sq('VB', 6, 38, 'PWMB', 20000, { delay: 7.5e-6 });
    c.sym('U1', 'deadtime', [10, 24], 'r', { td: 2e-7, vhi: 5 }); H.w([6, 24], 'U1.in'); H.down('U1.gnd'); H.stubs('U1', { outa: 'HA', outb: 'LA' });
    c.sym('U2', 'deadtime', [10, 38], 'r', { td: 2e-7, vhi: 5 }); H.w([6, 38], 'U2.in'); H.down('U2.gnd'); H.stubs('U2', { outa: 'HB', outb: 'LB' });
    const xa = leg(c, H, 'A', 1, 27, 'HA', 'LA'), xb = leg(c, H, 'B', -1, 57, 'HB', 'LB');
    c.wire([xa, 2], [xa, 5]); c.wire([xb, 2], [xb, 5]); c.wire([xa, 2], [xb, 2], [xb + 14, 2]);
    c.two('VBUS', 'vdc', [xb + 14, 2], 'd', 4, { v: 24 }); H.gnd('VBUS.1');
    c.wire([xa, 11], [xa + 4, 11]);
    c.two('L1', 'ind', [xa + 4, 11], 'r', 6, { l: 100e-6, dcr: 0.02 });
    c.two('RL', 'res', [xa + 10, 11], 'r', 6, { r: 4 }); H.w('RL.1', [xb, 11]);
    H.tp('SWA', [xa, 11]); H.tp('SWB', [xb, 11]); H.pr('HA', [15, 23]); H.pr('LA', [15, 25]); H.i('I L1', 'L1');
  });

  def({ slug: 'latching-relay-single-coil-driven-by-h-bridge', category: 'Electromechanical', name: 'Single-coil latching relay set and reset by an H-bridge driver',
    description: 'A single-coil latching relay needs a pulse of one polarity to set it and a pulse of the opposite polarity to reset it, and no current at all to stay in place. An H-bridge driver on 5 V gives both: IN2 high for 20 ms drives the coil one way and the 12 V lamp on the normally open contact lights, IN1 high for 20 ms drives it the other way and the lamp on the normally closed contact takes over. The coil is unpowered between the pulses.',
    tags: ['relay_latch', 'hbridge', 'latching relay', 'coil driver'],
    sim: { dt: 5e-5, speed: 0.01, vRange: 13, simulate: { stop: 0.1, maxStep: 1e-4 } } }, c => {
    const H = h2(c);
    H.rail('V5', 4, 4, 5, 'VM'); H.rail('V12', 4, 18, 12, 'V12');
    H.pw('S1', 14, 15, 'IN1', [[0, 0], [0.06, 0], [0.0601, 5], [0.08, 5], [0.0801, 0], [0.1, 0]]);
    H.pw('S2', 14, 24, 'IN2', [[0, 0], [0.01, 0], [0.0101, 5], [0.03, 5], [0.0301, 0], [0.1, 0]]);
    c.sym('U1', 'hbridge', [26, 16], 'r', {}, 'in1_in2');
    H.up('U1.vm', 2, 'VM'); H.down('U1.gnd');
    H.w([14, 15], 'U1.in1'); H.w([14, 24], [20, 24], [20, 17], 'U1.in2');
    c.sym('K1', 'relay_latch', [44, 16], 'mx', { vcoil: 5, rcoil: 125, t_op: 3e-3, pulse_min: 10e-3, state: 0, imax: 10 }, 'single_coil');
    H.w('U1.out1', [36, 15], [36, 13], 'K1.coil-'); H.w('U1.out2', [38, 17], [38, 19], 'K1.coil+');
    H.up('K1.com', 4, 'V12');
    c.two('LNO', 'lamp', [47, 19], 'd', 6, { v_rated: 12, p_rated: 5 }); H.w('K1.no', 'LNO.0'); H.gnd('LNO.1');
    H.w('K1.nc', [45, 22], [41, 22]); c.two('LNC', 'lamp', [41, 22], 'd', 6, { v_rated: 12, p_rated: 5 }); H.gnd('LNC.1');
    H.pr('IN1', [14, 15]); H.pr('IN2', [14, 24]); H.tp('OUT1', [32, 15]); H.tp('OUT2', [32, 17]); H.tp('LNO', 'LNO.0'); H.tp('LNC', [41, 22]);
  });

  def({ slug: 'mcu-toggle-latching-relay-with-contact-feedback', category: 'Electromechanical', name: 'One-button toggle for a dual-coil latching relay that reads its own contact back',
    description: 'A latching relay holds its position with no power, so a microcontroller that wakes up does not know whether the load is on. Here a second pole of the relay reports the position on pin FB. Each press of the button makes the program read FB and then pulse the set coil for 25 ms if the relay is reset or the reset coil if it is set, through a ULN2003 driver. The lamp follows the button, one press on and the next press off.',
    tags: ['relay_latch', 'mcu', 'darr', 'latching relay', 'feedback contact'],
    sim: { dt: 1e-4, speed: 0.03, vRange: 13, simulate: { stop: 0.35, maxStep: 2e-4 } } }, c => {
    const H = h2(c);
    H.rail('V5', 4, 34, 5, 'VCC'); H.rail('V12', 14, 34, 12, 'V12');
    c.sym('U1', 'mcu', [16, 14], 'r', { code: lines(
      '# toggle a dual coil latching relay on every button press, FB (pole 2) tells which way it is set',
      'pin BTN in pullup', 'pin FB in pullup', 'pin FBN in pullup', 'pin RST out', 'pin SET out',
      'when BTN falls', '  wait 20ms', '  if FB is low', '    RST on', '    wait 25ms', '    RST off', '  else', '    SET on', '    wait 25ms', '    SET off', '  end', 'end',
      'every 50ms', '  if FB == FBN', '    print "contact fault"', '  end', 'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('SB', 'vswitch', [8, 12], 'r', { von: 2.5, voff: 2.5, ron: 0.1, roff: 1e9 });
    H.w('SB.b', 'U1.btn'); H.w('SB.a', [4, 12]); H.gnd([4, 12]);
    c.two('VB', 'vpwl', [7, 17], 'd', 4, { points: [[0, 0], [0.02, 0], [0.0201, 5], [0.04, 5], [0.0401, 0], [0.15, 0], [0.1501, 5], [0.17, 5], [0.1701, 0], [0.27, 0], [0.2701, 5], [0.29, 5], [0.2901, 0], [0.35, 0]] });
    H.w('SB.c+', 'VB.0'); H.w('SB.c-', [9, 15]); H.gnd([9, 15]); H.gnd('VB.1');
    c.sym('U2', 'darr', [38, 19], 'r', {}, 'uln2003');
    H.w('U1.rst', 'U2.in1'); H.w('U1.set', [26, 15], 'U2.in2');
    H.up('U2.com', 2, 'VCC'); H.down('U2.gnd');
    c.sym('K1', 'relay_latch', [54, 18], 'r', { vcoil: 5, rcoil: 125, t_op: 3e-3, pulse_min: 10e-3, state: 0, imax: 10 }, 'dual_coil_2p');
    H.up('K1.set+', 2, 'VCC'); H.up('K1.reset+', 2, 'VCC');
    H.w('K1.set-', [50, 23], 'U2.out2'); H.w('K1.reset-', [52, 25], 'U2.out1');
    H.stubs('U2', { in3: 0, in4: 0, in5: 0, in6: 0, in7: 0, out3: 0, out4: 0, out5: 0, out6: 0, out7: 0 });
    c.two('LNC', 'lamp', [55, 9], 'd', 6, { v_rated: 12, p_rated: 5 }); H.w('LNC.1', 'K1.nc1');
    c.two('LNO', 'lamp', [57, 9], 'd', 6, { v_rated: 12, p_rated: 5 }); H.w('LNO.1', 'K1.no1');
    c.wire([55, 9], [57, 9]); c.wire([55, 9], [55, 7]); c.label('V12', [55, 7]);
    H.down('K1.com1'); H.down('K1.com2');
    H.up('K1.no2', 3, 'FB'); H.up('K1.nc2', 3, 'FBN');
    H.stubs('U1', { fb: 'FB', fbn: 'FBN' });
    H.tp('BTN', [11, 12]); H.tp('SET', [26, 15]); H.tp('RST', [26, 13]); H.tp('LNO', 'LNO.1'); H.tp('LNC', 'LNC.1');
  });

  def({ slug: 'mcu-time-proportional-heater-control-dc-ssr', category: 'Power and drives', name: 'Time-proportional heater control with a DC solid-state relay',
    description: 'A 3.3 V microcontroller pin drives the input LED of a DC solid-state relay through 270 Ω, 7.8 mA against the 5 mA the relay needs. The relay output switches a 12 V, 18 W heater. A very slow PWM at 2 Hz with 30 % duty turns the heater on for 0.15 s of every 0.5 s, which gives 30 % of the full power with a relay that never wears out.',
    tags: ['ssr', 'heater', 'mcu', 'pwm', 'time proportional'],
    sim: { dt: 1e-4, speed: 0.1, vRange: 13, simulate: { stop: 1.1, maxStep: 2e-4 } } }, c => {
    const H = h2(c);
    H.rail('V3', 4, 26, 3.3, 'VCC'); H.rail('V12', 14, 26, 12, 'V12');
    c.sym('U1', 'mcu', [16, 12], 'r', { code: lines('# time-proportional control: 30 % of every 0.5 s', 'pin HEAT pwm 2Hz', 'HEAT = 0.3') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.two('R1', 'res', [24, 12], 'r', 4, { r: 270 }); H.w('U1.heat', 'R1.0');
    c.sym('K1', 'ssr', [36, 12], 'r', { if_on: 5e-3, ron: 0.1 }, 'dc');
    H.w('R1.1', [29, 12], [29, 11], 'K1.in+'); H.stubs('K1', { 'in-': 0 }); H.stubs('K1', { out1: 'V12' });
    c.two('RH', 'res', [43, 13], 'd', 6, { r: 8 }); H.w('K1.out2', 'RH.0'); H.gnd('RH.1');
    H.tp('HEAT', [22, 12]); H.tp('HEATV', [41, 13]); H.i('I heater', 'RH');
  });

  def({ slug: 'mcu-burst-fire-heater-control-zero-cross-ssr', category: 'Power and drives', name: 'Burst-fire control of a mains heater with a zero-cross AC solid-state relay',
    description: 'A microcontroller switches the input of a zero-cross AC solid-state relay on for 100 ms and off for 100 ms. The relay turns on near a zero crossing of the 230 V, 50 Hz mains and turns off at a current zero, so the 100 Ω heater (530 W) gets whole mains cycles, five of every ten, and its power is half of full power with no radio noise from phase cutting.',
    tags: ['ssr', 'burst fire', 'zero cross', 'mains', 'mcu'],
    sim: { dt: 1e-5, speed: 0.05, vRange: 350, simulate: { stop: 0.4 } } }, c => {
    const H = h2(c);
    H.rail('V3', 4, 26, 3.3, 'VCC');
    c.sym('U1', 'mcu', [16, 12], 'r', { code: lines('# burst fire: 5 whole mains cycles on, 5 off', 'pin SSR out', 'loop', '  SSR on', '  wait 100ms', '  SSR off', '  wait 100ms', 'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.two('R1', 'res', [24, 12], 'r', 4, { r: 270 }); H.w('U1.ssr', 'R1.0');
    c.sym('K1', 'ssr', [36, 12], 'r', { if_on: 5e-3, ron: 0.1, imax: 5 }, 'ac');
    H.w('R1.1', [29, 12], [29, 11], 'K1.in+'); H.stubs('K1', { 'in-': 0 });
    c.two('VM', 'vsin', [46, 15], 'd', 4, { amp: 325, freq: 50, offset: 0 }); H.gnd('VM.1');
    H.w('K1.out1', [46, 11], 'VM.0');
    c.two('RH', 'res', [41, 13], 'd', 6, { r: 100 }); H.w('K1.out2', 'RH.0'); H.gnd('RH.1');
    H.tp('SSR', [22, 12]); H.tp('MAINS', [46, 11]); H.tp('HEATV', [41, 13]); H.i('I heater', 'RH');
  });

  def({ slug: 'led-driver-boost-cc-three-white-leds-from-5v', category: 'LED drivers', name: 'Peak-current boost LED driver: three white LEDs from 5 V at about 0.5 A',
    description: 'A current-mode LED controller turns the switch on at every 300 kHz clock edge and off when the voltage across a 0.15 Ω resistor in the switch path reaches 0.2 V, a 1.33 A peak in the 47 µH inductor. The inductor, a Schottky diode and a 10 µF capacitor lift the 5 V supply to the 10.8 V that three white LEDs need, and the string carries 0.48 A. Because the controller limits the peak current and does not measure the LEDs, the LED current moves with the supply.',
    tags: ['ledctl', 'boost', 'constant current', 'led driver'],
    sim: { dt: 1e-7, speed: 2e-4, vRange: 14, simulate: { stop: 1.5e-3, maxStep: 2e-7 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 12, 5, 'VIN');
    c.two('L1', 'ind', [12, 12], 'r', 6, { l: 47e-6, dcr: 0.05 }); H.w('V1.0', 'L1.0');
    c.sym('S1', 'vswitch', [22, 16], 'd', { ron: 0.1, roff: 1e8, von: 4, voff: 3 });
    H.w('L1.1', [22, 12], 'S1.a'); H.gnd('S1.c-');
    c.two('RS', 'res', [22, 18], 'd', 4, { r: 0.15 }); H.gnd('RS.1');
    c.two('D1', 'diode', [24, 12], 'r', 4, { is: 1e-6, n: 1.1, rs: 0.1 }, 'schottky'); H.w([22, 12], 'D1.0');
    c.two('C1', 'cap', [30, 12], 'd', 4, { c: 10e-6, esr: 0.02 }); H.w('D1.1', [36, 12]); H.gnd('C1.1');
    ['LD1', 'LD2', 'LD3'].forEach((k, i) => c.two(k, 'led', [36, 12 + 4 * i], 'd', 4, { color: 'white', rs: 0.5 }));
    H.gnd([36, 24]);
    c.sym('U1', 'ledctl', [14, 26], 'mx', { vcs: 0.2, fsw: 3e5 }, 'boost_cc');
    H.stubs('U1', { vin: 'VIN', dim: 'VIN' }); H.up('U1.gnd', 2);
    H.w('U1.cs', [24, 27], [24, 18], 'RS.0'); H.w('U1.gate', [19, 25], [19, 15], 'S1.c+');
    H.tp('SW', [22, 12]); H.tp('LEDP', [32, 12]); H.tp('CS', [24, 20]); H.pr('GATE', [19, 25]); H.i('I L1', 'L1'); H.i('I RS', 'RS'); H.i('I LED', 'LD2');
  });

  def({ slug: 'led-driver-buck-cc-pwm-dimmed-two-white-leds', category: 'LED drivers', name: 'Peak-current buck LED driver with PWM dimming on the DIM pin',
    description: 'A current-mode LED controller drives a high-side switch from 12 V into a 220 µH inductor and two white LEDs in series, 7.2 V. A 0.5 Ω resistor in the LED return gives the controller its current sense and it ends each cycle at 0.2 V, so the current peaks at 0.4 A. A 200 Hz square wave on the DIM pin switches the converter on for 30 % of every 5 ms, so the LEDs run at about 30 % of the brightness.',
    tags: ['ledctl', 'buck', 'pwm dimming', 'led driver'],
    sim: { dt: 1e-7, speed: 5e-4, vRange: 14, simulate: { stop: 0.012, maxStep: 2e-7 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 28, 12, 'VIN'); H.sq('VDIM', 10, 38, 'DIM', 200, { duty: 0.3 });
    c.sym('U1', 'ledctl', [14, 20], 'r', { vcs: 0.2, fsw: 3e5 }, 'buck_cc');
    H.stubs('U1', { vin: 'VIN', dim: 'DIM' }); H.down('U1.gnd');
    c.sym('S1', 'vswitch', [28, 28], 'mx', { ron: 0.1, roff: 1e8, von: 4, voff: 3 });
    H.w('V1.0', [26, 28], 'S1.a'); H.up('S1.c-', 2); H.w('U1.gate', [27, 21], 'S1.c+');
    H.w('S1.b', [32, 28]);
    c.two('L1', 'ind', [32, 28], 'r', 6, { l: 220e-6, dcr: 0.05 });
    c.two('D1', 'diode', [32, 34], 'u', 4, { is: 1e-6, n: 1.1, rs: 0.1 }, 'schottky'); H.w([32, 28], [32, 30]); H.gnd('D1.0');
    c.two('LD1', 'led', [38, 28], 'u', 4, { color: 'white', rs: 0.5 }); H.w('L1.1', 'LD1.0');
    c.two('LD2', 'led', [38, 24], 'u', 4, { color: 'white', rs: 0.5 });
    c.two('RS', 'res', [38, 20], 'r', 4, { r: 0.5 }); H.gnd('RS.1');
    H.w('U1.cs', [34, 19], [34, 20], 'RS.0');
    H.tp('SW', [30, 28]); H.tp('CS', [36, 20]); H.pr('DIM', [9, 21]); H.pr('GATE', [27, 21]); H.i('I LED', 'LD1'); H.i('I L1', 'L1');
  });
}
