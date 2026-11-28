import { sch, SIM, TAU, OP, OP5, Q3904, Q3906, D4148, D4007, NM, PM, SKY, zen, eng } from './_k.mjs';

export default function (def) {
  const N = (S, id, col, row, c, b, e, p = Q3904) => S.p(id, 'npn', col, row, 'r', [c, b, e], p);
  const P = (S, id, col, row, c, b, e, p = Q3906) => S.p(id, 'pnp', col, row, 'r', [c, b, e], p);
  const SK = { is: 3e-5, n: 1.1, rs: 0.03, bv: 60, cj0: 1e-10 };
  let cat = 'Protection';

  def({ slug: 'ntc-inrush-current-limiter', category: cat, name: 'NTC thermistor inrush limiter',
    description: 'A 170 V DC bus is switched onto a 470 µF reservoir. Top branch: a 10 Ω NTC in series limits the peak current to about 17 A, (over the following seconds the thermistor self-heats and its resistance falls to a fraction of an ohm, which this short run does not reach). Bottom branch: only 0.1 Ω of wiring, so the peak current is 1531 A (170 V over 0.1 Ω, as simulated with the 10 µs edge of the source).',
    sim: SIM(2e-6, 3e-2, 180, 3e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'BUS', 0, { v1: 0, v2: 170, delay: 1e-3, rise: 1e-5, fall: 1e-5, width: 1, period: 2 }, 0, 0.5);
    S.p('RT', 'ntc', 1.5, -0.7, 'h', ['BUS', 'A'], { r25: 10, beta: 2800, pmax: 5000 }, 'icl');
    S.C('C1', 'A', 0, 470e-6, 2.5, 0.7, 'v'); S.R('RL1', 'A', 0, 100, 3.2, 0.7, 'v');
    S.R('RW', 'BUS', 'B', 0.1, 1.5, 2.3);
    S.C('C2', 'B', 0, 470e-6, 2.5, 3.7, 'v'); S.R('RL2', 'B', 0, 100, 3.2, 3.7, 'v');
    S.v('V bus', 'BUS').v('V with NTC', 'A').v('V without', 'B').i('I ntc', 'RT').i('I wire', 'RW');
  });

  def({ slug: 'mosfet-soft-start-inrush-limiter', category: cat, name: 'P-MOSFET soft-start (slow gate turn-on)',
    description: 'A 12 V supply steps on at 1 ms. The gate of the series P-MOSFET follows the source through C1 and is then pulled down through R1, so V_SG rises over about 20 ms: the transistor turns on gradually and the 1000 µF load capacitor charges at a limited current instead of a surge.',
    sim: SIM(2e-5, 0.1, 14, 1e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'VIN', 0, { v1: 0, v2: 12, delay: 1e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }, 0, 0.5);
    S.p('M1', 'pmos', 2.2, 0.5, 'r', ['OUT', 'G', 'VIN'], { vto: -2, kp: 0.5, lambda: 0.01, bodyDiode: 1, cgs: 1e-10, cgd: 1e-11 }, 'power');
    S.C('C1', 'VIN', 'G', 100e-9, 1.2, -0.9);
    S.R('R1', 'G', 0, 220000, 1.4, 1.9, 'v');
    S.C('C2', 'OUT', 0, 1000e-6, 3.3, 1.5, 'v'); S.R('RL', 'OUT', 0, 24, 4.0, 1.5, 'v');
    S.v('V in', 'VIN').v('V gate', 'G').v('V out', 'OUT').i('I load cap', 'C2');
  });

  def({ slug: 'overvoltage-disconnect-pmos', category: cat, name: 'Overvoltage disconnect (zener-triggered P-MOSFET switch)',
    description: 'R2 and a 15 V Zener hold a reference at 15 V, which the base of Q2 follows through R3 (1 kΩ). When the input exceeds 15.9 V (15 V + 0.7 V + the 9 mA of base current in R3) the PNP turns on, pulls the gate of the series P-MOSFET up to the input and switches it off, taking about 9 mA of base current at 25 V (R3 limits it, without R3 the junction carried 1.8 A). The input ramps 5 V to 25 V and back: the load sees the input until 15.9 V, then is cut off, and is reconnected at 15.5 V on the way down.',
    sim: SIM(5e-5, 0.1, 27, 1e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VIN', 0, { wave: 'triangle', freq: 10, vpp: 20, levels: 'custom', offset: 15 }, 0, 0.5);
    S.p('M1', 'pmos', 2.2, 0.5, 'r', ['OUT', 'G', 'VIN'], { vto: -2, kp: 0.5, lambda: 0.01, bodyDiode: 1 }, 'power');
    S.R('R1', 'G', 0, 100000, 1.3, 2.0, 'v');
    S.R('R2', 'VIN', 'BZ', 1000, 3.3, -1.3, 'v');
    S.D('Z1', 0, 'BZ', zen(15, 5), 3.3, 1.7, 'v', 'zener');
    S.R('R3', 'BZ', 'BQ', 1000, 3.9, 0.3, 'v'); // base resistor: without it the emitter-base junction sat across IN and the 15 V zener (1.8 A at 25 V)
    P(S, 'Q2', 4.5, -0.2, 'G', 'BQ', 'VIN');
    S.R('RL', 'OUT', 0, 100, 5.4, 1.5, 'v'); S.C('C1', 'OUT', 0, 10e-6, 6.1, 1.5, 'v');
    S.v('V in', 'VIN').v('V gate', 'G').v('V out', 'OUT');
  });

  def({ slug: 'efuse-current-limit-and-shutdown', category: cat, name: 'Electronic fuse (eFuse): current limit and thermal shutdown',
    description: 'A TPS2595-class eFuse passes 12 V to a 10 Ω load (1.2 A) with R_ILIM = 50 kΩ setting a 2 A limit. At 6 ms a 1 Ω fault is switched in: the output current is clamped at 2 A, the voltage collapses, and after the fault timer (1 ms) the device latches off. Unlike a fuse it can be re-enabled.',
    sim: SIM(5e-6, 0.016, 14, 1e-3) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 12, 0, 0.5);
    S.p('U1', 'loadsw', 2.4, 0.5, 'r', ['VIN', 'OUT', 'VIN', 'IL', 0], { ron: 0.03, k_ilim: 1e5, t_flt: 1e-3, t_rise: 2e-4 }, 'efuse');
    S.R('RIL', 'IL', 0, 50000, 2.6, 2.4, 'v');
    S.C('C1', 'OUT', 0, 22e-6, 3.8, 1.5, 'v'); S.R('RL', 'OUT', 0, 10, 4.5, 1.5, 'v');
    S.p('SW', 'vswitch', 5.4, 0.3, 'r', ['OUT', 'F', 'CK', 0], { von: 2.5, voff: 2, ron: 0.01, roff: 1e9 });
    S.R('RF', 'F', 0, 1, 5.7, 1.5, 'v');
    S.V('VF', 'vpulse', 'CK', 0, { v1: 0, v2: 5, delay: 6e-3, width: 8e-3, period: 1, rise: 1e-7, fall: 1e-7 }, 6.5, 1.5);
    S.v('V out', 'OUT').i('I load', 'RL').i('I fault', 'RF');
  });

  def({ slug: 'esd-array-surge-clamp', category: cat, name: 'ESD protection array on a data line',
    description: 'A 1.5 kV, 100 ns ESD-like pulse (330 Ω source, about 4.5 A) reaches an I/O pin protected by a 2-channel ESD array (5 V working voltage). The steering diodes and TVS clamp the pin at about 8 V to 12 V while the 3.3 V signal on the other channel is undisturbed in normal operation.',
    sim: SIM(1e-9, 4e-7, 20, 1e-7) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpulse', 'PUL', 0, { v1: 0, v2: 1500, delay: 5e-8, rise: 2e-9, fall: 6e-8, width: 3e-8, period: 1e-3 }, 0, 0.5);
    S.R('R1', 'PUL', 'IO', 330, 1.4, -0.4);
    S.p('U1', 'esd', 3.0, 0.5, 'r', ['IO', 'IO2', 0], { vrwm: 5, vbr: 6.5, vc: 12, ipp: 5, cj: 1e-12 }, '2ch');
    S.V('V2', 'vdc', 'IO2', 0, { v: 3.3 }, 1.4, 2.3);
    S.v('V pulse', 'PUL').v('V pin', 'IO').i('I esd', 'U1', 'io1');
  });

  def({ slug: 'uvlo-comparator-load-disconnect', category: cat, name: 'Undervoltage lockout with hysteresis (load disconnect)',
    description: 'A comparator watches the battery through a divider and feedback resistor Rh: the load switch closes only above about 9.2 V and opens again below about 8.8 V, so a sagging battery cannot make the load chatter on and off. The supply sweeps 6 V to 12 V and back.',
    sim: SIM(5e-5, 0.1, 14, 1e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vfunc', 'VIN', 0, { wave: 'triangle', freq: 10, vpp: 6, levels: 'custom', offset: 9 }, 0, 0.5);
    S.R('R1', 'VIN', 'DIV', 10000, 1.3, -1.0, 'v'); S.R('R2', 'DIV', 0, 10000, 1.3, 1.9, 'v');
    S.R('RH', 'OUT1', 'DIV', 220000, 2.4, -1.4);
    S.DC('VR', 'REF', 4.5, 0.4, 3.0);
    S.p('U1', 'comparator', 3.6, 0.5, 'r', ['DIV', 'REF', 'OUT1', 'VIN', 0], { tpd: 1e-6 });
    S.p('S1', 'vswitch', 5.2, -0.7, 'r', ['VIN', 'LD', 'OUT1', 0], { von: 0.5 * 9, voff: 0.4 * 9, ron: 0.05, roff: 1e9 });
    S.R('RL', 'LD', 0, 47, 5.9, 1.3, 'v');
    S.v('V in', 'VIN').v('V sense', 'DIV').v('V load', 'LD');
  });

  def({ slug: 'three-stage-surge-protection', category: cat, name: 'Coordinated three-stage surge protection (GDT, inductor, TVS)',
    description: 'A 4 kV, 1.2/50 µs-style surge hits a 24 V line. The gas discharge tube (90 V DC spark-over, on this fast surge the line reaches about 420 V before it conducts, like the impulse spark-over of a real tube) shunts most of the energy, the 10 µH inductor decouples it from the fast clamp, and the 33 V TVS takes the remaining spike. The protected node stays below about 48 V while the unprotected line would see kilovolts.',
    sim: SIM(2e-8, 1.2e-4, 60, 1e-5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V0', 'DC', 24, 0, 1.0);
    S.V('VS', 'vpwl', 'SRC', 'DC', { points: [[0, 0], [1e-5, 0], [1.4e-5, 4000], [2.5e-5, 2000], [6e-5, 300], [1e-4, 0], [1.2e-4, 0]] }, 0, -0.4);
    S.R('RS', 'SRC', 'LINE', 20, 1.4, -1.5);
    S.p('G1', 'gdt', 2.6, 0.2, 'd', ['LINE', 0], {});
    S.L('L1', 'LINE', 'PRO', 10e-6, 3.8, -1.5, 'h', { dcr: 0.05 });
    S.D('D1', 0, 'PRO', { is: 1e-12, n: 1.5, rs: 0.3, bv: 33, ibv: 5e-3 }, 4.9, 0.3, 'v', 'tvs');
    S.R('RL', 'PRO', 0, 100, 5.7, 0.3, 'v');
    S.v('V line', 'LINE').v('V protected', 'PRO').v('V source', 'SRC');
  });

  def({ slug: 'inductive-kickback-clamp-comparison', category: cat, name: 'Inductive kickback: bare, diode-clamped, and zener-clamped',
    description: 'Three identical 10 mH / 20 Ω coils switched by the same pulse. With no clamp the drain spikes to kilovolts (in reality limited by transistor avalanche, off the scale here). A plain diode limits the spike to 0.7 V but slows the current decay. A diode with a 24 V Zener in series releases the coil much faster at the price of a flyback pulse of about 39 V.',
    sim: SIM(2e-6, 4e-3, 80, 4e-4) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VCC', 12, 0, 1.2);
    S.V('VG', 'vpulse', 'G', 0, { v1: 0, v2: 10, delay: 5e-4, width: 1.5e-3, period: 4e-3, rise: 1e-7, fall: 1e-7 }, 0, 3.4);
    [['A', 'bare'], ['B', 'diode'], ['C', 'zener']].forEach(([k, nm], i) => {
      const col = 1.5 + i * 2.1;
      S.L('L' + k, 'VCC', 'X' + k, 0.01, col, -0.8, 'v', { dcr: 20 });
      S.p('M' + k, 'nmos', col + 0.6, 1.0, 'r', ['X' + k, 'G', 0], { vto: 3, kp: 5, lambda: 0.01, cgs: 5e-10, cgd: 5e-11 });
      if (nm === 'diode') S.D('D' + k, 'X' + k, 'VCC', D4007, col + 1.3, -0.1, 'v');
      if (nm === 'zener') { S.D('D' + k, 'X' + k, 'ZZ', D4007, col + 1.3, -0.5, 'v'); S.D('Z' + k, 'VCC', 'ZZ', zen(24, 3), col + 1.3, 0.8, 'v', 'zener'); }
      S.v('V drain ' + nm, 'X' + k);
    });
    S.v('V gate', 'G');
  });

  def({ slug: 'automotive-load-dump-clamp', category: cat, name: 'Automotive load-dump transient and TVS',
    description: 'A 12 V automotive supply suffers a load dump: the alternator output jumps to 80 V and holds for 200 ms behind 4 Ω of source resistance (the top of the 0.5 to 4 Ω range of the ISO 7637-2 / ISO 16750-2 load-dump pulse). The 33 V standoff TVS (SM8S33A-class: 36.7 to 40.6 V breakdown, 53.3 V clamp at 124 A) clamps the module supply at about 40 V (breakdown plus the 0.12 Ω dynamic resistance, about 9.6 A, 380 W for 200 ms, inside the derated pulse rating of the part) so downstream 60 V-rated converters survive. The 100 Ω load is the quiescent module. At the low-impedance end of the range (0.5 Ω) the TVS would carry about 70 A for 200 ms, roughly a hundred times its 6.6 kW, 1 ms pulse energy, and a central suppressor would be used instead.',
    sim: SIM(1e-5, 0.4, 100, 4e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpwl', 'SRC', 0, { points: [[0, 12], [0.05, 12], [0.0501, 80], [0.25, 80], [0.4, 12]] }, 0, 0.5);
    S.R('RS', 'SRC', 'VBAT', 4, 1.4, -0.4);
    S.D('D1', 0, 'VBAT', { is: 1e-12, n: 1.5, rs: 0.12, bv: 38.6, ibv: 5e-3 }, 2.6, 1.2, 'v', 'tvs');
    S.R('RL', 'VBAT', 0, 100, 3.4, 1.2, 'v');
    S.v('V source', 'SRC').v('V module', 'VBAT').i('I tvs', 'D1');
  });

  // ------------------------------------------------------------------ batteries and charging
  cat = 'Batteries and charging';

  def({ slug: 'tp4056-liion-charger', category: cat, name: 'TP4056 single-cell Li-ion charger',
    description: 'A TP4056-class linear charger: R_PROG = 1.2 kΩ sets 1 A (I = 1200/R). The discharged cell (10 % state of charge, 3.62 V at its terminal with 1 A flowing) is charged in constant current, then constant voltage at 4.2 V, and the CHRG output goes high (3.9 V) at 0.395 s, when the current falls below 10 % of the programmed value (STDBY is not wired in this example). The cell is a tiny 0.1 mAh model so that a full charge takes a fraction of a second of simulated time.',
    sim: SIM(2e-4, 0.5, 5, 4e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VCC', 5, 0, 0.5);
    S.p('U1', 'charger', 2.8, 0.5, 'r', ['TEMP', 'PROG', 0, 'VCC', 'BAT', 'STDBY', 'CHRG', 'VCC'], { vfloat: 4.2 }, 'tp4056');
    S.R('RP', 'PROG', 0, 1200, 1.5, 2.2, 'v');
    S.R('RT', 'TEMP', 0, 10000, 1.2, 0.6, 'v');
    S.p('B1', 'battery', 4.7, 0.5, 'v', ['BAT', 0], { capacity_ah: 1e-4, soc: 0.1, r: 0.15 }, 'liion');
    S.R('RC', 'VCC', 'CH', 1000, 5.5, -0.8, 'v'); S.p('LC', 'led', 5.5, 1.0, 'v', ['CH', 'CHRG'], { color: 'red' });
    S.v('V bat', 'BAT').v('V chrg', 'CHRG').v('V stdby', 'STDBY').i('I bat', 'B1');
  });

  def({ slug: 'lm317-nimh-constant-current-charger', category: cat, name: 'LM317 constant-current NiMH charger',
    description: 'An LM317 with R1 = 12.5 Ω forces 100 mA into a 2-cell NiMH pack (2.4 V nominal) regardless of its voltage: the cell voltage climbs as the 200 mAh pack charges (a 0.05 mAh model, so it fills in about a second), the current stays constant. A diode blocks reverse current when the supply is off.',
    sim: SIM(2e-3, 1.4, 12, 0.1) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VIN', 9, 0, 0.5);
    S.p('U1', 'ldo', 2.7, 0.5, 'r', ['ADJ', 'OUT', 'VIN'], { vset: 5, vdo: 2, ilim: 1.5, vref: 1.25, iadj: 50e-6 }, 'adj3');
    S.R('R1', 'OUT', 'ADJ', 12.5, 3.7, -0.9);
    S.D('D1', 'ADJ', 'BP', D4007, 4.8, 0.5, 'h');
    S.p('B1', 'battery', 5.9, 1.2, 'v', ['BP', 0], { capacity_ah: 5e-5, soc: 0.3, cells: 2, r: 0.2 }, 'nimh');
    S.v('V in', 'VIN').v('V pack', 'BP').i('I charge', 'R1');
  });

  def({ slug: 'solar-cell-iv-power-curve', category: cat, name: 'Solar panel I-V and power curve',
    description: 'A 36-cell panel (Isc 1 A, Voc 21.6 V) loaded by a ramping electronic load: the current is flat (current source region) until the knee near 17 V, then collapses to zero at Voc. Multiplying V by I along the sweep gives the power curve, which peaks at the maximum power point: 16.2 W at 17.9 V and 0.90 A (a fill factor of 0.75 × 21.6 V × 1 A = 16.2 W).',
    sim: SIM(1e-4, 0.2, 24, 2e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.p('PV', 'solar', 1.2, 0.5, 'v', ['VP', 0], { isc: 1, voc: 0.6, cells: 36, g: 1000, rs: 0.3, rsh: 500, n: 1.3 });
    S.V('IL', 'ifunc', 0, 'VP', { wave: 'sawtooth', freq: 5, ipp: 0.99, levels: 'from0' }, 2.4, 0.5);
    S.v('V panel', 'VP').i('I panel', 'PV');
  });

  def({ slug: 'li-ion-discharge-curve', category: cat, name: 'Li-ion cell discharge curve under constant load',
    description: 'A tiny 1 mAh Li-ion cell (4.2 V full) feeds a 100 Ω load: the terminal voltage follows the chemistry\'s open-circuit curve (the plateau near 3.7 V, then the knee below 3.4 V, reached at 88 s, the 100 s run ends at 2.99 V) minus the I·R drop. The state of charge is integrated from the current. Simulated time is compressed for viewing.',
    sim: SIM(0.05, 100, 4.5, 7.5) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.p('B1', 'battery', 1.2, 0.5, 'v', ['BAT', 0], { capacity_ah: 1e-3, soc: 1, r: 0.2 }, 'liion');
    S.R('RL', 'BAT', 0, 100, 2.4, 0.5, 'v');
    S.v('V cell', 'BAT').i('I load', 'RL');
  });

  def({ slug: 'supercap-backup-ride-through', category: cat, name: 'Supercapacitor backup (ride-through) with diode OR',
    description: 'A 10 F-class supercapacitor (scaled to 1 F here) charges through a 10 Ω resistor and a diode D3 from the 5 V rail (D3 stops the resistor from draining it into the dead rail) and powers the load through a second diode when the rail disappears at 40 ms: the load voltage sags only by the discharge slope I/C and the diode drop instead of dropping out.',
    sim: SIM(1e-4, 0.15, 6, 1.5e-2) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.V('V1', 'vpwl', 'VIN', 0, { points: [[0, 5], [0.04, 5], [0.0401, 0], [1, 0]] }, 0, 0.5);
    S.D('D1', 'VIN', 'LD', SK, 1.5, -0.8, 'h');
    S.R('RC', 'VIN', 'CQ', 10, 1.0, 1.8);
    S.D('D3', 'CQ', 'CP', SK, 1.6, 2.6, 'h'); // charging diode: without it RC discharged the supercap into the dead rail (0.5 A)
    S.C('CS', 'CP', 0, 1, 2.4, 2.4, 'v', { ic: 5 });
    S.D('D2', 'CP', 'LD', SK, 3.0, 0.6, 'h');
    S.R('RL', 'LD', 0, 100, 4.3, 1.3, 'v');
    S.v('V rail', 'VIN').v('V supercap', 'CP').v('V load', 'LD');
  });

  def({ slug: 'two-cell-shunt-balancing', category: cat, name: 'Two-cell series charger with zener shunt balancing',
    description: 'Two Li-ion cells at different states of charge (50 % and 95 %) are charged in series from a current-limited supply. Each cell has a 4.1 V zener shunt: when the fuller cell reaches 4.1 V its zener diverts the charge current while the other cell continues to charge to the same level.',
    sim: SIM(2e-3, 3, 9, 0.25) }, c => {
    const S = sch(c, { W: 14, H: 14 });
    S.DC('V1', 'VCH', 8.6, 0, 0.5);
    S.R('R1', 'VCH', 'TOP', 20, 1.4, -0.4);
    S.p('B1', 'battery', 2.7, -0.6, 'v', ['TOP', 'MID'], { capacity_ah: 2e-5, soc: 0.95, r: 0.2 }, 'liion');
    S.D('Z1', 'MID', 'TOP', zen(4.1, 2), 3.8, -0.6, 'v', 'zener');
    S.p('B2', 'battery', 2.7, 2.0, 'v', ['MID', 0], { capacity_ah: 2e-5, soc: 0.5, r: 0.2 }, 'liion');
    S.D('Z2', 0, 'MID', zen(4.1, 2), 3.8, 2.0, 'v', 'zener');
    S.v('V top', 'TOP').v('V mid (cell 2)', 'MID').i('I charge', 'R1').i('I cell1', 'B1').i('I cell2', 'B2');
  });
}

/** DK: load dump behind Ri = 4 ohm (ISO 7637-2 pulse 5a range 0.5 to 4 ohm). Hand: (80 - V) / 4 = Itvs + V / 100 with V = 38.6 + 0.12 Itvs gives Itvs = 9.6 A, V = 39.8 V
 *  (SM8S33A: VBR 36.7 to 40.6 V, 53.3 V at 124 A so rd about 0.12 ohm). Before the dump the module sees 12 V x 100 / 104 = 11.5 V. */
export const checks = {
  'automotive-load-dump-clamp': R => [...R.in('MODULE', 0.04, 11.3, 11.7, 'module before the dump'), ...R.in('MODULE', 0.15, 39.3, 40.4, 'module clamped'), ...R.in('I(D1)', 0.15, -10.1, -9.1, 'TVS current')],
};
