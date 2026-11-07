import { withLay } from './_lay.mjs';
import { sweep } from './_blocks.mjs';

// Logic families at transistor level. nmos 'r': d (1,-2) g (-2,0) s (1,2); pmos 'mx' (flipped): s (1,-2) top, d (1,2) bottom.
const F = 1000;
const COL = ['red', 'green', 'yellow', 'blue'];
const N = { vto: 1, kp: 0.02, lambda: 0.01 }, PM = { vto: -1, kp: 0.02, lambda: 0.01 };
const ms = (n, f = F) => ({ dt: 5e-6, speed: 0.5 / f, vRange: 5, simulate: { stop: n * 0.5 / f, maxStep: 1e-5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const P = 0.5 / F;
const nm = (L, id, x, y, g, d, s, p = N) => L.sym(id, 'nmos', [x, y], 'r', p, undefined, [d, g, s]);
const pm = (L, id, x, y, g, d, s, p = PM) => L.sym(id, 'pmos', [x, y], 'mx', p, undefined, [d, g, s]);
/** complementary inverter at x,y: PMOS on top, NMOS 10 below */
const inv = (L, p, x, y, a, o) => { pm(L, p + 'P', x, y, a, o, 'VCC'); nm(L, p + 'N', x, y + 10, a, o, 'GND'); };
/** transmission gate from an n and a p device between nets a and b, gates en / nen; occupies y .. y+12 */
const tgate = (L, p, x, y, a, b, en, nen) => { // 4-pin devices: bulks to the rails (a source-tied bulk diode would short the switch)
  L.sym(p + 'N', 'nmos', [x, y], 'r', N, '4pin', [a, en, b, 'GND']);
  L.sym(p + 'P', 'pmos', [x, y + 10], 'mx', PM, '4pin', [b, nen, a, 'VCC']);
};

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Logic families';

  def({ slug: 'cmos-inverter-transfer', category: cat, name: 'CMOS inverter and its transfer curve',
    description: 'A PMOS pulls the output to VDD and an NMOS pulls it to ground, never both at once, so the inverter only draws current while it switches. A slow triangle on IN sweeps the input from 0 to 5 V and back: the output flips near VDD/2 with a sharp, nearly rectangular transfer curve.',
    sim: { dt: 2e-5, speed: 1e-3, vRange: 5, simulate: { stop: 10e-3, maxStep: 4e-5 } } }, L => {
    L.vpl('VI', 3, 4, 'IN', [[0, 0], [5e-3, 5], [10e-3, 0]]); L.supply(9, 4);
    inv(L, 'M', 26, 16, 'IN', 'OUT');
    L.two('CL', 'cap', [40, 20], 'd', 4, { c: 10e-12 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'cmos-nand-gate', category: cat, name: 'CMOS NAND gate (4 transistors)',
    description: 'Two parallel PMOS transistors pull the output up when either input is low; two series NMOS transistors pull it down only when both inputs are high. A and B step through all four combinations and OUT follows the NAND truth table at full rail-to-rail levels.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6); L.supply(15, 4);
    pm(L, 'PA', 28, 16, 'A', 'Y', 'VCC'); pm(L, 'PB', 40, 16, 'B', 'Y', 'VCC');
    nm(L, 'NA', 32, 28, 'A', 'Y', 'X'); nm(L, 'NB', 32, 36, 'B', 'X', 'GND');
    L.two('CL', 'cap', [50, 22], 'd', 4, { c: 10e-12 }, undefined, ['Y', 'GND']);
    probes(L, 'A', 'B', 'Y');
  });

  def({ slug: 'cmos-nor-gate', category: cat, name: 'CMOS NOR gate (4 transistors)',
    description: 'The dual of the NAND: two series PMOS pull the output up only when both inputs are low, and two parallel NMOS pull it down when either input is high. With A and B stepping through all combinations OUT is high only for A = B = 0.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6); L.supply(15, 4);
    pm(L, 'PA', 32, 14, 'A', 'X', 'VCC'); pm(L, 'PB', 32, 22, 'B', 'Y', 'X');
    nm(L, 'NA', 28, 34, 'A', 'Y', 'GND'); nm(L, 'NB', 40, 34, 'B', 'Y', 'GND');
    L.two('CL', 'cap', [50, 24], 'd', 4, { c: 10e-12 }, undefined, ['Y', 'GND']);
    probes(L, 'A', 'B', 'Y');
  });

  def({ slug: 'cmos-transmission-gate', category: cat, name: 'CMOS transmission gate',
    description: 'An NMOS and a PMOS in parallel form an analog switch that passes the full 0 to 5 V range: the NMOS passes low voltages well and the PMOS high ones. EN switches the 1 kHz sine through to the load every 2.5 ms; an inverter makes the complementary gate drive.',
    sim: { dt: 1e-5, speed: 5e-4, vRange: 5, simulate: { stop: 5e-3, maxStep: 2e-5 } } }, L => {
    L.vsn('VIN', 3, 4, 'IN', { amp: 2.3, freq: 1000, offset: 2.5 }); L.vsq('VE', 9, 4, 'EN', 200); L.supply(15, 4);
    L.gate('GI', 'inv', [22, 22], ['EN', 'NEN']);
    tgate(L, 'T', 40, 16, 'IN', 'OUT', 'EN', 'NEN');
    L.two('RL', 'res', [52, 20], 'd', 4, { r: 100000 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'EN', 'OUT');
  });

  def({ slug: 'cmos-xor-transmission-gates', category: cat, name: 'CMOS XOR from transmission gates',
    description: 'Two transmission gates select between B and its complement: when A = 0 the first gate passes B, when A = 1 the second gate passes B inverted, which is exactly A XOR B. Eight transistors (plus two inverters) instead of a dozen gate-level ones.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6); L.supply(15, 4);
    L.gate('IA', 'inv', [22, 16], ['A', 'NA']); L.gate('IB', 'inv', [22, 22], ['B', 'NB']);
    tgate(L, 'T1', 42, 14, 'B', 'Y', 'NA', 'A');
    tgate(L, 'T2', 42, 36, 'NB', 'Y', 'A', 'NA');
    L.two('RL', 'res', [56, 24], 'd', 4, { r: 1000000 }, undefined, ['Y', 'GND']);
    probes(L, 'A', 'B', 'Y');
  });

  def({ slug: 'cmos-schmitt-trigger-6t', category: cat, name: 'CMOS Schmitt trigger (6 transistors)',
    description: 'Positive feedback through two extra transistors moves the switching threshold: once the output has gone low the NMOS stack needs a higher input to flip it back, and once high a lower one. A slow triangle on IN shows the output falling at a higher voltage than it rises: the hysteresis that cleans up slow or noisy edges.',
    sim: { dt: 2e-5, speed: 1e-3, vRange: 5, simulate: { stop: 20e-3, maxStep: 5e-5 } } }, L => {
    L.vpl('VI', 3, 4, 'IN', [[0, 0], [10e-3, 5], [20e-3, 0]]); L.supply(9, 4);
    pm(L, 'M1', 30, 14, 'IN', 'A', 'VCC'); pm(L, 'M2', 30, 22, 'IN', 'OUT', 'A');
    nm(L, 'M3', 30, 30, 'IN', 'OUT', 'B'); nm(L, 'M4', 30, 38, 'IN', 'B', 'GND');
    nm(L, 'M5', 46, 34, 'OUT', 'VCC', 'B'); pm(L, 'M6', 46, 18, 'OUT', 'GND', 'A');
    L.two('CL', 'cap', [56, 24], 'd', 4, { c: 10e-12 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'OUT');
  });

  def({ slug: 'ttl-nand-gate-discrete', category: cat, name: 'TTL NAND gate (7400 style) from discrete parts',
    description: 'Input diodes AND the inputs on the 4 k base resistor, a phase splitter Q2 drives the totem-pole output (Q3 pulls up through a diode, Q4 pulls down). With both inputs high Q2 saturates and OUT goes low; if either input is low OUT is about 3.6 V (5 V minus three junction drops). The output swing here is 0.02 V / 3.64 V with only the LED as load; a datasheet 7400 specifies 0.2 V / 3.4 V typical at its rated load. The run uses the backward-Euler (Gear) method: with the trapezoidal rule the stiff output stage rang down to -1.5 V on the edges (W_TRAP_RINGING), which a real totem pole, clamped by the saturated pull-down transistor, cannot do.',
    sim: (m => (m.simulate.method = 'gear', m))(ms(4)) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6); L.supply(15, 4);
    L.two('R1', 'res', [34, 12], 'd', 4, { r: 4000 }, undefined, ['VCC', 'P']);
    L.two('DA', 'diode', [24, 20], 'r', 4, {}, 'signal', ['P', 'A']);
    L.two('DB', 'diode', [24, 26], 'r', 4, {}, 'signal', ['P', 'B']);
    L.two('DC', 'diode', [34, 16], 'r', 4, {}, 'signal', ['-', 'B2']);
    L.two('R2', 'res', [46, 12], 'd', 4, { r: 1600 }, undefined, ['VCC', 'C2']);
    L.sym('Q2', 'npn', [44, 24], 'r', {}, undefined, ['C2', 'B2', 'E2']);
    L.two('R3', 'res', [45, 30], 'd', 4, { r: 1000 }, undefined, ['E2', 'GND']);
    L.two('R4', 'res', [57, 12], 'd', 6, { r: 130 }, undefined, ['VCC', '-']);
    L.sym('Q3', 'npn', [56, 20], 'r', {}, undefined, ['-', 'C2', '-']);
    L.two('DO', 'diode', [57, 22], 'd', 4, {}, 'signal', ['-', 'Y']);
    L.sym('Q4', 'npn', [56, 34], 'r', {}, undefined, ['Y', 'E2', 'GND']);
    L.two('CL', 'cap', [68, 26], 'd', 4, { c: 10e-12 }, undefined, ['Y', 'GND']);
    L.ledh('D1', 66, 14, 'Y', 'green', 1000);
    probes(L, 'A', 'B', 'Y');
  });

  def({ slug: 'rtl-nor-gate', category: cat, name: 'RTL NOR gate',
    description: 'Resistor-transistor logic, the first integrated logic family: each input drives a transistor base through a resistor, and the collectors share one pull-up. If either input is high a transistor saturates and pulls OUT low, so OUT = NOT(A OR B). Simple, but it burns current whenever the output is low.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6); L.supply(15, 4);
    L.two('RA', 'res', [24, 20], 'r', 4, { r: 450 }, undefined, ['A', 'BA']);
    L.two('RB', 'res', [24, 30], 'r', 4, { r: 450 }, undefined, ['B', 'BB']);
    L.sym('QA', 'npn', [34, 22], 'r', {}, undefined, ['Y', 'BA', 'GND']);
    L.sym('QB', 'npn', [44, 22], 'r', {}, undefined, ['Y', 'BB', 'GND']);
    L.two('RC', 'res', [39, 10], 'd', 4, { r: 640 }, undefined, ['VCC', 'Y']);
    L.ledh('D1', 52, 18, 'Y', 'green');
    probes(L, 'A', 'B', 'Y');
  });

  def({ slug: 'dtl-nand-gate', category: cat, name: 'DTL NAND gate',
    description: 'Diode-transistor logic: two input diodes and a pull-up form an AND of the inputs, two level-shifting diodes keep the transistor off until the AND node is high, and the transistor inverts. OUT is low only when A and B are both high.',
    sim: ms(4) }, L => {
    sweep(L, ['A', 'B'], F, 3, 4, 6); L.supply(15, 4);
    L.two('R1', 'res', [34, 12], 'd', 4, { r: 2000 }, undefined, ['VCC', 'P']);
    L.two('DA', 'diode', [26, 20], 'r', 4, {}, 'signal', ['P', 'A']);
    L.two('DB', 'diode', [26, 26], 'r', 4, {}, 'signal', ['P', 'B']);
    L.two('D1', 'diode', [38, 20], 'r', 4, {}, 'signal', ['P', 'L1']);
    L.two('D2', 'diode', [46, 20], 'r', 4, {}, 'signal', ['L1', 'BQ']);
    L.sym('Q1', 'npn', [58, 24], 'r', {}, undefined, ['Y', 'BQ', 'GND']);
    L.two('RB', 'res', [54, 28], 'd', 4, { r: 5000 }, undefined, ['BQ', 'GND']);
    L.two('RC', 'res', [59, 12], 'd', 4, { r: 470 }, undefined, ['VCC', 'Y']);
    L.ledh('DL', 66, 18, 'Y', 'green', 2200);
    probes(L, 'A', 'B', 'Y');
  });

  def({ slug: 'open-collector-wired-and', category: cat, name: 'Open-collector outputs and wired-AND',
    description: 'Two open-drain NAND gates share one output line with a single 1 kΩ pull-up. Either gate can pull the line low but neither can pull it high, so the line is the AND of the two gate outputs: the wired-AND used on buses such as I²C and for shared interrupt lines.',
    sim: ms(16) }, L => {
    sweep(L, ['A', 'B', 'C', 'D'], F, 3, 4, 6); L.supply(27, 4);
    L.gate('G1', 'nand2', [36, 16], ['A', 'B', 'BUS'], { od: 1 });
    L.gate('G2', 'nand2', [36, 26], ['C', 'D', 'BUS'], { od: 1 });
    L.two('RP', 'res', [46, 12], 'd', 4, { r: 1000 }, undefined, ['VCC', 'BUS']);
    L.ledh('D1', 54, 20, 'BUS', 'green');
    probes(L, 'A', 'B', 'C', 'D', 'BUS');
  });

  def({ slug: 'cmos-tri-state-inverter', category: cat, name: 'CMOS tri-state inverter',
    description: 'Two extra series transistors turn the inverter into a tri-state output: with EN high it inverts IN, with EN low both the PMOS and NMOS stacks are open and the output floats (here held near mid-rail by two 1 MΩ resistors so you can see it is neither high nor low). EN is a 500 Hz square wave that starts high: OUT inverts IN for the first 1 ms and floats at about 2.5 V for the second.',
    sim: ms(8, 2000) }, L => {
    L.vsq('VI', 3, 4, 'IN', 2000); L.vsq('VE', 9, 4, 'EN', 500); L.supply(15, 4);
    L.gate('GE', 'inv', [22, 18], ['EN', 'NEN']);
    pm(L, 'P1', 34, 14, 'IN', 'PA', 'VCC'); pm(L, 'P2', 34, 22, 'NEN', 'OUT', 'PA');
    nm(L, 'N2', 34, 30, 'EN', 'OUT', 'NB'); nm(L, 'N1', 34, 38, 'IN', 'NB', 'GND');
    L.two('RU', 'res', [48, 20], 'd', 4, { r: 1000000 }, undefined, ['OUT', 'VCC']);
    L.two('RD', 'res', [54, 20], 'd', 4, { r: 1000000 }, undefined, ['OUT', 'GND']);
    probes(L, 'IN', 'EN', 'OUT');
  });

  def({ slug: 'mosfet-level-shifter-3v3-5v', category: cat, name: 'Bidirectional MOSFET level shifter (3.3 V / 5 V)',
    description: 'A single small N-channel MOSFET (BSS138 style) with its gate at 3.3 V and a pull-up on each side translates logic levels in both directions. Pulled low on the 3.3 V side the MOSFET conducts and pulls the 5 V side low; pulled low on the 5 V side the body diode and channel pull the 3.3 V side low. Here the 3.3 V side is driven and the 5 V side follows.',
    sim: { dt: 2e-6, speed: 2e-4, vRange: 5, simulate: { stop: 2e-3, maxStep: 4e-6 } } }, L => {
    L.vsq('VA', 3, 4, 'DRV', 1000, { vhi: 3.3 }); L.vdc('V33', 9, 4, 3.3, 'V33'); L.vdc('V5', 15, 4, 5, 'V5');
    L.two('RD', 'res', [24, 14], 'r', 4, { r: 100 }, undefined, ['DRV', 'LV']);
    L.two('R1', 'res', [34, 10], 'd', 4, { r: 10000 }, undefined, ['V33', 'LV']);
    L.sym('Q1', 'nmos', [46, 26], 'r', { vto: 1.3, kp: 0.05, bodyDiode: 1 }, undefined, ['HV', 'V33', 'LV']);
    L.two('R2', 'res', [56, 10], 'd', 4, { r: 10000 }, undefined, ['V5', 'HV']);
    L.two('RH', 'res', [64, 14], 'd', 4, { r: 100000 }, undefined, ['HV', 'GND']);
    probes(L, 'DRV', 'LV', 'HV');
  });

  def({ slug: 'cmos-d-latch-transmission-gates', category: cat, name: 'CMOS D latch from transmission gates',
    description: 'A latch as it is built inside CMOS chips: one transmission gate lets D into the storage loop while EN is high, two inverters hold it, and a second transmission gate closes the feedback loop when EN is low. Q follows D while EN is high and freezes when EN falls.',
    sim: { dt: 5e-6, speed: 5e-4, vRange: 5, simulate: { stop: 6e-3, maxStep: 1e-5 } } }, L => {
    L.vsq('VD', 3, 4, 'D', 1700); L.vsq('VE', 9, 4, 'EN', 500, { duty: 0.35 }); L.supply(15, 4);
    L.gate('GE', 'inv', [22, 20], ['EN', 'NEN']);
    tgate(L, 'T1', 38, 14, 'D', 'X', 'EN', 'NEN');
    L.gate('I1', 'inv', [58, 20], ['X', 'XN']);
    L.gate('I2', 'inv', [70, 20], ['XN', 'Q']);
    tgate(L, 'T2', 58, 34, 'Q', 'X', 'NEN', 'EN');
    L.ledh('D1', 76, 20, 'Q', 'green');
    probes(L, 'D', 'EN', 'Q');
  });

  def({ slug: 'cmos-ring-oscillator', category: cat, name: 'CMOS ring oscillator (3 inverters)',
    description: 'An odd number of inverters in a loop cannot settle and oscillates at a frequency set by the total propagation delay: the delay of each stage here comes from the transistors charging a 100 pF load. Ring oscillators are used to measure process speed and as the heart of on-chip clocks and VCOs.',
    sim: { dt: 2e-9, speed: 2e-7, vRange: 5, simulate: { stop: 1.5e-6, maxStep: 4e-9 } } }, L => {
    L.supply(3, 4);
    const kp = { ...N, kp: 1e-3 }, kq = { ...PM, kp: 1e-3 };
    ['1', '2', '3'].forEach((k, i) => {
      const x = 22 + i * 18, a = 'S' + k, o = 'S' + (k % 3 + 1) === 'S4' ? 'S1' : 'S' + (+k + 1);
      const out = 'S' + ((+k % 3) + 1);
      pm(L, 'P' + k, x, 14, a, out, 'VCC', kq); nm(L, 'N' + k, x, 24, a, out, 'GND', kp);
      L.two('C' + k, 'cap', [x + 8, 18], 'd', 4, { c: 100e-12, ic: k === '2' ? 5 : 0 }, undefined, [out, 'GND']);
    });
    probes(L, 'S1', 'S2', 'S3');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const truth = (R, ins, f) => R.truth(P, 2 ** ins.length, ins, b => ({ Y: f(...b) }), { thr: 2.5 });
const bit = (v) => (v ? 1 : 0);
export const checks = {
  'cmos-inverter-transfer': R => {
    const up = R.edges('OUT', 'fall', 2.5)[0]; const bad = [];
    if (!(R.v('OUT', 0.2e-3) > 4.8 && R.v('OUT', 5e-3) < 0.2)) bad.push('output levels wrong');
    if (up === undefined || Math.abs(R.v('IN', up) - 2.5) > 0.6) bad.push(`switching threshold ${up && R.v('IN', up).toFixed(2)} V, expected about 2.5 V`);
    return bad;
  },
  'cmos-nand-gate': R => truth(R, ['A', 'B'], (a, b) => bit(!(a && b))),
  'cmos-nor-gate': R => truth(R, ['A', 'B'], (a, b) => bit(!(a || b))),
  'cmos-transmission-gate': R => R.each(0.1e-3, 48, (t) => {
    const en = R.b('EN', t); if (en !== R.b('EN', t - 3e-4)) return; if (en) return Math.abs(R.v('OUT', t) - R.v('IN', t)) < 0.35 ? undefined : `on: OUT ${R.v('OUT', t).toFixed(2)} IN ${R.v('IN', t).toFixed(2)}`;
    return R.v('OUT', t) < 1 ? undefined : `off: OUT ${R.v('OUT', t).toFixed(2)}`;
  }, { phase: 0.5, t0: 0.3e-3 }),
  'cmos-xor-transmission-gates': R => truth(R, ['A', 'B'], (a, b) => a ^ b),
  'cmos-schmitt-trigger-6t': R => {
    const fall = R.edges('OUT', 'fall', 2.5)[0], rise = R.edges('OUT', 'rise', 2.5)[0]; if (fall === undefined || rise === undefined) return ['output never switched both ways'];
    const vf = R.v('IN', fall), vr = R.v('IN', rise); return vf - vr > 0.5 ? [] : [`hysteresis ${(vf - vr).toFixed(2)} V (fall at ${vf.toFixed(2)}, rise at ${vr.toFixed(2)})`];
  },
  'ttl-nand-gate-discrete': R => truth(R, ['A', 'B'], (a, b) => bit(!(a && b))),
  'rtl-nor-gate': R => truth(R, ['A', 'B'], (a, b) => bit(!(a || b))),
  'dtl-nand-gate': R => truth(R, ['A', 'B'], (a, b) => bit(!(a && b))),
  'open-collector-wired-and': R => R.truth(P, 16, ['A', 'B', 'C', 'D'], ([a, b, c, d]) => ({ BUS: bit(!(a && b) && !(c && d)) })),
  'cmos-tri-state-inverter': R => R.each(0.25e-3, 28, (t) => {
    const en = R.b('EN', t - 5e-5), v = R.v('OUT', t);
    if (en) return (R.b('IN', t) ? v < 0.6 : v > 4.4) ? undefined : `enabled: IN ${R.b('IN', t)} OUT ${v.toFixed(2)}`;
    return v > 1.5 && v < 3.5 ? undefined : `high-Z: OUT ${v.toFixed(2)}`;
  }, { phase: 0.5, t0: 0.5e-3 }),
  'mosfet-level-shifter-3v3-5v': R => R.each(0.25e-3, 6, (t) => { const lo = R.v('DRV', t) < 1; const v = R.v('HV', t); return (lo ? v < 0.6 : v > 4.2) ? undefined : `DRV ${R.v('DRV', t).toFixed(2)} HV ${v.toFixed(2)}`; }, { phase: 0.5, t0: 0.1e-3 }),
  'cmos-d-latch-transmission-gates': R => R.latch('EN', 'D', 'Q'),
  'cmos-ring-oscillator': R => { const f = R.freq('S1', 0.3e-6, 1.5e-6); return f > 2e6 && f < 3e7 ? [] : [`oscillation frequency ${(f / 1e6).toFixed(2)} MHz`]; },
};
