// Package and rating annotations on a part: notes kept on the part (part.pkg and one field per limit: prated in W, vwork in
// V, iwork / ifmax in A, vrmax in V), never in part.p, so the engines and the SPICE export do not see them (docops.ts 'set'
// stores them as a meta edit). The inspector sets them (panels/inspector/PartRating.tsx); the canvas, the inspector and
// Measurements warn when the part's reading goes over a limit. A part with no rating is never warned about.
//
// One table: KINDS. A kind says which parts it covers (type and variant), the limits they can carry (which field, what
// figure of the reading is compared, in which direction) and the package presets (a package sets the first limit named by
// `pkgKey`). A new kind of part is one more entry.

export type Unit = 'W' | 'V' | 'A';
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
  mk('TO-220', 'Power', 'TO-220', 20, `TO-220 · ${fmtRating(20, 'W')} (heatsunk)`),
];

// ---------- the table ----------
export const KINDS: Kind[] = [
  { id: 'res', has: t => t === 'res', limits: [POWER], pkgKey: 'prated', groups: ['Surface mount', 'Through-hole axial', 'Power'], pkgs: RES_PACKAGES,
    note: 'Typical values, not any maker’s datasheet.' },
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
    return { limit: null, unit: 'V', value: -f.v, rating: vr, text: fmt => `${fmt(-f.v, 'V')} reverse: polarised, past the ${fmtRating(vr, 'V')} reverse margin` };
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
export function pkgAfterRating(pkg: unknown, w: number): string {
  const p = pkgById(pkg);
  return p && Math.abs(p.val - w) <= p.val * 1e-9 ? p.id : CUSTOM_PKG;
}
