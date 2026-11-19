import { withLay2 as withLay } from './_x2.mjs';

// EX2 batch 3: board-level circuits that carry the mechanical and PCB part types (conn, jumper, net_tie, wireseg, tp, mhole,
// fiducial) in working circuits. tp / mhole / fiducial have one pin and are drawn with the body above it.
const sim = (stop, speed, dt = 2e-5, vRange = 12) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const TP = (L, id, net, at) => L.sym(id, 'tp', at, 'r', {}, 'pad', [net]);
// Non-electrical anchors (non-plated hole, fiducial): the validator draws a 2 x 2 body round the pin, so no wire can reach it.
// A ground symbol sitting on the pin ties it to ground.
const anchor = (L, id, type, at, variant) => {
  const part = L.sym(id, type, at, 'r', {}, variant, ['-']);
  (L.c.finalizers ||= []).push(() => L.c.gnd(part.pins[0]));
  return part;
};
const MH = (L, id, at, variant = 'pad') => variant === 'pad' ? L.sym(id, 'mhole', at, 'r', {}, 'pad', ['GND']) : anchor(L, id, 'mhole', at, variant);
const FID = (L, id, at, variant = 'global') => anchor(L, id, 'fiducial', at, variant);

export default function (def0) {
  const def = withLay(def0);

  def({ slug: 'adjustable-rail-jumper-board', category: 'Power and drives', name: 'Adjustable rail board: a solder jumper picks 3.3 V or 5 V',
    description: 'An LM317-style adjustable regulator makes its output from the resistor divider on its ADJ pin. A three-way solder jumper puts either 330 ohm (3.3 V) or 604 ohm (5.0 V) in the lower leg, so the board is set at assembly by one solder blob. The input comes in on a 2-pin header, three test points sit on the input, the ADJ node and the output, and two mounting holes and three fiducials complete the board.',
    sim: sim(20e-3, 2e-3) }, L => {
    L.vdc('V9S', 3, 4, 9, 'V9');
    L.sym('J1', 'conn', [8, 14], 'ml', { n: 2 }, '1xN', ['V9', 'GND']);
    L.sym('U1', 'ldo', [30, 14], 'r', { vset: 5, vdo: 2, ilim: 1.5, vref: 1.25, iadj: 50e-6 }, 'adj3', ['ADJ', 'VOUT', 'V9']);
    L.two('R1', 'res', [38, 6], 'd', 4, { r: 200 }, undefined, ['VOUT', 'ADJ']);
    L.sym('JP1', 'jumper', [38, 22], 'l', { state: 0 }, '3way', ['RA', 'RB', 'ADJ']);
    L.two('R2A', 'res', [40, 26], 'd', 4, { r: 330 }, undefined, ['RA', 'GND']);
    L.two('R2B', 'res', [34, 26], 'd', 4, { r: 604 }, undefined, ['RB', 'GND']);
    L.two('C1', 'cap', [22, 18], 'd', 4, { c: 10e-6 }, undefined, ['V9', 'GND']);
    L.two('C2', 'cap', [48, 18], 'd', 4, { c: 10e-6 }, undefined, ['VOUT', 'GND']);
    L.two('RL', 'res', [54, 18], 'd', 4, { r: 100 }, undefined, ['VOUT', 'GND']);
    TP(L, 'TP1', 'V9', [22, 8]); TP(L, 'TP2', 'ADJ', [44, 8]); TP(L, 'TP3', 'VOUT', [58, 12]);
    MH(L, 'MH1', [4, 30]); MH(L, 'MH2', [60, 30]);
    FID(L, 'FID1', [4, 4]); FID(L, 'FID2', [60, 4]); FID(L, 'FID3', [32, 34], 'local');
    probes(L, 'V9', 'ADJ', 'VOUT');
  });

  def({ slug: 'selectable-led-current-jumper-board', category: 'LED drivers', name: 'LED current select: a solder jumper adds a second resistor',
    description: 'A red LED is fed from 5 V through a 470 ohm resistor, which gives about 6 mA. A second 470 ohm resistor sits in series with a solder jumper in parallel with it: closing the jumper doubles the current to about 12 mA for a brighter lamp, with no change to the parts list. Test points on the supply and on the LED node, two non-plated mounting holes and two local fiducials make it a complete small board.',
    sim: sim(10e-3, 1e-3, 2e-5, 5) }, L => {
    L.vdc('V5S', 3, 4, 5, 'V5');
    L.sym('J1', 'conn', [8, 14], 'ml', { n: 2 }, '1xN', ['V5', 'GND']);
    L.two('R1', 'res', [26, 8], 'r', 4, { r: 470 }, undefined, ['V5', 'A']);
    L.two('R2', 'res', [26, 16], 'r', 4, { r: 470 }, undefined, ['V5', 'JA']);
    L.two('JP1', 'jumper', [34, 16], 'r', 4, { state: 0 }, 'open', ['JA', 'A']);
    L.two('D1', 'led', [44, 10], 'd', 4, { color: 'red' }, undefined, ['A', 'GND']);
    TP(L, 'TP1', 'V5', [20, 4]); TP(L, 'TP2', 'A', [40, 4]);
    MH(L, 'MH1', [4, 28], 'np'); MH(L, 'MH2', [50, 28], 'np');
    FID(L, 'FID1', [4, 4], 'local'); FID(L, 'FID2', [50, 4], 'local');
    probes(L, 'V5', 'A');
    L.probeI('I led', 'D1');
  });

  def({ slug: 'supply-link-current-test-point', category: 'Power and drives', name: 'Zero-ohm link in the supply: lift it to measure the board current',
    description: 'A 12 V board has a zero-ohm link (a jumper pad pair) in series with its supply, with a test point on each side. With the link fitted the supply passes with only a milliohm of resistance; lifting it puts an ammeter in its place, so the board current is read without cutting a track. A 120 ohm load and a 100 uF reservoir capacitor stand for the board, and the sheet carries a mounting hole and two fiducials.',
    sim: sim(20e-3, 2e-3) }, L => {
    L.vdc('V12S', 3, 4, 12, 'V12');
    L.sym('J1', 'conn', [8, 14], 'ml', { n: 2 }, '1xN', ['V12', 'GND']);
    L.two('JP1', 'jumper', [20, 8], 'r', 4, { r: 1e-3 }, 'link0', ['V12', 'VB']);
    L.two('C1', 'cap', [34, 12], 'd', 4, { c: 100e-6 }, undefined, ['VB', 'GND']);
    L.two('RL', 'res', [42, 12], 'd', 4, { r: 120 }, undefined, ['VB', 'GND']);
    TP(L, 'TP1', 'V12', [18, 4]); TP(L, 'TP2', 'VB', [30, 4]);
    MH(L, 'MH1', [4, 28]);
    FID(L, 'FID1', [4, 4]); FID(L, 'FID2', [48, 4]);
    probes(L, 'V12', 'VB');
    L.probeI('I board', 'JP1');
  });

  def({ slug: 'cable-voltage-drop-wireseg', category: 'Electromechanical', name: 'Voltage drop in a 10 m cable to a 12 V lamp load',
    description: 'A 12 V supply feeds a 24 ohm load (0.5 A) through 10 m of 0.5 mm2 copper each way, modelled with the wire part: R = rho L / A is 0.34 ohm per lead near 20 C, so the round trip is 0.69 ohm and the 0.49 A load current costs 0.34 V: the load sees 11.66 V, 2.8 percent less than the supply. Screw terminals at both ends and test points on the supply, load and return show where to measure.',
    sim: sim(10e-3, 1e-3) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    L.sym('J1', 'conn', [14, 14], 'ml', { n: 2 }, '1xN', ['V12', 'GND']);
    L.two('W1', 'wireseg', [24, 8], 'r', 6, { len: 10, mm2: 0.5 }, undefined, ['V12', 'LOAD']);
    L.two('W2', 'wireseg', [24, 20], 'r', 6, { len: 10, mm2: 0.5 }, undefined, ['GND', 'RET']);
    L.sym('J2', 'conn', [40, 14], 'r', { n: 2 }, '1xN', ['LOAD', 'RET']);
    L.two('RL', 'res', [50, 8], 'd', 4, { r: 24 }, undefined, ['LOAD', 'RET']);
    TP(L, 'TP1', 'V12', [20, 4]); TP(L, 'TP2', 'LOAD', [46, 4]); TP(L, 'TP3', 'RET', [46, 24]);
    probes(L, 'V12', 'LOAD', 'RET');
    L.probeI('I load', 'RL');
  });

  def({ slug: 'kelvin-remote-sense-net-tie', category: 'Power and drives', name: 'Remote sense: the regulator feedback is taken at the load end of the cable',
    description: 'An adjustable regulator whose divider is referred to ground sets 4.96 V (1.24 V x (1 + 3k / 1k)), but 5 m of 0.5 mm2 cable each way lies between it and a 10 ohm load. The feedback resistor R1 is connected to the load pad through a net tie, so the regulator raises its output until the load itself sees the set voltage, instead of only its own pin. The sense line carries no current and has no drop. The return lead still drops tens of millivolts, which this sense line cannot remove.',
    sim: sim(20e-3, 2e-3, 2e-5, 12) }, L => {
    L.vdc('V9', 3, 4, 9, 'V9');
    L.sym('U1', 'ldo', [24, 14], 'r', { vset: 5, vdo: 1, ilim: 1.5 }, 'adj5', { en: 'V9', in: 'V9', gnd: 'GND', out: 'VOUT', adj: 'ADJ' });
    L.two('R1', 'res', [31, 19], 'r', 5, { r: 3000 }, undefined, ['ADJ', 'SENSE']);
    L.two('R2', 'res', [31, 19], 'd', 4, { r: 1000 }, undefined, ['ADJ', 'GND']);
    L.two('W1', 'wireseg', [36, 12], 'r', 6, { len: 5, mm2: 0.5 }, undefined, ['VOUT', 'LOAD']);
    L.two('NT1', 'net_tie', [36, 19], 'r', 2, {}, '2', ['SENSE', 'LOAD']);
    L.two('RL', 'res', [50, 12], 'd', 4, { r: 10 }, undefined, ['LOAD', 'RET']);
    L.two('W2', 'wireseg', [36, 22], 'r', 6, { len: 5, mm2: 0.5 }, undefined, ['RET', 'GND']);
    probes(L, 'VOUT', 'LOAD', 'SENSE', 'RET');
  });

  def({ slug: 'star-ground-return-net-tie', category: 'Mixed-signal', name: 'Star ground: analog and digital returns meet at one 3-pin net tie',
    description: 'A sensor circuit (1 mA) and a digital load (200 mA) share one 9 V supply. Each has its own 1 m return lead of 0.14 mm2 wire, and the two leads and the supply return meet at a single 3-pin net tie, the star point. The digital current drops about 25 mV along its own lead and none of it flows in the analog lead, so the analog ground stays within about 0.1 mV of the star point.',
    sim: sim(10e-3, 1e-3, 2e-5, 9) }, L => {
    L.vdc('V9', 3, 4, 9, 'V9');
    L.two('RA', 'res', [20, 8], 'd', 4, { r: 9000 }, undefined, ['V9', 'GA']);
    L.two('RB', 'res', [30, 8], 'd', 4, { r: 45 }, undefined, ['V9', 'GB']);
    L.two('WA', 'wireseg', [20, 16], 'd', 6, { len: 1, mm2: 0.14 }, undefined, ['GA', 'SA']);
    L.two('WB', 'wireseg', [30, 16], 'd', 6, { len: 1, mm2: 0.14 }, undefined, ['GB', 'SB']);
    L.sym('NT1', 'net_tie', [26, 28], 'r', {}, '3', ['SA', 'SB', 'STAR']);
    L.two('WS', 'wireseg', [26, 32], 'd', 4, { len: 0.1, mm2: 1.5 }, undefined, ['STAR', 'GND']);
    TP(L, 'TP1', 'GA', [16, 12]); TP(L, 'TP2', 'GB', [34, 12]);
    probes(L, 'GA', 'GB', 'STAR');
  });

  def({ slug: 'scope-probe-ground-lead-ringing', category: 'Digital and mixed', name: 'Why a long scope ground lead rings: the lead is an inductor',
    description: 'A 5 V edge with a 2 ns rise time from a 50 ohm source is looked at with a probe that has 15 pF at its tip and a 20 cm ground lead of AWG 24 wire. The wire part models the lead as a resistance and an inductance of roughly 0.2 microhenry, which resonates with the probe capacitance near 78 MHz, so the probe reading overshoots by about 0.76 V and rings after each edge. A shorter lead lowers the inductance and the ringing.',
    sim: { dt: 1e-10, speed: 5e-9, vRange: 8, simulate: { stop: 4e-7, maxStep: 2e-10 } } }, L => {
    L.vpu('VS', 3, 4, 'SRC', { v1: 0, v2: 5, delay: 5e-8, rise: 2e-9, fall: 2e-9, width: 1e-7, period: 2e-7 });
    L.two('RS', 'res', [18, 8], 'r', 4, { r: 50 }, undefined, ['SRC', 'TIP']);
    L.two('CP', 'cap', [28, 10], 'd', 4, { c: 15e-12 }, undefined, ['TIP', 'PG']);
    L.two('W1', 'wireseg', [28, 18], 'd', 4, { len: 0.2, awg: 24 }, undefined, ['PG', 'GND']);
    L.two('RP', 'res', [38, 10], 'd', 4, { r: 1e7 }, undefined, ['TIP', 'GND']);
    TP(L, 'TP1', 'TIP', [24, 4]);
    probes(L, 'TIP', 'PG');
  });
}
