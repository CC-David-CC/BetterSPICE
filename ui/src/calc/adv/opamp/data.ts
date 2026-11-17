// The op-amp picker's data and ranking. The rows come from /catalog/picker/opamps.json when the catalog has it (catalog
// figures, the bench on the vendor model, the supply rating), else from the catalog's bench figures
// (model-figures/opamp.json) joined with the model list (models-opamp.json), else from the mockup's 40-part sample. A
// figure the catalog does not carry is never invented: the calculator keeps the value typed for it and shows "not in
// catalog". Each part is run through the whole stage: first the closed forms over every part in the filters (swing,
// input range, slew, DC error, output current, rating), then the nodal analysis (phase margin with the load, noise,
// flatness) for the leading rows. Ranked by worst-case DC error, then by the number of warnings; a part that fails a
// check is listed last. No cost or score column.
import { eng } from '../analog-lib';
import { oaSolve, oaChecks, type OpampState, type OpampResult } from './model';
import { SAMPLE } from './data-sample';

export interface OpPart {
  id: string; mpn: string; vendor: string; sub?: string; file?: string;
  fig: { gbw: number; slew: number; a0_db: number; vos: number; iq: number; vout_max: number; vout_min: number; vs: number; pm: number; zout: number };
  bench: { ib: number | null; ios: number | null; cmrr: number | null; psrr: number | null; drift: number | null; en1k: number | null; en10: number | null; in1k: number | null; vcmLo: number | null; vcmHi: number | null; isc: number | null; ibHot?: number | null; ib125?: number | null; vos?: number | null } | null;
  rating: { vsmax: number | null; rri?: boolean | null; rro?: boolean | null; src?: string } | null;
  hdr?: string[]; sim?: string | null; live?: string | null; fitErr?: number | null; flags?: string[];
}
export type PartSource = 'picker' | 'figures' | 'sample';

const base = () => ((import.meta as any).env?.BASE_URL || '/').replace(/\/?$/, '/');
async function getJson(path: string): Promise<any> {
  try { const r = await fetch(base() + path); if (!r.ok) return null; const t = await r.text(); return /^\s*[[{]/.test(t) ? JSON.parse(t) : null; } catch { return null; }
}
const STV: Record<string, string> = { w: 'runs', c: 'converted', p: 'pspice', b: 'broken' };
let loading: Promise<{ rows: OpPart[]; src: PartSource }> | null = null;
/** the library rows (once per session) */
export function loadParts(): Promise<{ rows: OpPart[]; src: PartSource }> {
  return (loading ??= (async () => {
    const pk = await getJson('catalog/picker/opamps.json');
    if (pk && Array.isArray(pk.rows) && pk.rows.length) return { rows: (pk.rows as OpPart[]).filter(r => r?.fig && r.fig.gbw > 0), src: 'picker' as const };
    const [fg, ls] = await Promise.all([getJson('catalog/model-figures/opamp.json'), getJson('catalog/models-opamp.json')]);
    if (fg?.models && Array.isArray(ls)) {
      const meta = new Map<string, any>(ls.map((m: any) => [m.id, m]));
      const rows: OpPart[] = [];
      for (const [id, f] of Object.entries<any>(fg.models)) {
        const m = meta.get(id);
        if (!m || !(f.gbw > 0) || !(f.slew > 0) || m.st === 'b') continue;
        rows.push({ id, mpn: m.mpn, vendor: m.manufacturer ?? 'no maker', sub: m.mpn, file: m.file, fig: { gbw: f.gbw, slew: f.slew, a0_db: f.a0_db, vos: f.vos, iq: f.iq, vout_max: f.vout_max, vout_min: f.vout_min, vs: f.vs ?? 5, pm: f.pm, zout: f.zout }, bench: null, rating: null, sim: STV[m.st] ?? null, live: null, fitErr: null, flags: [] });
      }
      if (rows.length) return { rows, src: 'figures' as const };
    }
    return { rows: SAMPLE, src: 'sample' as const };
  })());
}
export const VENDORS = ['TI', 'ADI', 'Renesas', 'Other'];
export const vendorOf = (q: OpPart) => (/Texas|Burr|National/i.test(q.vendor) ? 'TI' : /Analog|Linear|Maxim/i.test(q.vendor) ? 'ADI' : /Intersil|Renesas|Elantec|Harris/i.test(q.vendor) ? 'Renesas' : 'Other');
export const simText = (q: OpPart) => (q.sim === 'runs' ? 'runs as written' : q.sim === 'converted' ? 'runs converted' : q.sim === 'pspice' ? 'PSpice only' : q.sim === 'broken' ? 'broken' : 'not in catalog');

/** the keys a part sets in the calculator */
export const PARTKEYS = ['gbw', 'a0db', 'pm', 'sr', 'ro', 'swHi', 'swLo', 'vos', 'tcvos', 'ib', 'ios', 'ibHot', 'cmrr', 'psrr', 'icmLo', 'icmHi', 'isc', 'intype', 'en', 'fce', 'inn', 'vmax'] as const;
export type Tag = 'm' | 'd' | 'h' | 'a' | 'n';
export interface PartFields { v: Partial<OpampState>; tags: Partial<Record<string, Tag>>; notes: string[]; missing: string[]; vosMod: boolean; driftMod: boolean; noiseOk: boolean; cmos: boolean | null; ibTemp: boolean }
const num = (x: any): x is number => typeof x === 'number' && isFinite(x);

/** The calculator's op-amp fields from a library part. basis 'max': typical model values scaled to an estimated maximum
 *  (Vos × 4, drift, Ib, Ios × 3, CMRR and PSRR − 10 dB) until the catalog carries the datasheet maximum. A figure the
 *  vendor model does not carry gets a placeholder tagged est. (Vos 3 mV, drift 3 µV/°C, en 20 nV/√Hz, PSRR 80 dB); a
 *  figure the catalog does not carry stays as typed and is tagged "not in catalog". */
export function partFields(q: OpPart, basis: 'max' | 'typ'): PartFields {
  const f = q.fig, b = q.bench, mx = basis === 'max', hv = (k: string) => !!q.hdr?.includes(k), v: Partial<OpampState> = {}, tags: Partial<Record<string, Tag>> = {}, notes: string[] = [], missing: string[] = [];
  const fl = new Set(q.flags ?? []), ibH = b ? (b.ibHot ?? b.ib125 ?? null) : null;
  const set = (k: keyof OpampState, x: number | string | null | undefined, tag: Tag) => { if (x === null || x === undefined || (typeof x === 'number' && !isFinite(x))) { missing.push(k); tags[k] = 'n'; } else { (v as any)[k] = x; tags[k] = tag; } };
  const vs = num(f.vs) ? f.vs : 5;
  set('gbw', f.gbw, 'm'); set('a0db', f.a0_db, 'm'); set('pm', num(f.pm) ? Math.min(Math.max(f.pm, 1), 89) : null, 'm'); set('sr', fl.has('slew') ? null : f.slew, 'm'); set('ro', f.zout, 'm');
  set('swHi', num(f.vout_max) ? Math.max(0, vs - f.vout_max) : null, 'm'); set('swLo', num(f.vout_min) ? Math.max(0, f.vout_min + vs) : null, 'm');
  const vosM = b && num(b.vos) ? b.vos : f.vos;
  const vosMod = !fl.has('nm:vos') && (hv('vos') || (num(vosM) && Math.abs(vosM) >= 20e-6));
  set('vos', vosMod ? Math.abs(vosM) * (mx ? 4 : 1) : 3e-3, vosMod ? (mx ? 'a' : 'm') : 'a');
  let driftMod = false, noiseOk = false, cmos: boolean | null = null, ibTemp = false;
  if (b) {
    driftMod = !fl.has('nm:drift') && (hv('drift') || (num(b.drift) && b.drift >= 5e-8));
    noiseOk = !fl.has('noise') && num(b.en1k) && b.en1k > 0 && b.en1k < 1e-6;
    const psrrOk = !fl.has('psrr') && !fl.has('nm:psrr') && num(b.psrr) && b.psrr > 40;
    cmos = num(b.ib) ? Math.abs(b.ib) < 1e-9 : null;
    ibTemp = num(ibH) && num(b.ib) && Math.abs(ibH) > 4 * Math.max(Math.abs(b.ib), 1e-15);
    set('tcvos', num(b.drift) ? (driftMod ? b.drift * (mx ? 3 : 1) : 3e-6) : null, driftMod ? (mx ? 'a' : 'm') : 'a');
    set('ib', num(b.ib) ? Math.max(Math.abs(b.ib), 1e-15) * (mx ? 3 : 1) : null, mx ? 'a' : 'm');
    set('ios', num(b.ios) ? Math.max(Math.abs(b.ios), 1e-16) * (mx ? 3 : 1) : null, mx ? 'a' : 'm');
    v.ibHot = ibTemp ? Math.abs(ibH!) * (mx ? 3 : 1) : 0;
    set('cmrr', num(b.cmrr) && !fl.has('cmrr') ? b.cmrr - (mx ? 10 : 0) : null, mx ? 'a' : 'm');
    set('psrr', num(b.psrr) ? (psrrOk ? b.psrr - (mx ? 10 : 0) : 80) : null, psrrOk ? (mx ? 'a' : 'm') : 'a');
    set('icmLo', b.vcmLo, 'm'); set('icmHi', b.vcmHi, 'm'); set('isc', b.isc, 'm');
    if (cmos !== null) v.intype = cmos ? 'cmos' : 'bipolar';
    set('en', num(b.en1k) ? (noiseOk ? b.en1k : 20e-9) : null, noiseOk ? 'm' : 'a');
    set('fce', num(b.en10) && num(b.en1k) ? (noiseOk ? Math.max(0, 10 * ((b.en10 / b.en1k) ** 2 - 1)) : 100) : null, noiseOk ? 'm' : 'a');
    set('inn', num(b.in1k) && b.in1k > 0 ? b.in1k : cmos === null ? null : cmos ? 1e-15 : 1e-12, num(b.in1k) && b.in1k > 0 ? 'm' : 'a');
    if (!vosMod) notes.push('The model has no input offset: the budget uses 3 mV until the datasheet maximum is entered.');
    if (num(b.drift) && !driftMod) notes.push('The model has no offset drift: the budget uses 3 µV/°C.');
    if (fl.has('cmrr')) notes.push(`The model's CMRR (${num(b.cmrr) ? b.cmrr.toFixed(0) + ' dB' : 'n/a'}) is not physical: the typed CMRR is used.`);
    if (num(b.en1k) && !noiseOk) notes.push(`The model's noise (${eng(b.en1k, 'V/√Hz')} at 1 kHz) is not physical: the noise uses 20 nV/√Hz until the datasheet value is entered.`);
    if (num(b.psrr) && !psrrOk) notes.push('The model gives no usable PSRR at DC: the budget uses 80 dB.');
  } else {
    for (const k of ['tcvos', 'ib', 'ios', 'cmrr', 'psrr', 'icmLo', 'icmHi', 'isc', 'en', 'fce', 'inn'] as const) set(k, null, 'n');
    v.ibHot = 0;
    if (!vosMod) notes.push('The model has no input offset: the budget uses 3 mV until the datasheet maximum is entered.');
  }
  const vsmax = q.rating && num(q.rating.vsmax) ? q.rating.vsmax : null;
  v.vmax = vsmax ?? 0; tags.vmax = vsmax === null ? 'n' : (q.rating?.src === 'h' ? 'h' : 'd');
  if (missing.length) notes.push(`Not in the catalog: ${missing.map(k => LABEL[k] ?? k).join(', ')}. The typed values are used for them.`);
  if (fl.has('slew')) notes.push(`The model's slew rate (${eng(f.slew, 'V/s')}) is not physical: the typed slew rate is used.`);
  if (fl.has('tlv9062-core')) notes.push(`The model file holds TI's TLV9062 under the part number ${q.mpn}. Check the vendor's own model.`);
  if (fl.has('bench-failed')) notes.push('The bench on the vendor model did not run. Only the catalog figures are used.');
  for (const x of fl) if (!/^(nm:vos|nm:drift|nm:psrr|noise|cmrr|psrr|slew|tlv9062-core|bench-failed)$/.test(x)) notes.push(`Catalog flag: ${x}.`);
  return { v, tags, notes, missing, vosMod, driftMod, noiseOk, cmos, ibTemp };
}
export const LABEL: Record<string, string> = { gbw: 'GBW', a0db: 'Aol', pm: 'phase margin', sr: 'slew rate', ro: 'Ro', swHi: 'swing to V+', swLo: 'swing to V−', vos: 'Vos', tcvos: 'Vos drift', ib: 'Ib', ios: 'Ios', cmrr: 'CMRR', psrr: 'PSRR', icmLo: 'input range to V−', icmHi: 'input range to V+', isc: 'Isc', en: 'en', fce: '1/f corner', inn: 'in', vmax: 'supply rating' };

export interface Ranked { q: OpPart; pf: PartFields; r: OpampResult; fail: boolean; nWarn: number; why: string[]; full: boolean; /** figures the catalog does not carry, filled in pessimistically for the ranking */ gaps: string[] }
/** Which way each figure is worse (1: higher is worse, −1: lower is worse). */
const WORSE: Partial<Record<keyof OpampState, 1 | -1>> = { vos: 1, tcvos: 1, ib: 1, ios: 1, cmrr: -1, psrr: -1, swHi: 1, swLo: 1, icmLo: 1, icmHi: 1, isc: -1, en: 1, fce: 1, inn: 1, ro: 1, sr: -1, pm: -1, a0db: -1 };
const keyOf = (rows: OpPart[], basis: string) => `${rows.length}|${rows[0]?.id ?? ''}|${basis}`;
let pessMemo: { key: string; v: Partial<OpampState> } | null = null;
/** For a figure the catalog does not carry, the ranking takes the worse of the typed value and the library's 90th
 *  percentile in the bad direction, so a missing figure never ranks a part better than a measured one would. */
export function pessimistic(rows: OpPart[], basis: 'max' | 'typ'): Partial<OpampState> {
  const key = keyOf(rows, basis);
  if (pessMemo?.key === key) return pessMemo.v;
  const vals: Record<string, number[]> = {};
  for (const q of rows) { if (!q.fig || !(q.fig.gbw > 0)) continue; const f = partFields(q, basis); for (const k of Object.keys(WORSE)) { const x = (f.v as any)[k]; if (f.tags[k] !== 'n' && num(x)) (vals[k] ??= []).push(x); } }
  const v: Partial<OpampState> = {};
  for (const [k, dir] of Object.entries(WORSE) as [keyof OpampState, 1 | -1][]) {
    const xs = (vals[k] ?? []).sort((a, b) => a - b);
    if (xs.length) (v as any)[k] = xs[Math.min(xs.length - 1, Math.max(0, Math.round((dir > 0 ? 0.9 : 0.1) * (xs.length - 1))))];
  }
  pessMemo = { key, v };
  return v;
}
/** a part run through the stage at a level (quick: closed forms; light: with the nodal analysis); `pess`: the values a
 *  missing figure is ranked with (see pessimistic) */
export function runPart(o: OpampState, q: OpPart, level: 'quick' | 'light', res?: { r1: number; rf: number }, pess?: Partial<OpampState>): Ranked {
  // the resistors do not depend on the part: worked out once by the caller
  const pf = partFields(q, o.basis), fill: Partial<OpampState> = {}, gaps: string[] = [];
  for (const k of pf.missing as (keyof OpampState)[]) {
    const dir = WORSE[k], typed = o[k] as number, p = pess?.[k] as number | undefined;
    if (!dir) continue;
    gaps.push(k);
    (fill as any)[k] = num(p) ? (dir > 0 ? Math.max(typed, p) : Math.min(typed, p)) : typed;
  }
  const o2: OpampState = { ...o, ...pf.v, ...fill, part: q.id, ...(res ? { rsrc: 'typed' as const, r1: res.r1, rf: res.rf } : {}) };
  const r = oaSolve(o2, level), ch = oaChecks(r).filter(c => c.label !== 'Gain, standard parts');
  const bad = ch.filter(c => c.st === 'bad').map(c => c.label), warn = ch.filter(c => c.st === 'warn').map(c => c.label);
  const why = [...bad, ...warn, ...(gaps.length ? [`Not in the catalog: ${gaps.map(g => LABEL[g] ?? g).join(', ')} (ranked with the library's 90th percentile, after the parts with every figure)`] : [])];
  return { q, pf, r, fail: bad.length > 0, nWarn: warn.length + pf.notes.length, why, full: level === 'light', gaps };
}
/** the order of the ranked rows: passing first, then complete before incomplete, then DC error, then warnings */
export const rankOrder = (a: Ranked, b: Ranked) => (+a.fail - +b.fail) || (+(a.gaps.length > 0) - +(b.gaps.length > 0)) || (a.r.errWorst - b.r.errWorst) || (a.nWarn - b.nWarn);
export interface PickFilter { gbwMin: number; srMin: number; swMax: number; iqMax: number; intype: 'any' | 'cmos' | 'bipolar'; vend: Record<string, boolean>; hideOver: boolean; hideFail: boolean }
/** the parts in the filters, every one through the closed forms, ranked */
export function rankQuick(o: OpampState, rows: OpPart[], k: PickFilter): Ranked[] {
  const span = o.vp - o.vn, out: Ranked[] = [], b = oaSolve(o, 'quick'), res = { r1: b.r1, rf: b.rf }, pess = pessimistic(rows, o.basis);
  for (const q of rows) {
    const f = q.fig;
    if (!(f.gbw >= k.gbwMin && f.slew >= k.srMin && (!num(f.iq) || f.iq <= k.iqMax) && k.vend[vendorOf(q)] !== false)) continue;
    const vs = num(f.vs) ? f.vs : 5, sw = Math.max(vs - f.vout_max, f.vout_min + vs);
    if (num(sw) && sw > k.swMax) continue;
    if (k.hideOver && q.rating?.vsmax && q.rating.vsmax < span) continue;
    const x = runPart(o, q, 'quick', res, pess);
    if (k.intype !== 'any' && (x.pf.v.intype ?? o.intype) !== k.intype) continue;
    if (k.hideFail && x.fail) continue;
    out.push(x);
  }
  return out.sort(rankOrder);
}
/** the leading rows again with the nodal analysis (phase margin with the load, noise, flatness), re-ranked */
export function rankLight(o: OpampState, quick: Ranked[], n: number, sel: string | null, rows?: OpPart[]): Ranked[] {
  const top = quick.slice(0, n), s = sel ? quick.find(x => x.q.id === sel) : undefined;
  if (s && !top.includes(s)) top.push(s);
  const k = o.pick, b = oaSolve(o, 'quick'), res = { r1: b.r1, rf: b.rf }, pess = rows ? pessimistic(rows, o.basis) : undefined;
  return top.map(x => runPart(o, x.q, 'light', res, pess)).filter(x => !(k.hideFail && x.fail)).sort(rankOrder);
}
