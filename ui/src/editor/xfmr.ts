// xfmr_wdg: the transformer with any number of windings and taps. The definition (a list of windings, each a list of
// terminals joined by sections of so many turns) is the single source of the part's pins, its symbol and its
// calculated readouts. Pure functions only (no DOM, no signals): the tests load this file in plain node.
// The physics is the engine's (crates/bs-engine/src/devices/xfmr_wdg.rs); every formula is cited in docs/TRANSFORMER.md.

import { xfmrLayout } from './symbols/pins';

export const XFMR_TYPE = 'xfmr_wdg';
export const MU0 = 4e-7 * Math.PI;

export interface Winding {
  /** label of the winding ("Pri", "Sec 5 V") */
  name: string;
  /** terminal (pin) names from the start of the winding to its end: sections + 1 of them. A pin's name is its identity. */
  pins: string[];
  /** turns of each section between two neighbouring terminals */
  turns: number[];
  /** a section wound the other way round */
  rev?: boolean[];
  /** the dot is at the last terminal instead of the first */
  flip?: boolean;
  /** symbol side */
  side?: 'l' | 'r';
  /** resistance of the whole winding (ohm); else from wire (awg or dwire, mlt) */
  r?: number;
  awg?: number;
  /** wire diameter (mm) */
  dwire?: number;
  /** mean length of a turn (m) */
  mlt?: number;
  /** strands in parallel */
  par?: number;
  /** leakage inductance referred to this winding (H); else from the coupling k */
  llk?: number;
  /** capacitance across the winding (F) */
  cw?: number;
  /** capacitance to winding 1 (F), split over the two ends */
  cint?: number;
}

export const DEFAULT_WINDINGS: Winding[] = [
  { name: 'Pri', pins: ['P1', 'P2'], turns: [20], side: 'l' },
  { name: 'Sec', pins: ['S1', 'S2'], turns: [20], side: 'r' },
];

const num = (v: unknown, d: number): number => {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
  return d;
};
const opt = (v: unknown): number | undefined => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : undefined);

/** The windings of a part (`p.windings`), tolerant of a missing or broken list (the default two windings). */
export function windingsOf(p?: Record<string, any>): Winding[] {
  const raw = p?.windings;
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_WINDINGS.map(clone);
  const out: Winding[] = [];
  raw.forEach((w: any, j: number) => {
    if (!w || typeof w !== 'object') return;
    const turns = Array.isArray(w.turns) ? w.turns.map((t: unknown) => num(t, 1)) : [1];
    const pins = Array.isArray(w.pins) ? w.pins.map((s: unknown) => String(s)) : [];
    while (pins.length < turns.length + 1) pins.push(`W${j + 1}_${pins.length + 1}`);
    pins.length = turns.length + 1;
    out.push({ ...w, name: String(w.name ?? `W${j + 1}`), pins, turns, rev: turns.map((_: number, k: number) => !!w.rev?.[k]) });
  });
  return out.length ? out : DEFAULT_WINDINGS.map(clone);
}
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

export const pinNamesOf = (ws: Winding[]): string[] => ws.flatMap(w => w.pins);

/* ------------------------------------------------------------------ symbol layout */

export type Terminal = import('./symbols/pins').XfmrTerm;

/** Pin positions (grid units, rotation 0): the left windings stacked down the left edge, the others down the right
 *  edge, terminals two grid units apart, both sides hanging from the same top row (symbols/pins.ts `xfmrLayout`). */
export function layoutOf(ws: Winding[]): Terminal[] {
  return xfmrLayout(ws);
}

/** [name, x, y] per pin in pin order, for the editor's pin table. */
export function pinTable(p?: Record<string, any>): [string, number, number][] {
  return layoutOf(windingsOf(p)).map(t => [t.name, t.x, t.y]);
}

/** Which old pin each new pin continues (the wires stay on the pin): same name; or, in a winding that kept its number of
 *  terminals, the same place in the winding under a new name. `null` = a new pin; old pins nobody continues are removed. */
export function pinContinuity(was: Winding[], now: Winding[]): { map: (number | null)[]; removed: string[]; added: string[] } {
  const wn = pinNamesOf(was), nn = pinNamesOf(now);
  const map: (number | null)[] = nn.map(n => { const i = wn.indexOf(n); return i >= 0 ? i : null; });
  // renamed in place: the winding (matched by position in the list, or by name) has the same terminal count
  let base = 0;
  const startOf = was.map(w => { const s = base; base += w.pins.length; return s; });
  let nbase = 0;
  now.forEach((w, j) => {
    const prior = was.find(x => x.name === w.name) ?? was[j];
    const pj = prior ? was.indexOf(prior) : -1;
    if (prior && prior.pins.length === w.pins.length) {
      w.pins.forEach((_, k) => {
        const oi = startOf[pj] + k;
        if (map[nbase + k] === null && !map.includes(oi)) map[nbase + k] = oi;
      });
    }
    nbase += w.pins.length;
  });
  const used = new Set(map.filter((x): x is number => x !== null));
  return { map, removed: wn.filter((_, i) => !used.has(i)), added: nn.filter((_, i) => map[i] === null) };
}

/* ------------------------------------------------------------------ editing */

export function freePin(ws: Winding[], base: string): string {
  const taken = new Set(pinNamesOf(ws).map(s => s.toLowerCase()));
  for (let n = 1; ; n++) if (!taken.has(`${base}${n}`.toLowerCase())) return `${base}${n}`;
}
export function freeName(ws: Winding[], base: string): string {
  const taken = new Set(ws.map(w => w.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
const letter = (name: string) => (name.replace(/[^A-Za-z]/g, '')[0] || 'W').toUpperCase();

export function addWinding(ws: Winding[], name = 'Sec', turns = 10): Winding[] {
  const out = clone(ws);
  const nm = freeName(out, name);
  const base = letter(nm);
  const a = freePin(out, base);
  out.push({ name: nm, pins: [a, freePin([...out, { name: '', pins: [a], turns: [] }], base)], turns: [turns], side: 'r' });
  return out;
}
export function removeWinding(ws: Winding[], j: number): { ws: Winding[]; removed: string[] } {
  if (ws.length <= 1) return { ws, removed: [] };
  const out = clone(ws);
  const [gone] = out.splice(j, 1);
  return { ws: out, removed: gone.pins };
}
/** Split section `k` of winding `j` in two (a new tap in the middle; odd turns split as evenly as whole turns allow). */
export function addTap(ws: Winding[], j: number, k: number, name?: string): { ws: Winding[]; pin: string } {
  const out = clone(ws);
  const w = out[j];
  const n = w.turns[k];
  const a = Number.isInteger(n) && n >= 2 ? Math.floor(n / 2) : n / 2;
  const pin = name && !pinNamesOf(out).some(x => x.toLowerCase() === name.toLowerCase()) ? name : freePin(out, letter(w.name));
  w.turns.splice(k, 1, a, n - a);
  w.pins.splice(k + 1, 0, pin);
  const rv = w.rev ?? w.turns.map(() => false);
  rv.splice(k, 0, rv[k] ?? false);
  w.rev = rv.slice(0, w.turns.length);
  return { ws: out, pin };
}
/** Remove the interior terminal `t` of winding `j`; its two sections become one. */
export function removeTap(ws: Winding[], j: number, t: number): { ws: Winding[]; removed: string } {
  const out = clone(ws);
  const w = out[j];
  if (t <= 0 || t >= w.pins.length - 1) return { ws, removed: '' };
  const removed = w.pins[t];
  w.turns.splice(t - 1, 2, w.turns[t - 1] + w.turns[t]);
  w.pins.splice(t, 1);
  const rv = w.rev ?? [];
  rv.splice(t - 1, 2, rv[t - 1] ?? false);
  w.rev = rv;
  return { ws: out, removed };
}
/** A section the same winding gains at its end (a tapped winding grows by a new outer terminal). */
export function addSection(ws: Winding[], j: number, turns: number): { ws: Winding[]; pin: string } {
  const out = clone(ws);
  const w = out[j];
  const pin = freePin(out, letter(w.name));
  w.pins.push(pin);
  w.turns.push(turns);
  w.rev = [...(w.rev ?? []).slice(0, w.turns.length - 1), false];
  return { ws: out, pin };
}
/** Pins that cannot be used: duplicates (case-insensitive), empty names, spaces, ':' and '/'. */
export function pinProblems(ws: Winding[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of pinNamesOf(ws)) {
    if (!n || /[\s:/]/.test(n)) out.push(`"${n}" is not a usable pin name (no spaces, ":" or "/")`);
    else if (seen.has(n.toLowerCase())) out.push(`the pin name ${n} is used twice`);
    seen.add(n.toLowerCase());
  }
  for (const w of ws) {
    if (!w.turns.length) out.push(`${w.name} has no section`);
    w.turns.forEach((t, k) => { if (!(t > 0) || !isFinite(t)) out.push(`${w.name}: section ${k + 1} needs turns above 0`); });
  }
  return out;
}

/* ------------------------------------------------------------------ templates */

export interface Template { id: string; name: string; note: string; windings: Winding[]; params: Record<string, any> }
const core = (o: Record<string, any>) => ({ k: 0.99, ae: 25e-6, le: 0.035, mur: 2300, bsat: 0.3, lsat: 0.02, sat: 1, ...o });

export const TEMPLATES: Template[] = [
  { id: 'two', name: 'Two windings 1:1', note: 'the default: a primary and a secondary of 20 turns',
    windings: clone(DEFAULT_WINDINGS), params: core({ lp: 1e-3, k: 0.999 }) },
  { id: 'flyback', name: 'Flyback', note: 'primary 24 turns, 6-turn output and a 5-turn bias winding. A gapped core stores the energy (Lp 100 uH)',
    windings: [
      { name: 'Pri', pins: ['P1', 'P2'], turns: [24], side: 'l', llk: 1e-6, r: 0.05 },
      { name: 'Sec', pins: ['S1', 'S2'], turns: [6], side: 'r', r: 0.01 },
      { name: 'Aux', pins: ['A1', 'A2'], turns: [5], side: 'r', r: 0.1 },
    ], params: core({ lp: 100e-6, k: 0.985, lg: 0.3e-3, bsat: 0.32 }) },
  { id: 'forward', name: 'Forward with reset winding', note: 'primary and reset winding of 20 turns each (bifilar), 10-turn output, magnetising inductance 2 mH',
    windings: [
      { name: 'Pri', pins: ['P1', 'P2'], turns: [20], side: 'l', llk: 0.5e-6, r: 0.04 },
      { name: 'Reset', pins: ['R1', 'R2'], turns: [20], side: 'l', r: 0.04 },
      { name: 'Sec', pins: ['S1', 'S2'], turns: [10], side: 'r', r: 0.02 },
    ], params: core({ lp: 2e-3, k: 0.995, cw: 0 }) },
  { id: 'pushpull', name: 'Push-pull, centre-tapped', note: 'centre-tapped primary 10 + 10 turns, centre-tapped secondary 20 + 20 turns, Lp 400 uH',
    windings: [
      { name: 'Pri', pins: ['PA', 'PC', 'PB'], turns: [10, 10], side: 'l', r: 0.02 },
      { name: 'Sec', pins: ['SA', 'SC', 'SB'], turns: [20, 20], side: 'r', r: 0.08 },
    ], params: core({ lp: 400e-6, k: 0.995, ae: 60e-6, le: 0.05 }) },
  { id: 'halfbridge', name: 'Half bridge', note: 'single 24-turn primary, centre-tapped secondary 6 + 6 turns, Lp 600 uH',
    windings: [
      { name: 'Pri', pins: ['P1', 'P2'], turns: [24], side: 'l', r: 0.05 },
      { name: 'Sec', pins: ['SA', 'SC', 'SB'], turns: [6, 6], side: 'r', r: 0.01 },
    ], params: core({ lp: 600e-6, k: 0.995, ae: 50e-6, le: 0.045 }) },
  { id: 'fullbridge', name: 'Full bridge', note: 'single 20-turn primary, centre-tapped secondary 5 + 5 turns, Lp 500 uH',
    windings: [
      { name: 'Pri', pins: ['P1', 'P2'], turns: [20], side: 'l', r: 0.04 },
      { name: 'Sec', pins: ['SA', 'SC', 'SB'], turns: [5, 5], side: 'r', r: 0.01 },
    ], params: core({ lp: 500e-6, k: 0.995, ae: 50e-6, le: 0.045 }) },
  { id: 'ctout', name: 'Centre-tapped output', note: 'primary 20 turns, centre-tapped secondary 10 + 10 turns for a full-wave rectifier',
    windings: [
      { name: 'Pri', pins: ['P1', 'P2'], turns: [20], side: 'l' },
      { name: 'Sec', pins: ['SA', 'SC', 'SB'], turns: [10, 10], side: 'r' },
    ], params: core({ lp: 1e-3, k: 0.995 }) },
  { id: 'multi', name: 'Multi-output (three secondaries)', note: 'primary 40 turns with a tap, outputs of 8, 4 and 2 turns',
    windings: [
      { name: 'Pri', pins: ['P1', 'P2', 'P3'], turns: [30, 10], side: 'l' },
      { name: 'S1', pins: ['A1', 'A2'], turns: [8], side: 'r' },
      { name: 'S2', pins: ['B1', 'B2'], turns: [4], side: 'r' },
      { name: 'S3', pins: ['C1', 'C2'], turns: [2], side: 'r' },
    ], params: core({ lp: 800e-6, k: 0.99 }) },
  { id: 'tapped', name: 'Tapped inductor', note: 'one winding of 8 + 16 turns (autotransformer connection)',
    windings: [{ name: 'L', pins: ['A', 'T', 'B'], turns: [8, 16], side: 'l' }], params: core({ lp: 500e-6, k: 1 }) },
];

/** Parameters of a template ready to merge into a part (`windings` is a copy). */
export function templateParams(t: Template): Record<string, any> {
  return { ...clone(t.params), windings: clone(t.windings) };
}

/* ------------------------------------------------------------------ the model and the readouts */

export interface XModel {
  errors: string[];
  nRef: number;
  /** magnetising inductance of winding 1 (H) */
  lm: number;
  /** small-signal inductance when saturated (H), 0 = no saturation */
  lSat: number;
  lamC: number;
  i0: number;
  knee: number;
  rc: number;
  ae: number; le: number; mur: number; lg: number; fringe: number; bsat: number;
  /** reluctance of core and gap, 1/H (0 when not given) */
  relFe: number; relGap: number;
  windings: { name: string; turns: number; nRatio: number; r: number; llk: number; lm: number; lOpen: number; sections: { pins: [string, string]; turns: number; ratio: number }[]; taps: { pin: string; atTurns: number; volts: number }[] }[];
}

export function reluctance(ae: number, le: number, mur: number, lg: number, fringe = 1): { fe: number; gap: number } {
  return { fe: le / (MU0 * mur * ae), gap: lg / (MU0 * ae * Math.max(fringe, 1e-3)) };
}
export const AWG_D = (awg: number) => 0.127e-3 * Math.pow(92, (36 - awg) / 39);
export function wireResistance(d: number, turns: number, mlt: number, par = 1, temp = 20): number {
  return 1.724e-8 * (1 + 0.00393 * (temp - 20)) * turns * mlt / (Math.PI * d * d / 4 * Math.max(par, 1));
}
export function coreLossResistance(nRef: number, ae: number, le: number, pv: number, f: number, b: number): number {
  const vrms = 2 * Math.PI * f * nRef * ae * b / Math.SQRT2;
  return vrms * vrms / (pv * ae * le);
}

/** The same numbers the engine derives from the part (devices/xfmr_wdg.rs `Model::from_part`). */
export function modelOf(p?: Record<string, any>): XModel {
  const ws = windingsOf(p);
  const errors = pinProblems(ws);
  const g = (k: string, d: number) => num(p?.[k], d);
  const nRef = ws[0].turns.reduce((a, b) => a + b, 0);
  const core = String(p?.core ?? 'lp').trim().toLowerCase();
  const k = g('k', 0.999), lp = g('lp', 1e-3);
  const ae = g('ae', 0), le = g('le', 0), mur = g('mur', 0), lg = g('lg', 0), fringe = g('fringe', 1);
  const rel = ae > 0 && le > 0 && mur > 0 ? reluctance(ae, le, mur, lg, fringe) : { fe: 0, gap: ae > 0 ? lg / (MU0 * ae * Math.max(fringe, 1e-3)) : 0 };
  let lm: number;
  if (core === 'al') { const al = g('al', 0); lm = al * nRef * nRef; if (!(al > 0)) errors.push('core = al needs the inductance factor AL'); }
  else if (core === 'geom') { lm = rel.fe + rel.gap > 0 ? nRef * nRef / (rel.fe + rel.gap) : NaN; if (!(ae > 0 && le > 0 && mur > 0)) errors.push('core = geom needs Ae, le and the permeability'); }
  else { const l1 = opt(ws[0].llk); lm = l1 !== undefined ? lp - l1 : k * lp; }
  if (!(lm > 0) || !isFinite(lm)) { errors.push('the magnetising inductance is not positive: leakage must be below Lp'); lm = NaN; }
  const bsat = g('bsat', 0);
  const satOn = g('sat', 1) !== 0 && bsat > 0 && ae > 0;
  const lamC = satOn ? nRef * bsat * ae : 0;
  const frac = Math.min(0.9, Math.max(1e-4, g('lsat', 0.02)));
  const lSat = satOn ? frac * lm : 0;
  const i0 = satOn ? lamC / (lm - lSat) : 0;
  const knee = Math.min(40, Math.max(1, g('knee', 4)));
  const rcDirect = opt(p?.rc);
  const rc = rcDirect && rcDirect > 0 ? rcDirect
    : opt(p?.pv) && ae > 0 && le > 0 && opt(p?.pv_f) && opt(p?.pv_b) ? coreLossResistance(nRef, ae, le, p!.pv, p!.pv_f, p!.pv_b) : 0;
  const temp = g('temp', 20);
  const wm = ws.map(w => {
    const nj = w.turns.reduce((a, b) => a + b, 0);
    const lmj = lm * (nj / nRef) ** 2;
    const llk = opt(w.llk) ?? lmj * (1 - k) / k;
    const dia = opt(w.awg) !== undefined ? AWG_D(w.awg!) : opt(w.dwire) !== undefined ? w.dwire! * 1e-3 : undefined;
    const rWire = opt(w.r) ?? (dia !== undefined && opt(w.mlt) ? wireResistance(dia, nj, w.mlt!, w.par ?? 1, temp) : 0);
    const sections = w.turns.map((t, i) => ({ pins: [w.pins[i], w.pins[i + 1]] as [string, string], turns: t, ratio: t / nRef * (w.flip ? -1 : 1) * (w.rev?.[i] ? -1 : 1) }));
    const taps = w.pins.map((pin, i) => { const at = w.turns.slice(0, i).reduce((a, b) => a + b, 0); return { pin, atTurns: at, volts: at / nRef }; });
    return { name: w.name, turns: nj, nRatio: nj / nRef, r: Math.max(rWire, 1e-6), llk, lm: lmj, lOpen: lmj + llk, sections, taps };
  });
  return { errors, nRef, lm, lSat, lamC, i0, knee, rc, ae, le, mur, lg, fringe, bsat, relFe: rel.fe, relGap: rel.gap, windings: wm };
}

/** Flux linkage (Wb turn) of winding 1 and the incremental inductance (H) at the magnetising current `im`. */
export function lambdaOf(m: XModel, im: number): { lam: number; ld: number } {
  if (!m.lamC) return { lam: m.lm * im, ld: m.lm };
  const x = im / m.i0, n = m.knee;
  const q = 1 + Math.pow(x * x, n / 2);
  return { lam: m.lSat * im + m.lamC * x / Math.pow(q, 1 / n), ld: m.lSat + (m.lm - m.lSat) * Math.pow(q, -(n + 1) / n) };
}
/** Current at which the core has flux linkage `lam` (inverse of lambdaOf). */
export function currentAtFlux(m: XModel, lam: number): number {
  const t = Math.abs(lam);
  let lo = 0, hi = 1;
  while (lambdaOf(m, hi).lam < t && hi < 1e12) hi *= 2;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (lambdaOf(m, mid).lam < t) lo = mid; else hi = mid; }
  return Math.sign(lam) * (lo + hi) / 2;
}

/** What drives the core in the design check (not from the simulation: the user states it). */
export interface Drive { v: number; f: number; duty: number; mode: 'unipolar' | 'bipolar' | 'sine'; iPri: number }
export const DEFAULT_DRIVE: Drive = { v: 12, f: 100e3, duty: 0.4, mode: 'unipolar', iPri: 1 };
export function driveOf(p?: Record<string, any>): Drive {
  const d = DEFAULT_DRIVE;
  const mode = p?.calc_mode === 'bipolar' || p?.calc_mode === 'sine' ? p.calc_mode : p?.calc_mode === 'unipolar' ? 'unipolar' : d.mode;
  return { v: num(p?.calc_v, d.v), f: num(p?.calc_f, d.f), duty: Math.min(0.99, Math.max(0.01, num(p?.calc_d, d.duty))), mode, iPri: num(p?.calc_i, d.iPri) };
}

export interface Readout { key: string; label: string; value: number; unit: string; note?: string; warn?: boolean }

/** Calculated readouts of the design check for a stated drive (applied to winding 1, whose volts-per-turn every winding shares). */
export function designCheck(p?: Record<string, any>): Readout[] {
  const m = modelOf(p);
  if (m.errors.length || !isFinite(m.lm)) return [];
  const d = driveOf(p);
  const out: Readout[] = [];
  // volt-seconds of one excursion: unipolar V for D/f; bipolar +-V for D/(2f) in each half period (D = share of the half
  // period); sine of peak V: V/(2 pi f)
  let lamPk: number; let lamPP: number;
  if (d.mode === 'sine') { lamPk = d.v / (2 * Math.PI * d.f); lamPP = 2 * lamPk; }
  else if (d.mode === 'bipolar') { lamPk = d.v * d.duty / (2 * d.f); lamPP = 2 * lamPk; }
  else { lamPk = d.v * d.duty / d.f; lamPP = lamPk; }
  const flux = lamPk / m.nRef;                    // Wb
  out.push({ key: 'volt_s', label: 'Volt-seconds per excursion', value: lamPk, unit: 'V·s', note: d.mode === 'sine' ? 'V / (2π f)' : d.mode === 'bipolar' ? 'V·D / (2 f) per polarity' : 'V·D / f' });
  out.push({ key: 'dphi', label: 'Flux swing ΔΦ', value: lamPP / m.nRef, unit: 'Wb', note: 'volt-seconds / N' });
  if (m.ae > 0) {
    const bpk = flux / m.ae;
    out.push({ key: 'bpk', label: 'Peak flux density', value: bpk, unit: 'T', note: d.mode === 'unipolar' ? 'rises from 0: B = V·t / (N·Ae)' : 'B = V·t / (N·Ae), swings ±', warn: m.bsat > 0 && bpk > m.bsat });
    out.push({ key: 'dB', label: 'Flux density swing ΔB', value: lamPP / (m.nRef * m.ae), unit: 'T' });
    if (m.bsat > 0) out.push({ key: 'margin', label: 'Margin to Bsat', value: 1 - bpk / m.bsat, unit: '', note: 'fraction of Bsat left', warn: bpk > m.bsat });
  }
  const imPk = currentAtFlux(m, lamPk);
  out.push({ key: 'im_pk', label: 'Peak magnetising current', value: imPk, unit: 'A', note: m.lamC ? 'from the saturating core curve' : 'volt-seconds / Lm' });
  if (m.lamC) out.push({ key: 'isat', label: 'Saturation current Isat', value: m.lamC / (m.lm - m.lSat), unit: 'A', note: 'Bsat·Ae·N / L (winding 1)' });
  out.push({ key: 'e_mag', label: 'Stored energy at that current', value: 0.5 * m.lm * imPk * imPk, unit: 'J', note: '½·Lm·I² (linear part)' });
  if (m.relGap > 0) {
    const phi = flux, e = 0.5 * m.relGap * phi * phi;
    out.push({ key: 'e_gap', label: 'Energy in the air gap', value: e, unit: 'J', note: '½·Rgap·Φ²' });
  }
  const w0 = m.windings[0];
  out.push({ key: 'e_leak', label: 'Leakage energy at the stated current', value: 0.5 * w0.llk * d.iPri * d.iPri, unit: 'J', note: `½·Llk·I² for ${d.iPri} A in winding 1` });
  if (m.rc > 0) out.push({ key: 'p_core', label: 'Core loss at this voltage', value: (d.mode === 'sine' ? d.v * d.v / 2 : d.v * d.v * d.duty) / m.rc, unit: 'W', note: 'V²rms / Rc' });
  return out;
}

/** Turns ratios of every winding and tap against winding 1, and the inductance of each winding. */
export function ratioTable(p?: Record<string, any>): { winding: string; turns: number; ratio: number; lOpen: number; lm: number; llk: number; r: number; taps: { pin: string; volts: number }[] }[] {
  const m = modelOf(p);
  return m.windings.map(w => ({ winding: w.name, turns: w.turns, ratio: w.nRatio, lOpen: w.lOpen, lm: w.lm, llk: w.llk, r: w.r, taps: w.taps.map(t => ({ pin: t.pin, volts: t.volts })) }));
}

/** The label under the symbol: turns of every winding and the magnetising side ("24 : 6 : 5 turns · Lp 100 µH"). */
export function xfmrValueText(p?: Record<string, any>, fmt?: (v: number, unit: string) => string): string {
  const ws = windingsOf(p);
  const turns = ws.map(w => w.turns.length > 1 ? w.turns.join('+') : String(w.turns[0])).join(' : ');
  const core = String(p?.core ?? 'lp').trim().toLowerCase();
  const m = modelOf(p);
  const f = fmt ?? ((v, u) => `${v} ${u}`);
  const side = core === 'al' ? `AL ${f(num(p?.al, 0), 'H')}` : core === 'geom' ? `Lm ${isFinite(m.lm) ? f(m.lm, 'H') : '?'}` : `Lp ${f(num(p?.lp, 1e-3), 'H')}`;
  return `${turns} T · ${side}`;
}
