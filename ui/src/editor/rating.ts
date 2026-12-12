// Package and rating annotations on a part: notes kept on the part (part.pkg and one field per limit: prated in W, vwork in
// V, iwork / ifmax in A, vrmax in V), never in part.p, so the engines and the SPICE export do not see them (docops.ts 'set'
// stores them as a meta edit). The inspector sets them (panels/inspector/PartRating.tsx); the canvas, the inspector and
// Measurements warn when the part's reading goes over a limit. A part with no rating is never warned about.
//
// One table: KINDS. A kind says which parts it covers (type and variant), the limits they can carry (which field, what
// figure of the reading is compared, in which direction) and the package presets (a package sets the first limit named by
// `pkgKey`). A new kind of part is one more entry.

export type Unit = 'W' | 'V' | 'A' | '°C' | '°C/W';
/** The readings of a part as the inspector and Measurements show them (state/sim.ts partReading): V across the first and
 *  last pin, I into the first pin, P the power taken in. */
export interface Fig { v: number; i: number; p: number }

export interface Pkg {
  id: string;
  /** short name */ name: string;
  /** line in the package list */ label: string;
  group: string;
  /** typical rating, in the unit of the kind's package limit */ val: number;
}
export interface Limit {
  /** the field on the part */ key: string;
  label: string; unit: Unit; presets: number[];
  /** the figure of the reading that is compared, and which sign counts: both ('abs'), only positive ('pos'), only negative ('neg') */
  of: (f: Fig) => number; sense: 'abs' | 'pos' | 'neg';
  /** how the warning reads, from the figure and the rating as text: "1.2 W: over the 1/4 W rating" */
  said: (value: string, rating: string) => string;
}
export interface Kind {
  id: string;
  /** the parts it covers */ has: (type: string, variant: string | undefined) => boolean;
  limits: Limit[];
  /** the field a package sets */ pkgKey: string;
  groups: string[]; pkgs: Pkg[];
  /** a polarised part also warns when its voltage goes below minus this (V); the check needs the voltage rating */
  reverse?: number;
  /** the line under the package list */ note?: string;
}

const eps = 1e-9;
const mk = (id: string, group: string, name: string, val: number, label = name): Pkg => ({ id, name, label, group, val });

// ---------- limits ----------
const POWER: Limit = {
  key: 'prated', label: 'Power rating', unit: 'W', presets: [0.05, 0.0625, 0.1, 0.125, 0.25, 0.5, 0.75, 1, 2, 3, 5, 10, 20, 50],
  of: f => f.p, sense: 'abs', said: (v, r) => `${v}: over the ${r} rating`,
};

/** Ratings offered in a power rating field's list (W). */
export const RATING_PRESETS = POWER.presets;

// ---------- resistors ----------
/** Typical continuous ratings at 70 °C of common thick-film / carbon-film parts: a starting point, not any maker's
 *  datasheet figure (a 0603 is 0.1 W from most makers, 0.063 W from some; a TO-220 resistor depends on its heatsink). */
const smd = (n: string, w: number) => mk('SMD ' + n, 'Surface mount', n, w, `${n} · ${fmtRating(w, 'W')}`);
const axial = (n: string, w: number) => mk('Axial ' + n, 'Through-hole axial', n, w);
export const RES_PACKAGES: Pkg[] = [
  smd('0201', 0.05), smd('0402', 0.0625), smd('0603', 0.1), smd('0805', 0.125), smd('1206', 0.25), smd('1210', 0.5), smd('2010', 0.75), smd('2512', 1),
  axial('1/8 W', 0.125), axial('1/4 W', 0.25), axial('1/2 W', 0.5), axial('1 W', 1), axial('2 W', 2), axial('3 W', 3), axial('5 W', 5),
  mk('Sense 1206', 'Current sense (shunt)', 'Sense 1206', 0.5, `Sense 1206 · ${fmtRating(0.5, 'W')}`), mk('Sense 2010', 'Current sense (shunt)', 'Sense 2010', 1, `Sense 2010 · ${fmtRating(1, 'W')}`),
  mk('Sense 2512', 'Current sense (shunt)', 'Sense 2512', 2, `Sense 2512 · ${fmtRating(2, 'W')}`),
  mk('TO-220', 'Power', 'TO-220', 20, `TO-220 · ${fmtRating(20, 'W')} (heatsunk)`),
];


// ---------- capacitors ----------
/** DC working voltage, compared with the absolute voltage across the part (the instantaneous reading). */
const VOLT: Limit = {
  key: 'vwork', label: 'Voltage rating', unit: 'V', presets: [2.5, 4, 6.3, 10, 16, 25, 35, 50, 63, 100, 160, 250, 400, 450, 630, 1000],
  of: f => f.v, sense: 'abs', said: (v, r) => `${v}: over the ${r} voltage rating`,
};
const volts = (id: string, group: string, name: string, val: number, label = `${name} · ${fmtRating(val, 'V')}`) => mk(id, group, name, val, label);
/** Typical working voltages of common parts. A package does not set a voltage (a 0805 is 6.3 V to 100 V, depending on the capacitance
 *  made in it): these are the figures most catalogue parts of that size carry. */
const MLCC_PKGS = [
  volts('MLCC 0201', 'Ceramic chip (MLCC)', '0201', 6.3), volts('MLCC 0402', 'Ceramic chip (MLCC)', '0402', 16), volts('MLCC 0603', 'Ceramic chip (MLCC)', '0603', 25),
  volts('MLCC 0805', 'Ceramic chip (MLCC)', '0805', 50), volts('MLCC 1206', 'Ceramic chip (MLCC)', '1206', 50), volts('MLCC 1210', 'Ceramic chip (MLCC)', '1210', 100),
];
const ELEC_PKGS = [
  ...[10, 16, 25, 35, 50, 63, 100, 250, 400, 450].map(v => volts(`Radial ${v} V`, 'Radial lead', `${v} V`, v, `Radial · ${v} V`)),
  ...[6.3, 10, 16, 25, 35, 50].map(v => volts(`SMD can ${v} V`, 'SMD can (V-chip)', `${v} V`, v, `SMD can · ${v} V`)),
];
const TANT_PKGS = [
  volts('Tantalum A 3216', 'Tantalum chip', 'A 3216', 10, 'Case A 3216 · 10 V'), volts('Tantalum B 3528', 'Tantalum chip', 'B 3528', 16, 'Case B 3528 · 16 V'),
  volts('Tantalum C 6032', 'Tantalum chip', 'C 6032', 25, 'Case C 6032 · 25 V'), volts('Tantalum D 7343', 'Tantalum chip', 'D 7343', 35, 'Case D 7343 · 35 V'),
  volts('Tantalum dipped', 'Dipped (radial)', 'Dipped', 25, 'Dipped radial · 25 V'),
];
const POLY_PKGS = [
  volts('Polymer Ta B 3528', 'Polymer tantalum chip', 'B 3528', 6.3, 'Case B 3528 · 6.3 V'), volts('Polymer Ta D 7343', 'Polymer tantalum chip', 'D 7343', 16, 'Case D 7343 · 16 V'),
  volts('Polymer Al SMD can', 'Polymer aluminium', 'SMD can', 25, 'SMD can · 25 V'), volts('Polymer Al radial', 'Polymer aluminium', 'Radial', 35, 'Radial · 35 V'),
];
const FILM_PKGS = [63, 100, 250, 400, 630, 1000].map(v => volts(`Film ${v} V`, 'Film box (radial)', `${v} V`, v, `Box · ${v} V`));
const SUPER_PKGS = [volts('Supercap cell', 'Supercapacitor', 'Cell', 2.7, 'Cell · 2.7 V'), volts('Supercap 2 cells', 'Supercapacitor', '2 cells', 5.5, 'Two cells, balanced · 5.5 V')];
const TRIM_PKGS = [volts('Trimmer ceramic', 'Trimmer', 'Ceramic', 100, 'Ceramic trimmer · 100 V'), volts('Trimmer air', 'Trimmer', 'Air', 250, 'Air trimmer · 250 V')];
// mains-rated: the peak of the AC rating (the reading is instantaneous)
const SAFETY_PKGS = [volts('X2 275 VAC', 'Across the line (X)', 'X2', 389, 'X2 · 275 VAC (389 V peak)'), volts('X1 440 VAC', 'Across the line (X)', 'X1', 622, 'X1 · 440 VAC (622 V peak)'),
  volts('Y2 250 VAC', 'Line to earth (Y)', 'Y2', 354, 'Y2 · 250 VAC (354 V peak)')];
/** Reverse voltage a polarised capacitor may see: aluminium and tantalum datasheets allow about 1 V briefly (tantalum: 10 % of
 *  the rating, at most 1 V), so the warning starts at half of that, above a clamping diode's 0.3 V and below a silicon one's 0.6 V. */
const REVERSE_MARGIN = 0.5;
const capKind = (id: string, variants: string[] | null, groups: string[], pkgs: Pkg[], note: string, reverse?: number): Kind =>
  ({ id, has: (t, v) => t === 'cap' && (variants ? variants.includes(v ?? '') : true), limits: [VOLT], pkgKey: 'vwork', groups, pkgs, reverse, note });
const groupsOf = (pkgs: Pkg[]) => [...new Set(pkgs.map(p => p.group))];

// ---------- inductors ----------
/** Rated (heating) or saturation current: the part's |I| above it warns. Which of the two the figure is depends on the maker; for a
 *  power inductor the saturation current is the one to stay under. */
const AMPS: Limit = {
  key: 'iwork', label: 'Rated current', unit: 'A', presets: [0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1, 1.5, 2, 2.5, 3, 3.5, 5, 7, 10, 15, 20, 30],
  of: f => f.i, sense: 'abs', said: (v, r) => `${v}: over the ${r} current rating`,
};
const amps = (id: string, group: string, name: string, val: number, label = `${name} · ${fmtRating(val, 'A')}`) => mk(id, group, name, val, label);
/** Typical rated / saturation currents at about 10 µH; they fall as the inductance goes up and rise as it goes down. */
const IND_PKGS = [
  ...[['0402', 0.2], ['0603', 0.3], ['0805', 0.5], ['1206', 0.8]].map(([n, a]) => amps(`Chip ${n}`, 'Chip', String(n), +a)),
  ...[['3x3', 1], ['4x4', 1.5], ['5x5', 2.5], ['6x6', 3.5], ['8x8', 5], ['10x10', 7], ['12x12', 10]].map(([n, a]) => amps(`SMD ${n} mm`, 'Shielded power SMD', `${n} mm`, +a, `${n} mm · ${fmtRating(+a, 'A')}`)),
  amps('Axial lead', 'Through-hole', 'Axial', 0.3, 'Axial lead · 300 mA'), amps('Drum 6 mm', 'Through-hole', 'Drum 6 mm', 1), amps('Drum 10 mm', 'Through-hole', 'Drum 10 mm', 3), amps('Toroid', 'Through-hole', 'Toroid', 10, 'Toroid · 10 A'),
];

// ---------- diodes and LEDs ----------
/** Maximum forward current (the part's current into the anode, forward only: a diode carries its reverse leakage freely). */
const IFMAX: Limit = {
  key: 'ifmax', label: 'Max forward current', unit: 'A', presets: [0.01, 0.02, 0.03, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 0.7, 1, 1.5, 2, 3, 5, 6, 10, 15, 20, 30],
  of: f => f.i, sense: 'pos', said: (v, r) => `${v} forward: over the ${r} maximum`,
};
/** Maximum reverse voltage (the voltage across it with the cathode positive). */
const VRMAX: Limit = {
  key: 'vrmax', label: 'Max reverse voltage', unit: 'V', presets: [5, 20, 30, 40, 50, 60, 75, 100, 150, 200, 400, 600, 800, 1000],
  of: f => f.v, sense: 'neg', said: (v, r) => `${v} reverse: over the ${r} maximum`,
};
/** A zener works in reverse: its limit is the power (V x I, either way), the forward current stays a typed limit. */
const ZPOWER: Limit = { ...POWER, presets: [0.15, 0.2, 0.3, 0.35, 0.5, 1, 1.3, 2, 3, 5, 10] };
const dpk = (group: string, name: string, val: number, unit: Unit = 'A') => mk(name, group, name, val, `${name} · ${fmtRating(val, unit)}`);
/** Typical average forward currents of the usual packages (families like 1N4148, 1N400x, SS1x-SS3x, BAT54): a 1 A rectifier is
 *  1 A in DO-41 and SMA, 2 A in SMB, 3 A in SMC. Real parts vary a lot. */
const D_SIG = [dpk('Surface mount', 'SOD-523', 0.15), dpk('Surface mount', 'SOD-323', 0.2), dpk('Surface mount', 'SOT-23', 0.2), dpk('Surface mount', 'SOD-123', 0.3), dpk('Through-hole', 'DO-35', 0.2)];
const D_POWER_SMD = [dpk('Surface mount', 'SOD-123', 1), dpk('Surface mount', 'SMA', 1), dpk('Surface mount', 'SMB', 2), dpk('Surface mount', 'SMC', 3)];
const D_POWER_TH = [dpk('Through-hole', 'DO-41', 1), dpk('Through-hole', 'DO-201AD', 3), dpk('Through-hole', 'R-6', 6), dpk('Through-hole', 'TO-220', 10)];
const D_RECT = [...D_POWER_SMD, ...D_POWER_TH];
const D_SCHOTTKY = [dpk('Surface mount', 'SOD-323', 0.2), ...D_POWER_SMD, ...D_POWER_TH.filter(p => p.id !== 'R-6')];
/** Zener packages by power: the figure on the datasheet (BZX55 0.5 W, 1N47xx 1 W, 1N53xx 5 W). */
const D_ZENER = [dpk('Surface mount', 'SOD-523', 0.15, 'W'), dpk('Surface mount', 'SOD-323', 0.2, 'W'), dpk('Surface mount', 'SOT-23', 0.3, 'W'), dpk('Surface mount', 'SOD-123', 0.5, 'W'), dpk('Surface mount', 'SMA', 1, 'W'),
  dpk('Through-hole', 'DO-35', 0.5, 'W'), dpk('Through-hole', 'DO-41', 1, 'W'), dpk('Through-hole', 'DO-201AD', 5, 'W')];
/** Indicator LEDs run on 20 mA (10 mA for some 0402s, 30 mA for some larger ones); power LEDs by their watts. */
const D_LED = [dpk('Surface mount', '0402', 0.02), dpk('Surface mount', '0603', 0.02), dpk('Surface mount', '0805', 0.02), dpk('Surface mount', '1206', 0.03), dpk('Surface mount', 'PLCC-2 3528', 0.03),
  dpk('Through-hole', '3 mm', 0.02), dpk('Through-hole', '5 mm', 0.03), dpk('Power', '1 W', 0.35), dpk('Power', '3 W', 0.7)];
const diodeKind = (id: string, has: Kind['has'], limits: Limit[], pkgs: Pkg[], note: string): Kind => ({ id, has, limits, pkgKey: limits[0].key, groups: groupsOf(pkgs), pkgs, note });

// ---------- potentiometers and trimmers ----------
const ppk = (group: string, id: string, name: string, w: number) => mk(id, group, name, w, `${name} · ${fmtRating(w, 'W')}`);
/** Typical power ratings at 70 °C of the usual families (Alpha / Bourns style): carbon rotary and slide pots are 0.05 to 0.5 W,
 *  cermet trimmers 0.1 to 0.5 W, wirewound rheostats from a few watts. The rating is for the whole track. */
const POT_PKGS = [
  ppk('Rotary', 'Rotary 9 mm', '9 mm', 0.05), ppk('Rotary', 'Rotary 16 mm', '16 mm', 0.2), ppk('Rotary', 'Rotary 24 mm', '24 mm', 0.25),
  ppk('Trimmer', 'Trimmer SMD 3 mm', 'SMD 3 mm', 0.1), ppk('Trimmer', 'Trimmer 3362', 'Cermet 3362', 0.5), ppk('Trimmer', 'Trimmer 3296', 'Multi-turn 3296', 0.5),
  ppk('Slide', 'Slide 45 mm', '45 mm', 0.1),
  ppk('Wirewound', 'Wirewound 3 W', 'Wirewound pot', 3), ppk('Wirewound', 'Rheostat 25 W', 'Rheostat', 25), ppk('Wirewound', 'Rheostat 50 W', 'Rheostat, large', 50),
];

// ---------- transistors ----------
/** Absolute maximum voltage across the first and last pin (Vce for a bipolar, Vds for a FET, Vce for an IGBT), maximum current into
 *  the first pin and maximum power. They are notes on the part like the other ratings: the simulation never reads them. */
const VMAX: Limit = {
  key: 'vmax', label: 'Max voltage (Vce, Vds)', unit: 'V', presets: [12, 20, 30, 40, 60, 100, 200, 400, 600, 1000],
  of: f => f.v, sense: 'abs', said: (v, r) => `${v}: over the ${r} maximum voltage`,
};
const IMAX: Limit = {
  key: 'imax', label: 'Max current (Ic, Id)', unit: 'A', presets: [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100],
  of: f => f.i, sense: 'abs', said: (v, r) => `${v}: over the ${r} maximum current`,
};
const PMAX: Limit = {
  key: 'pmax', label: 'Max power', unit: 'W', presets: POWER.presets,
  of: f => f.p, sense: 'abs', said: (v, r) => `${v}: over the ${r} maximum power`,
};
/** Voltage classes of the usual parts: a small-signal bipolar is 40 V, a logic-level FET 20 to 60 V. The maker's own figure is the one to type. */
const TR_PKGS = [12, 20, 30, 40, 60, 100, 200, 600].map(v => volts(`Class ${v} V`, 'Voltage class', `${v} V`, v, `${v} V class`));

// ---------- junction temperature ----------
/** Maximum junction temperature and the junction-to-ambient thermal resistance: Derating's Temperature row, Tj = Ta + P x
 *  Rth against Tj max. Neither is a reading the live view can compare, so neither warns on the canvas. */
const TJMAX: Limit = {
  key: 'tjmax', label: 'Max junction temperature', unit: '°C', presets: [100, 125, 150, 175, 200],
  of: () => NaN, sense: 'abs', said: (v, r) => `${v}: over the ${r} maximum`,
};
const RTH: Limit = {
  key: 'rth', label: 'Thermal resistance', unit: '°C/W', presets: [1, 2, 5, 10, 20, 40, 50, 60, 80, 100, 150, 200, 250, 350],
  of: () => NaN, sense: 'abs', said: (v, r) => `${v}: over the ${r} maximum`,
};
const THERMAL = [TJMAX, RTH];
const rpk = (name: string, rth: number) => mk(name, 'Package, no heatsink', name, rth, `${name} · ${rth} °C/W`);
/** Typical junction-to-ambient figures with no heatsink on a small board: a starting point, the datasheet's θJA is the one to type. */
const REG_PKGS = [rpk('SOT-23-5', 250), rpk('TO-92', 200), rpk('SOT-89', 110), rpk('SOT-223', 60), rpk('DPAK', 80), rpk('D2PAK', 40), rpk('TO-220', 50)];

// ---------- the table ----------
export const KINDS: Kind[] = [
  { id: 'res', has: t => t === 'res', limits: [POWER], pkgKey: 'prated', groups: ['Surface mount', 'Through-hole axial', 'Current sense (shunt)', 'Power'], pkgs: RES_PACKAGES,
    note: 'Typical values, not a datasheet. For a shunt, pick a sense package.' },
  { id: 'pot', has: t => t === 'pot', limits: [POWER], pkgKey: 'prated', groups: groupsOf(POT_PKGS), pkgs: POT_PKGS,
    note: 'Typical power ratings for the whole track. The warning uses the power in the whole part.' },
  { id: 'ind', has: t => t === 'ind', limits: [AMPS], pkgKey: 'iwork', groups: groupsOf(IND_PKGS), pkgs: IND_PKGS,
    note: 'Typical rated or saturation currents at about 10 µH (they fall as L rises). A toroid depends entirely on its core.' },
  // diodes by variant; a TVS and a varactor carry none (a TVS is meant to conduct in reverse, its limit is a pulse power)
  diodeKind('diode-zener', (t, v) => t === 'diode' && v === 'zener', [ZPOWER, IFMAX], D_ZENER, 'Typical powers of the usual zener packages. The package sets the power, the forward current is typed.'),
  diodeKind('diode-schottky', (t, v) => t === 'diode' && v === 'schottky', [IFMAX, VRMAX, ...THERMAL], D_SCHOTTKY, 'Typical average forward currents of the usual packages (SS1x/SS2x/SS3x style).'),
  diodeKind('diode-signal', (t, v) => t === 'diode' && (v === 'signal' || v === 'switching'), [IFMAX, VRMAX, ...THERMAL], D_SIG, 'Typical forward currents of small-signal packages (1N4148, BAS16 style).'),
  diodeKind('diode-rect', (t, v) => t === 'diode' && v !== 'tvs' && v !== 'varactor', [IFMAX, VRMAX, ...THERMAL], D_RECT, 'Typical average forward currents of rectifier packages.'),
  diodeKind('led', t => t === 'led', [IFMAX], D_LED, 'Indicator LEDs run on about 20 mA, power LEDs by their watts.'),
  { id: 'transistor', has: t => ['npn', 'pnp', 'nmos', 'pmos', 'njf', 'pjf', 'igbt'].includes(t), limits: [VMAX, IMAX, PMAX, ...THERMAL], pkgKey: 'vmax', groups: ['Voltage class'], pkgs: TR_PKGS,
    note: 'Absolute maximum ratings from the datasheet. The voltage class sets only the voltage: type the current and power.' },
  { id: 'reg', has: t => t === 'reg', limits: [TJMAX, RTH], pkgKey: 'rth', groups: groupsOf(REG_PKGS), pkgs: REG_PKGS,
    note: 'Typical thermal resistance with no heatsink. Derating checks the junction temperature.' },
  // capacitors by variant; the last one also takes a capacitor with no variant or one the table does not know
  capKind('cap-al', ['polarized'], groupsOf(ELEC_PKGS), ELEC_PKGS, 'Typical working voltages of aluminium electrolytics. Reverse voltage beyond 0.5 V warns.', REVERSE_MARGIN),
  capKind('cap-ta', ['tantalum'], groupsOf(TANT_PKGS), TANT_PKGS, 'Typical working voltages of tantalum capacitors (derate by half in a power rail). Reverse voltage beyond 0.5 V warns.', REVERSE_MARGIN),
  capKind('cap-poly', ['polymer'], groupsOf(POLY_PKGS), POLY_PKGS, 'Typical working voltages of polymer capacitors. Reverse voltage beyond 0.5 V warns.', REVERSE_MARGIN),
  capKind('cap-super', ['supercap'], groupsOf(SUPER_PKGS), SUPER_PKGS, 'Per cell 2.7 V is usual. Reverse voltage beyond 0.5 V warns.', REVERSE_MARGIN),
  capKind('cap-film', ['film'], groupsOf(FILM_PKGS), FILM_PKGS, 'Typical DC working voltages of film capacitors.'),
  capKind('cap-safety', ['safety_x', 'safety_y'], groupsOf(SAFETY_PKGS), SAFETY_PKGS, 'The peak of the AC rating, since the reading is instantaneous.'),
  capKind('cap-trim', ['trimmer'], groupsOf(TRIM_PKGS), TRIM_PKGS, 'Typical working voltages of trimmer capacitors.'),
  capKind('cap-mlcc', null, groupsOf(MLCC_PKGS), MLCC_PKGS, 'Typical X7R figures for the size. A ceramic loses capacitance under DC bias, which only the capacitance curve above models.'),
];

/** The package of a rating typed by hand. */
export const CUSTOM_PKG = 'Custom';
/** The part fields this module owns: a docops 'set' of one of these is a meta edit. */
export const RATING_KEYS = ['pkg', ...new Set(KINDS.flatMap(k => k.limits.map(l => l.key)))];

const memo = new Map<string, Kind | null>();
/** The kind of a part, or undefined when it carries no rating (any type the table does not list). */
export function kindOf(part: { type?: string; variant?: unknown }): Kind | undefined {
  const t = part.type ?? '', v = typeof part.variant === 'string' ? part.variant : undefined, key = t + '|' + (v ?? '');
  let k = memo.get(key);
  if (k === undefined) { k = KINDS.find(x => x.has(t, v)) ?? null; memo.set(key, k); }
  return k ?? undefined;
}
export const pkgById = (id: unknown) => { for (const k of KINDS) { const p = k.pkgs.find(q => q.id === id); if (p) return p; } return undefined; };
/** The limit a package sets. */
export const pkgLimit = (k: Kind) => k.limits.find(l => l.key === k.pkgKey)!;

/** The part's rating in a field, or undefined when it has none (a missing, empty or non-positive value). */
export function ratingOf(part: { [k: string]: unknown }, key = 'prated'): number | undefined {
  const r = part[key];
  const w = typeof r === 'number' ? r : typeof r === 'string' && r.trim() !== '' ? Number(r) : NaN;
  return isFinite(w) && w > 0 ? w : undefined;
}
/** Whether the part carries any rating (the warning has something to look at). */
export function isRated(part: { type?: string; variant?: unknown; [k: string]: unknown }): boolean {
  const k = kindOf(part);
  return !!k && k.limits.some(l => ratingOf(part, l.key) !== undefined);
}

/** The rule for the warning on one limit: the figure (absolute, or one sign only) above the rating. Nothing is over a
 *  missing rating or a reading that is not a number. */
export function overLimit(x: number, rating: number | undefined, sense: 'abs' | 'pos' | 'neg' = 'abs'): boolean {
  if (rating === undefined || !isFinite(x)) return false;
  const m = sense === 'abs' ? Math.abs(x) : sense === 'pos' ? x : -x;
  return m > rating * (1 + eps);
}
/** The resistor's rule: the absolute value of the power (the instantaneous reading, not an average) above the rating. */
export const overPower = (p: number, rating: number | undefined) => overLimit(p, rating, 'abs');

export interface Over { limit: Limit | null; /** the unit of the figure that is over */ unit: Unit; /** the figure, as a positive number */ value: number; /** the rating (or the reverse margin) */ rating: number; text: (fmt: (x: number, unit: Unit) => string) => string }
/** The first limit of the part its reading is over, or null: the part has no kind, no rating, or is within them. */
export function overOf(part: { type?: string; variant?: unknown; [k: string]: unknown }, f: Fig): Over | null {
  const k = kindOf(part);
  if (!k) return null;
  for (const l of k.limits) {
    const r = ratingOf(part, l.key), x = l.of(f);
    if (overLimit(x, r, l.sense)) { const value = l.sense === 'neg' ? -x : Math.abs(x); return { limit: l, unit: l.unit, value, rating: r!, text: fmt => l.said(fmt(value, l.unit), fmtRating(r!, l.unit)) }; }
  }
  // a polarised part is annotated (it has its voltage rating): it must not be driven backwards by more than the margin
  const vr = k.reverse, vl = k.limits.find(l => l.unit === 'V');
  if (vr !== undefined && vl && ratingOf(part, vl.key) !== undefined && isFinite(f.v) && f.v < -vr * (1 + eps))
    return { limit: null, unit: 'V', value: -f.v, rating: vr, text: fmt => `${fmt(-f.v, 'V')} reverse-biased: over the ${fmtRating(vr, 'V')} a polarised part takes` };
  return null;
}

/** The readings of a part from its pin voltages and pin currents, as state/sim.ts partReading gives them for parts of two
 *  or more pins (V across the first and last pin, I into the first, P the power taken in over all pins). */
export function figures(pinV: ArrayLike<number>, pinI: ArrayLike<number> | undefined): Fig | null {
  const n = pinV.length;
  if (n < 2 || !pinI) return null;
  const v = pinV[0] - pinV[n - 1], i = pinI[0];
  if (n === 2) return { v, i, p: v * i };
  let p = 0;
  for (let j = 0; j < n; j++) p += (pinI[j] ?? 0) * (pinV[j] || 0);
  return { v, i, p };
}

/** A rating the way datasheets write it: 1/8 W, 1/4 W, 1/2 W, else 0.063 W / 20 W (no SI prefix on a rating under 1 W);
 *  currents under 1 A in mA. */
export function fmtRating(w: number, unit: Unit = 'W'): string {
  if (unit === 'W') for (const [v, s] of [[0.0625, '1/16'], [0.125, '1/8'], [0.25, '1/4'], [0.5, '1/2']] as const) if (Math.abs(w - v) < 1e-9) return `${s} W`;
  if (unit === 'A' && w < 1) return `${Number((w * 1000).toPrecision(3))} mA`;
  return `${Number(w.toPrecision(3))} ${unit}`;
}

/** The package a typed rating leaves the part with: the same package while its rating still matches, else Custom. */
export function pkgAfterRating(pkg: unknown, w: number, kind?: Kind): string {
  const p = kind ? kind.pkgs.find(q => q.id === pkg) : pkgById(pkg);
  return p && Math.abs(p.val - w) <= p.val * 1e-9 ? p.id : CUSTOM_PKG;
}
