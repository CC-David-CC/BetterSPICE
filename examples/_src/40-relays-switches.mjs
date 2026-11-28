import { withLay } from './_lay.mjs';

// Relays, load switches and driver arrays. Relays are 12 V parts: vcoil 12, rcoil 400, operate 3 ms, release 2 ms.
// relay pins (rotation 'r'): coil+ (-2,-3) coil- (-2,3) com (2,3) no (2,-3) [spdt: no (3,-3) nc (1,-3)].
const sim = (stop, speed, dt = 2e-5) => ({ dt, speed, vRange: 12, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const RLY = { vcoil: 12, rcoil: 400, t_op: 3e-3, t_rel: 2e-3, lcoil: 0.02 };
const relay = (L, id, at, variant, cp, cm, contacts, p = {}) => L.sym(id, 'relay', at, 'r', { ...RLY, ...p }, variant, [cp, cm, ...contacts]);
/** pulse list -> pwl between 0 and v */
const pulses = (list, tEnd, v = 12, base = 0) => { const pts = [[0, base]]; for (const [a, b] of list) pts.push([a, base], [a + 1e-6, v], [b, v], [b + 1e-6, base]); pts.push([tEnd, base]); return pts; };
const lamp = (L, id, x, y, net, color = 'yellow') => { L.two('R' + id, 'res', [x, y], 'r', 3, { r: 470 }, undefined, [net, '-']); L.two(id, 'led', [x + 3, y], 'r', 4, { color }, undefined, ['-', 'GND']); };

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Electromechanical';

  def({ slug: 'relay-self-hold-start-stop', category: cat, name: 'Relay self-holding circuit (start / stop)',
    description: 'The classic motor-starter circuit: a short START pulse energises the relay through a diode, its own contact then feeds the coil from the supply through the normally-closed STOP button, so it stays on after START is released. Opening STOP (the supply dips to 0 for a moment) drops it out, and it stays off until START is pressed again.',
    sim: sim(100e-3, 1e-2) }, L => {
    L.vpl('VSTART', 3, 4, 'START', pulses([[5e-3, 8e-3], [60e-3, 63e-3]], 100e-3));
    L.vpl('VSTOP', 9, 4, 'STOPV', [[0, 12], [40e-3, 12], [40.001e-3, 0], [44e-3, 0], [44.001e-3, 12], [100e-3, 12]]);
    L.two('D1', 'diode', [20, 12], 'r', 6, {}, 'rectifier', ['START', 'COILP']);
    relay(L, 'K1', [36, 20], 'spst_no', 'COILP', 'GND', ['STOPV', 'COILP']);
    L.two('D2', 'diode', [28, 30], 'u', 6, {}, 'rectifier', ['GND', 'COILP']);
    lamp(L, 'D3', 44, 20, 'COILP', 'green');
    probes(L, 'START', 'STOPV', 'COILP');
  });

  def({ slug: 'two-relay-interlock', category: cat, name: 'Two-relay electrical interlock (forward / reverse)',
    description: 'Contactors for forward and reverse must never be energised together or the supply is shorted through the motor reversing contacts. Each coil is fed through the other relay’s normally-closed contact, so once K1 (forward) is on, pressing REV does nothing until FWD is released. Then K2 takes over. FWD is held 5 to 40 ms, REV 20 to 70 ms.',
    sim: sim(100e-3, 1e-2) }, L => {
    L.vpl('VF', 3, 4, 'FWD', pulses([[5e-3, 40e-3]], 100e-3));
    L.vpl('VR', 9, 4, 'REV', pulses([[20e-3, 70e-3]], 100e-3));
    relay(L, 'K1', [26, 24], 'spdt', 'K1P', 'GND', ['REV', undefined, 'K2P']);
    relay(L, 'K2', [48, 24], 'spdt', 'K2P', 'GND', ['FWD', undefined, 'K1P']);
    L.two('D1', 'diode', [20, 34], 'u', 6, {}, 'rectifier', ['GND', 'K1P']);
    L.two('D2', 'diode', [42, 34], 'u', 6, {}, 'rectifier', ['GND', 'K2P']);
    lamp(L, 'DA', 60, 18, 'K1P', 'green'); lamp(L, 'DB', 60, 26, 'K2P', 'red');
    probes(L, 'FWD', 'REV', 'K1P', 'K2P');
  });

  def({ slug: 'relay-timer-555-monostable', category: cat, name: 'Timed relay with a 555 monostable',
    description: 'A 555 in monostable mode turns a 1 ms active-low trigger pulse into a 30 ms output pulse (1.1 × 27 kΩ × 1 µF) that holds a relay in. The relay contact switches the lamp for exactly that time. A diode across the coil absorbs the turn-off spike. The same circuit with a bigger capacitor gives timers of minutes.',
    sim: sim(100e-3, 1e-2) }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    L.vpl('VT', 9, 4, 'TRIGIN', [[0, 9], [10e-3, 9], [10.001e-3, 0], [11e-3, 0], [11.001e-3, 9], [100e-3, 9]]);
    L.sym('U1', 'timer555', [40, 28], 'r', {}, undefined, ['GND', 'TRIGIN', 'OUT', 'VCC', 'CTRL', 'TH', 'TH', 'VCC']);
    L.two('CC', 'cap', [46, 40], 'd', 4, { c: 10e-9 }, undefined, ['CTRL', 'GND']);
    L.two('RA', 'res', [34, 8], 'd', 4, { r: 27000 }, undefined, ['VCC', 'TH']);
    L.two('CA', 'cap', [40, 12], 'd', 4, { c: 1e-6 }, undefined, ['TH', 'GND']);
    relay(L, 'K1', [62, 28], 'spst_no', 'OUT', 'GND', ['V9', 'LAMP'], { vcoil: 9, rcoil: 300 });
    L.vdc('VL', 3, 14, 9, 'V9');
    L.two('D1', 'diode', [54, 36], 'u', 6, {}, 'rectifier', ['GND', 'OUT']);
    lamp(L, 'D2', 70, 20, 'LAMP', 'yellow');
    probes(L, 'TRIGIN', 'TH', 'OUT', 'LAMP');
  });

  def({ slug: 'relay-buzzer-self-interrupting', category: cat, name: 'Relay buzzer (self-interrupting coil)',
    description: 'The coil current runs through the relay’s own normally-closed contact: when the relay pulls in, the contact opens and cuts the current, the armature falls back, the contact closes again, and the cycle repeats: an electromechanical oscillator whose period is the relay’s operate time plus its release time (5 ms + 3 ms, about 120 Hz in this model). It is how the first electric doorbells buzzed.',
    sim: sim(50e-3, 2e-3, 4e-6) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    relay(L, 'K1', [30, 22], 'spst_nc', 'V12', 'COILN', ['COILN', 'GND'], { t_op: 5e-3, t_rel: 3e-3 });
    L.two('D1', 'diode', [22, 30], 'u', 6, {}, 'rectifier', ['COILN', 'V12']);
    probes(L, 'COILN');
    L.probeI('I coil', 'K1', 0);
  });

  def({ slug: 'relay-logic-gates-and-or-not', category: cat, name: 'Relay logic: AND, OR and NOT',
    description: 'Before transistors, logic was built from relays. Contacts in series pass current only if both relays are on (AND), contacts in parallel if either is (OR), and a normally-closed contact inverts (NOT). Inputs A and B are 12 V levels stepping through all four combinations, the lamps show the three results.',
    sim: sim(160e-3, 1.6e-2, 5e-5) }, L => {
    L.vsq('VA', 3, 4, 'A', 12.5, { vhi: 12 }); L.vsq('VB', 9, 4, 'B', 6.25, { vhi: 12 }); L.vdc('V12', 15, 4, 12, 'V12');
    relay(L, 'K1', [26, 22], 'spst_no', 'A', 'GND', ['V12', 'M1']);
    relay(L, 'K2', [40, 22], 'spst_no', 'B', 'GND', ['M1', 'AND']);
    relay(L, 'K3', [26, 40], 'spst_no', 'A', 'GND', ['V12', 'OR']);
    relay(L, 'K4', [40, 40], 'spst_no', 'B', 'GND', ['V12', 'OR']);
    relay(L, 'K5', [26, 58], 'spst_nc', 'A', 'GND', ['V12', 'NOT']);
    lamp(L, 'D1', 52, 20, 'AND', 'green'); lamp(L, 'D2', 52, 38, 'OR', 'yellow'); lamp(L, 'D3', 52, 56, 'NOT', 'red');
    probes(L, 'A', 'B', 'AND', 'OR', 'NOT');
  });

  def({ slug: 'high-side-pmos-load-switch', category: cat, name: 'High-side P-channel load switch with logic-level control',
    description: 'To switch the positive side of a 12 V load, a PMOS is pulled off by a resistor to the supply and turned on by pulling its gate down. A small NPN lets a 3.3 V logic signal do that: EN high saturates the NPN, the gate falls to near ground and the PMOS connects the 12 V rail to the load. The 3.3 V signal cannot drive the PMOS gate directly because the gate sits at 12 V when off.',
    sim: sim(10e-3, 1e-3, 5e-6) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.vsq('VE', 9, 4, 'EN', 200, { vhi: 3.3 });
    L.sym('Q1', 'pmos', [34, 20], 'mx', { vto: -2, kp: 10, lambda: 0.01, bodyDiode: 1 }, 'power', ['LOAD', 'GATE', 'V12']);
    L.two('R1', 'res', [26, 8], 'd', 6, { r: 100000 }, undefined, ['V12', 'GATE']);
    L.sym('Q2', 'npn', [26, 34], 'r', {}, undefined, ['GATE', 'B2', 'GND']);
    L.two('R2', 'res', [14, 34], 'r', 8, { r: 2200 }, undefined, ['EN', 'B2']);
    L.two('RL', 'res', [44, 28], 'd', 6, { r: 100 }, undefined, ['LOAD', 'GND']);
    probes(L, 'EN', 'GATE', 'LOAD');
  });

  def({ slug: 'low-side-nmos-load-switch', category: cat, name: 'Low-side N-channel load switch with flyback diode',
    description: 'A logic-level NMOS switches the ground side of a 12 V relay coil: the 3.3 V enable signal drives the gate through 100 Ω, a 100 kΩ resistor keeps the gate low when the driver is off, and a diode across the coil catches the inductive spike when the MOSFET turns off. The drain falls to a few millivolts when on.',
    sim: sim(40e-3, 4e-3, 1e-5) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12'); L.vsq('VE', 9, 4, 'EN', 50, { vhi: 3.3 });
    relay(L, 'K1', [34, 16], 'spst_no', 'V12', 'DRAIN', ['V12', 'LOAD']);
    L.two('D1', 'diode', [26, 22], 'u', 6, {}, 'rectifier', ['DRAIN', 'V12']);
    L.sym('Q1', 'nmos', [34, 34], 'r', { vto: 2, kp: 10, lambda: 0.01, bodyDiode: 1 }, 'power', ['DRAIN', 'GATE', 'GND']);
    L.two('R1', 'res', [18, 34], 'r', 8, { r: 100 }, undefined, ['EN', 'GATE']);
    L.two('R2', 'res', [26, 40], 'd', 4, { r: 100000 }, undefined, ['GATE', 'GND']);
    lamp(L, 'D2', 44, 14, 'LOAD', 'yellow');
    probes(L, 'EN', 'DRAIN', 'LOAD');
  });

  def({ slug: 'uln2003-relay-bank', category: cat, name: 'Relay bank driven by a ULN2003 Darlington array',
    description: 'A ULN2003 has seven open-collector Darlington outputs with built-in flyback diodes (the COM pin goes to the relay supply), so seven logic signals can switch seven 12 V relays directly. Three relays are shown, driven by three square waves of different frequency. Each lamp lights while its relay is on.',
    sim: sim(200e-3, 2e-2, 5e-5) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.vsq('V1', 9, 4, 'IN1', 20, { vhi: 5 }); L.vsq('V2', 15, 4, 'IN2', 10, { vhi: 5 }); L.vsq('V3', 21, 4, 'IN3', 5, { vhi: 5 });
    L.sym('U1', 'darr', [34, 24], 'r', {}, 'uln2003', ['IN1', 'IN2', 'IN3', 'GND', 'GND', 'GND', 'GND', 'GND', 'V12', undefined, undefined, undefined, undefined, 'O3', 'O2', 'O1']);
    relay(L, 'K1', [54, 12], 'spst_no', 'V12', 'O1', ['V12', 'L1']);
    relay(L, 'K2', [54, 26], 'spst_no', 'V12', 'O2', ['V12', 'L2']);
    relay(L, 'K3', [54, 40], 'spst_no', 'V12', 'O3', ['V12', 'L3']);
    lamp(L, 'D1', 64, 10, 'L1', 'green'); lamp(L, 'D2', 64, 24, 'L2', 'yellow'); lamp(L, 'D3', 64, 38, 'L3', 'red');
    probes(L, 'IN1', 'IN2', 'IN3', 'O1', 'L1', 'L2', 'L3');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'relay-self-hold-start-stop': R => [...R.near('COILP', 20e-3, 12, 1.5, 'held after START'), ...R.near('COILP', 38e-3, 12, 1.5), ...R.near('COILP', 55e-3, 0, 1.5, 'released by STOP'), ...R.near('COILP', 80e-3, 12, 1.5, 'second START')],
  'two-relay-interlock': R => {
    const bad = []; if (!(R.v('K1P', 30e-3) > 10 && R.v('K2P', 30e-3) < 2)) bad.push('K1 should hold K2 off at 30 ms');
    if (!(R.v('K2P', 60e-3) > 10 && R.v('K1P', 60e-3) < 2)) bad.push('K2 should take over at 60 ms');
    for (let i = 0; i < R.time.length; i++) if (R.get('K1P')[i] > 6 && R.get('K2P')[i] > 6) { bad.push(`both coils energised at t=${R.time[i]}`); break; }
    return bad;
  },
  'relay-timer-555-monostable': R => { const u = R.edges('OUT', 'rise', 4)[0], d = R.edges('OUT', 'fall', 4)[0], l = R.edges('LAMP', 'rise', 4)[0]; if (!u || !d) return ['no output pulse']; const w = d - u; return w > 25e-3 && w < 36e-3 && l > u ? [] : [`pulse ${(w * 1e3).toFixed(1)} ms, lamp at ${l}`]; },
  'relay-buzzer-self-interrupting': R => { const f = R.freq('COILN', 4e-3, 50e-3, 6); return f > 80 && f < 200 ? [] : [`buzz frequency ${f.toFixed(0)} Hz`]; },
  'relay-logic-gates-and-or-not': R => R.truth(40e-3, 4, ['A', 'B'], ([a, b]) => ({ AND: a & b, OR: a | b, NOT: 1 - a }), { thr: 6, phase: 0.9 }),
  'high-side-pmos-load-switch': R => R.each(2.5e-3, 3, (t) => { const en = R.b('EN', t, 1.6), v = R.v('LOAD', t); return (en ? v > 11 : v < 0.5) ? undefined : `EN ${en} LOAD ${v.toFixed(2)} V`; }, { phase: 0.8, t0: 0.5e-3 }),
  'low-side-nmos-load-switch': R => R.each(10e-3, 3, (t) => { const en = R.b('EN', t, 1.6), v = R.v('DRAIN', t); return (en ? v < 0.5 : v > 11) ? undefined : `EN ${en} DRAIN ${v.toFixed(2)} V`; }, { phase: 0.8, t0: 0 }),
  'uln2003-relay-bank': R => R.each(40e-3, 3, (t) => { const o = ['IN1', 'IN2', 'IN3'].map(n => R.b(n, t, 2.5)); const l = ['L1', 'L2', 'L3'].map(n => R.b(n, t, 6)); return o.join() === l.join() ? undefined : `inputs ${o} lamps ${l}`; }, { phase: 0.6, t0: 20e-3 }),
};
