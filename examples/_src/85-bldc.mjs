import { withLay2 as withLay } from './_x2.mjs';

// EX2 batch 6: bldc motor circuits. bldc hall variant pins (by name): u v w ha hb hc hvcc hgnd (Hall outputs are open drain).
const sim = (stop, speed, dt = 1e-4, vRange = 12) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const MOTOR = { kv: 200, r_phase: 2, l_phase: 1e-3, poles: 8, j: 2e-6 };

/** The three sine phases, the 5 V supply for the Hall sensors, the motor and the three Hall pull-ups. */
function motor(L, load = 0) {
  L.vsn('VU', 3, 4, 'PU', { amp: 8, freq: 50, phase: 0 });
  L.vsn('VV', 9, 4, 'PV', { amp: 8, freq: 50, phase: -120 });
  L.vsn('VW', 15, 4, 'PW', { amp: 8, freq: 50, phase: -240 });
  L.vdc('V5', 21, 4, 5, 'VCC');
  L.sym('M1', 'bldc', [40, 18], 'r', { ...MOTOR, t_load: load }, 'hall', { u: 'PU', v: 'PV', w: 'PW', ha: 'HA', hb: 'HB', hc: 'HC', hvcc: 'VCC', hgnd: 'GND' });
  L.two('RA', 'res', [54, 12], 'd', 4, { r: 10000 }, undefined, ['VCC', 'HA']);
  L.two('RB', 'res', [58, 12], 'd', 4, { r: 10000 }, undefined, ['VCC', 'HB']);
  L.two('RC', 'res', [62, 12], 'd', 4, { r: 10000 }, undefined, ['VCC', 'HC']);
}

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'bldc-three-phase-sine-drive-hall', category: 'Motors', name: 'Brushless motor on a three-phase sine drive, with its Hall sensors',
    description: 'A brushless DC motor has three star-connected windings. Three sine voltages 120 degrees apart make a rotating field that the rotor follows. Here the sources are 8 V peak at 50 Hz and the motor has 8 poles (4 pole pairs), so the rotor should turn 12.5 times a second, 750 rpm. The three Hall sensors, open-drain outputs with 10 kΩ pull-ups, show whether it does: once the rotor has locked on, each one toggles every 10 ms.',
    sim: sim(0.4, 0.04, 1e-4, 10) }, L => {
    motor(L);
    probes(L, 'PU', 'HA', 'HB', 'HC');
    L.probeI('I phase U', 'M1', 'u');
  });

  def({ slug: 'bldc-hall-xor-tachometer', category: 'Motors', name: 'Tachometer from the Hall sensors: two XOR gates make six pulses a turn',
    description: 'The three Hall sensors of a brushless motor are 120 electrical degrees apart. Exclusive ORing all three gives a signal that changes at every Hall edge, which is six times per electrical revolution, so it is three times as fast as one sensor. With the motor locked to the 50 Hz field the Hall signals run at 50 Hz and the XOR output at 150 Hz, a speed signal with three times the resolution that a counter can read.',
    sim: sim(0.4, 0.04, 1e-4, 10) }, L => {
    motor(L);
    L.sym('X1', 'xor', [78, 14], 'r', {}, undefined, ['HA', 'HB', 'HAB']);
    L.sym('X2', 'xor', [90, 20], 'r', {}, undefined, ['HAB', 'HC', 'TACH']);
    L.ledh('DT', 96, 20, 'TACH', 'green');
    probes(L, 'HA', 'HB', 'HC', 'TACH');
  });

  def({ slug: 'bldc-sine-drive-with-load-torque', category: 'Motors', name: 'Brushless motor under load: the phase current rises, the speed stays locked',
    description: 'The same three-phase sine drive as the Hall example, now with a 0.02 N m load torque on the shaft. A synchronous motor does not slow down under load: the rotor falls back behind the rotating field by a load angle and keeps the same speed. The Hall sensors show both: they still toggle every 10 ms, but every edge arrives 0.23 ms later than without the load, about 4 electrical degrees at 50 Hz, and the phase current amplitude changes from 2.98 A to 2.76 A.',
    sim: sim(0.4, 0.04, 1e-4, 10) }, L => {
    motor(L, 0.02);
    probes(L, 'PU', 'HA', 'HB', 'HC');
    L.probeI('I phase U', 'M1', 'u');
  });
}
