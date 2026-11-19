import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 2, batch F: the last MQ-7 and IGBT examples. Hand-placed.
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });

export default function (def) {
  def({ slug: 'mq7-co-alarm-heater-cycle-sample-window', category: 'Sensors', name: 'MQ-7 carbon monoxide alarm that reads the sensor at the end of the low-heat phase',
    description: 'An MQ-7 sensor measures carbon monoxide at a low heater temperature, so its heater is cycled between 5 V and 1.4 V: 60 s hot to clean the element and 90 s cool to measure. Here the cycle is shortened a thousand times to 60 ms and 90 ms. The sensor voltage SIG is compared with 0.8 V and the alarm LED may light only in a short window at the end of the cool phase, where the reading is valid. At 400 ppm SIG is 1.06 V in the window and the alarm lights, at 100 ppm it is 0.49 V and it does not.',
    tags: ['gas', 'mq-7', 'co', 'heater cycle'],
    sim: sim(0.45, 0.045, 5e-4, 5) }, c => {
    const H = hand(c);
    H.vsrc('VS', 'vdc', 4, 8, { v: 5 }, 'VCC');
    c.two('VH', 'vpulse', [4, 18], 'd', 4, { v1: 1.4, v2: 5, delay: 0.09, rise: 1e-4, fall: 1e-4, width: 0.06, period: 0.15 }); H.gnd('VH.1');
    H.vsrc('VR', 'vdc', 4, 28, { v: 0.8 }, 'REF');
    c.two('VW', 'vpulse', [4, 38], 'd', 4, { v1: 0, v2: 5, delay: 0.075, rise: 1e-4, fall: 1e-4, width: 0.012, period: 0.15 }); H.lab('WIN', 'VW.0'); H.gnd('VW.1');
    c.sym('S1', 'gas', [16, 12], 'r', { ppm: 400, tau_heat: 0.03 }, 'mq7');
    H.w('VH.0', [8, 18], [8, 11], 'S1.h1'); H.gnd('S1.h2'); H.lab('VCC', 'S1.a'); H.pr('VHT', [8, 14]);
    c.two('RL', 'res', [22, 13], 'd', 4, { r: 10000 }); H.w('S1.b', 'RL.0'); H.gnd('RL.1');
    c.sym('U1', 'comparator', [30, 13], 'r', {});
    H.w([22, 13], [25, 13], [25, 14], 'U1.in+'); H.lab('REF', 'U1.in-'); H.lab('VCC', 'U1.v+'); H.gnd('U1.v-');
    c.sym('G1', 'gate', [40, 14], 'r', {}, 'and2');
    H.w('U1.out', [35, 13], 'G1.in1'); H.lab('WIN', 'G1.in2');
    c.two('RD', 'res', [46, 14], 'r', 4, { r: 470 }); H.w('G1.out', 'RD.0');
    c.two('D1', 'led', [50, 14], 'r', 4, { color: 'red' }); H.w('RD.1', 'D1.0'); H.gnd('D1.1');
    H.tp('SIG', [20, 13]); H.tp('CMP', [35, 13]); H.tp('ALARM', [44, 14]);
  });

  def({ slug: 'igbt-pwm-chopper-dc-motor-48v', category: 'Power and drives', name: 'IGBT chopper that controls the speed of a 48 V DC motor with a 5 kHz PWM gate drive',
    description: 'A low-side IGBT switches a 48 V brushed DC motor at 5 kHz. A freewheel diode across the motor keeps its current flowing while the IGBT is off. The motor sees the average of the switched voltage, so a duty cycle of 50 percent gives about half of the supply voltage and half of the speed. The gate is driven with 15 V through 10 Ω. With a load torque the motor draws 3.3 A on average, 2.7 A to 3.9 A with the ripple, and the IGBT drops only about 1.3 V while it conducts, much less loss than a linear control.',
    tags: ['igbt', 'chopper', 'dc motor', 'pwm'],
    sim: sim(0.2, 0.02, 4e-6, 50) }, c => {
    const H = hand(c);
    H.vsrc('V1', 'vdc', 4, 8, { v: 48 }, 'V48');
    c.two('M1', 'dcmotor', [16, 8], 'd', 6, { v_rated: 48, rpm_noload: 3000, i_stall: 8, l: 2e-3, t_load: 0.5 }, 'brushed'); H.lab('V48', 'M1.0');
    c.two('D1', 'diode', [24, 16], 'u', 8, {}, 'rectifier'); H.lab('V48', 'D1.1');
    c.sym('Q1', 'igbt', [15, 19], 'r', { vth: 5, kp: 2, vce_sat: 1.8 });
    c.two('RG', 'res', [9, 19], 'r', 3, { r: 10 });
    c.two('VG', 'vsquare', [6, 19], 'd', 4, { vlo: 0, vhi: 15, freq: 5000, duty: 0.5 });
    H.w('M1.1', [16, 16], [24, 16]); H.w([16, 16], 'Q1.c');
    H.w('VG.0', [8, 19], 'RG.0'); H.w('RG.1', 'Q1.g');
    H.gnd('VG.1'); H.gnd('Q1.e');
    H.pr('GATE', 'VG.0'); H.tp('COLL', [20, 16]);
    H.i('I motor', 'M1');
  });
}
