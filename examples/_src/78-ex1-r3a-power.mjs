import { hand, sim, ledLoad } from './_r3a.mjs';

// 0.9.0 examples run, agent EX1 round 3a: soft-start and under-voltage lockout blocks (power management) and a Li-ion charger with a temperature window (batteries), hand-placed.
export default function (def) {
  def({ slug: 'softstart-led-strip-fade-in-pwm', category: 'Power management', name: 'LED strip that fades in smoothly: a soft-start ramp compared with a triangle wave',
    description: 'When the enable input rises at 50 ms a soft-start block ramps its output from 0 V to 4 V, reaching it at 0.45 s. A comparator compares that ramp with a 500 Hz triangle wave of 0 to 5 V, so the PWM duty of an N-channel MOSFET rises linearly from 0 to 80 percent and a 12 V strip of three white LEDs fades in instead of switching on with a jump. The average LED current rises from 0 to 16 mA.',
    tags: ['softstart', 'led strip', 'pwm', 'fade in', 'dimming'],
    sim: sim(0.6, 0.06, 4e-5, 12) }, c => {
    const H = hand(c);
    H.vsrc('VE', 'vpwl', 4, 10, { points: [[0, 0], [0.05, 0], [0.0501, 5], [0.6, 5]] });
    c.sym('U1', 'softstart', [14, 12], 'r', { vset: 4, tss: 0.4, vhi: 5 });
    H.w('VE.0', [10, 10], 'U1.en'); H.gnd('U1.gnd');
    c.two('VT', 'vpulse', [24, 2], 'd', 4, { v1: 0, v2: 5, rise: 0.99e-3, fall: 0.99e-3, width: 20e-6, period: 2e-3 }); H.gnd('VT.1');
    c.sym('U2', 'comparator', [28, 13], 'r', {}); H.lab('VCC', 'U2.v+'); H.gnd('U2.v-');
    H.w('U1.out', [20, 12], [20, 14], 'U2.in+');
    H.w('VT.0', [22, 2], [22, 12], 'U2.in-');
    H.vsrc('V1', 'vdc', 4, 22, { v: 5 }, 'VCC');
    H.vsrc('V2', 'vdc', 10, 22, { v: 12 }, 'V12');
    c.sym('Q1', 'nmos', [38, 22], 'r', { vto: 2, kp: 20 }, 'power');
    H.w('U2.out', [34, 13], [34, 22], 'Q1.g'); H.gnd('Q1.s');
    c.two('R1', 'res', [39, 2], 'd', 4, { r: 120 }); H.lab('V12', 'R1.0');
    c.two('D1', 'led', [39, 6], 'd', 4, { color: 'white' });
    c.two('D2', 'led', [39, 10], 'd', 4, { color: 'white' });
    c.two('D3', 'led', [39, 14], 'd', 4, { color: 'white' });
    H.w('D3.1', 'Q1.d');
    H.tp('EN', [7, 10]); H.tp('RAMP', [19, 12]); H.tp('TRI', [22, 7]); H.tp('GATE', [34, 18]);
    H.i('I led', 'D2');
  });

  def({ slug: 'battery-fan-uvlo-cutoff-soft-start-ramp', category: 'Power management', name: 'Battery-powered fan with a soft start and an under-voltage cut-off',
    description: 'A 12 V brushed motor fan runs from a battery through a low-side N-channel MOSFET. A soft-start block ramps the gate voltage from 0 to 10 V in 0.6 s, so the starting current rises smoothly instead of hitting the 3 A stall value. An under-voltage lockout block watches the battery: it enables the soft start above 10.5 V and removes it below 10.0 V. The battery sags from 12.4 V to 9 V between 1.0 s and 1.6 s and the lockout stops the fan at 1.4 s.',
    tags: ['uvlo', 'softstart', 'battery', 'fan', 'motor'],
    sim: sim(2.0, 0.2, 8e-4, 13) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vpwl', 4, 4, { points: [[0, 12.6], [1.0, 12.4], [1.6, 9.0], [2.0, 9.0]] }, 'VBAT');
    c.sym('U1', 'uvlo', [16, 10], 'r', { von: 10.5, voff: 10, vhi: 5 });
    H.lab('VBAT', 'U1.in'); H.gnd('U1.gnd');
    c.sym('U2', 'softstart', [28, 10], 'r', { vset: 10, tss: 0.6, vhi: 5 });
    H.w('U1.out', 'U2.en'); H.gnd('U2.gnd');
    c.sym('Q1', 'nmos', [38, 12], 'r', { vto: 2, kp: 0.5 }, 'power');
    H.w('U2.out', [34, 10], [34, 12], 'Q1.g'); H.gnd('Q1.s');
    c.two('M1', 'dcmotor', [39, 2], 'd', 4, { v_rated: 12, i_stall: 3 }, 'fan'); H.lab('VBAT', 'M1.0');
    c.two('D1', 'diode', [42, 10], 'u', 8, {});
    H.w('M1.1', 'Q1.d'); H.w('D1.0', [39, 10]); H.w('D1.1', [42, 2], [39, 2]);
    H.tp('EN', [22, 10]); H.tp('RAMP', [34, 11]); H.tp('MOTOR', [39, 8]);
    H.i('I fan', 'M1');
  });

  def({ slug: 'supercapacitor-energy-harvester-uvlo-burst-load', category: 'Power management', name: 'Energy harvester that charges a capacitor and runs a load in bursts with an UVLO',
    description: 'A weak source (5 V through 100 Ω) charges a 4.7 mF storage capacitor. An under-voltage lockout block turns an N-channel MOSFET on when the capacitor reaches 4.2 V and off again below 3.0 V, so a 10 Ω load (a radio transmitter, 0.4 A) gets short bursts of 16 ms every 0.44 s instead of starving the source. The block gives the hysteresis that a single threshold would not.',
    tags: ['uvlo', 'energy harvesting', 'supercapacitor', 'burst', 'hysteresis'],
    sim: sim(4, 0.4, 5e-4, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 6, { v: 5 });
    c.two('R1', 'res', [8, 6], 'r', 4, { r: 100 });
    H.w('V1.0', 'R1.0');
    c.two('C1', 'cap', [12, 6], 'd', 4, { c: 4.7e-3, esr: 0.05 }); H.gnd('C1.1');
    c.sym('U1', 'uvlo', [24, 10], 'r', { von: 4.2, voff: 3.0, vhi: 5 }); H.gnd('U1.gnd');
    H.w('R1.1', [18, 6], [18, 10], 'U1.in');
    c.sym('Q1', 'nmos', [34, 12], 'r', { vto: 2, kp: 20 }, 'power');
    H.w('U1.out', [30, 10], [30, 12], 'Q1.g'); H.gnd('Q1.s');
    c.two('RL', 'res', [35, 6], 'd', 4, { r: 10 });
    H.w('R1.1', [35, 6]); H.w('RL.1', 'Q1.d');
    H.tp('CAP', [14, 6]); H.tp('ON', [29, 10]);
    H.i('I load', 'RL');
  });

  def({ slug: 'tp4056-li-ion-charger-ntc-temperature-window', category: 'Batteries and charging', name: 'TP4056 Li-ion charger that pauses outside a temperature window set by an NTC',
    description: 'A TP4056 class linear charger charges a Li-ion cell at 1 A (1.2 kΩ on PROG). A 10 kΩ NTC thermistor in a divider on the TEMP pin lets the charge run only while the pin is between 45 and 80 percent of the supply, here between about 8 and 46 degrees. At 25 degrees the cell takes 1 A and the CHRG lamp is on. When the NTC reads 50 degrees the charger stops and the current drops to zero.',
    tags: ['charger', 'tp4056', 'li-ion', 'ntc', 'temperature'],
    sim: sim(0.02, 0.002, 2e-5, 5) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 4, { v: 5 }, 'USB');
    c.sym('U1', 'charger', [24, 14], 'r', { vfloat: 4.2, k_prog: 1200 }, 'tp4056');
    H.lab('USB', 'U1.vcc'); H.gnd('U1.gnd'); H.lab('USB', 'U1.ce');
    c.two('RP', 'res', [14, 14], 'd', 4, { r: 1200 }); H.gnd('RP.1');
    H.w('RP.0', 'U1.prog');
    c.two('R1', 'res', [10, 6], 'd', 4, { r: 5100 }); H.lab('USB', 'R1.0');
    c.two('NT', 'ntc', [10, 10], 'd', 4, { r25: 10000, beta: 3950, t_amb: 25 }); H.gnd('NT.1');
    H.w([10, 10], [16, 10], [16, 12], 'U1.temp');
    c.two('BT', 'battery', [44, 12], 'd', 4, { soc: 0.5 }, 'liion'); H.gnd('BT.1');
    H.w('U1.bat', 'BT.0');
    c.two('R3', 'res', [33, 26], 'u', 4, { r: 470 }); H.lab('USB', 'R3.0');
    c.two('D3', 'led', [33, 22], 'u', 4, { color: 'red' });
    H.w('D3.1', [33, 16], 'U1.chrg');
    c.two('R4', 'res', [37, 26], 'u', 4, { r: 470 }); H.lab('USB', 'R4.0');
    c.two('D4', 'led', [37, 22], 'u', 4, { color: 'green' });
    H.w('D4.1', [37, 14], 'U1.stdby');
    H.tp('TEMP', [13, 10]); H.tp('BAT', [40, 12]); H.tp('CHRG', [31, 16]);
    H.i('I bat', 'BT');
  });
}
