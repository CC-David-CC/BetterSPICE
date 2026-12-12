// Failure estimate (FMEA): the engine's report JSON (bs_engine::fmea::report_json, the `bspice app fmea --json` and MCP
// fmea answer) read into what the Failure estimate views show: the FMEA table rows, the filters, the cascade chain of a
// row, and the mission estimate with its interval. Pure functions, no DOM.

export interface FmeaMeasureJson {
  name: string; kind: string; unit: string;
  nominal: number | null; value: number | null;
  min: number | null; max: number | null;
  pass: boolean | null;
}
export interface FmeaCascadeJson { step: number; part: string; kind: string; rating: string; value: number; ratingValue: number; pct: number; mode: string }
export interface FmeaRowJson {
  part: string; kind: string; mode: string; pins: string[];
  share: number; rateFit: number; source: string;
  severity: number | null;
  measurements: FmeaMeasureJson[];
  warnings: string[]; diagnostic: string | null;
  cascade: FmeaCascadeJson[]; cascadeNote?: string | null;
}
export interface FmeaProbabilityJson {
  /** the engine writes null for a number that is not finite */
  missionHours: number; lambdaFit: number | null; pFail: number;
  /** each part at the mission temperature: its own Arrhenius factor */
  part?: { part: string; accelerationFactor: number | null }[];
  temperature?: number; rateSpread?: number; lambdaFitLow?: number; lambdaFitHigh?: number;
  importance: { part: string; rank: number; birnbaum: number; rateShare: number }[];
  noRate: string[];
}
import { RATING_KEYS } from '../../editor/rating';
import type { BscDoc, BscPart } from '../../engine/types';

/** The engine document with the rating notes of `from`'s parts put back by id: what the failure estimate's cascades and
 *  its "no rating" list read (the live engine and the SPICE export never see them). */
export function withRatings(d: BscDoc, from: BscDoc): BscDoc {
  const by = new Map(from.parts.filter(p => RATING_KEYS.some(k => k in p)).map(p => [p.id, p]));
  if (!by.size) return d;
  return { ...d, parts: d.parts.map(p => { const q = by.get(p.id); return q ? { ...p, ...Object.fromEntries(RATING_KEYS.filter(k => k in q).map(k => [k, (q as unknown as Record<string, unknown>)[k]])) } as BscPart : p; }) };
}

export interface FmeaReportJson {
  faultsPlanned: number; faultsRun: number; cascadeRuns: number; maxDepth: number;
  partsTotal: number; partsWithData: number;
  noFailureData: string[]; noRating: string[];
  summary: { severity: Record<string, number>; unsupported: number; failedRuns: number };
  nominal: { name: string; value: number | null; unit: string }[];
  rows: FmeaRowJson[];
  probability?: FmeaProbabilityJson;
}

/** The Failure tab's fields read from the saved `sim.failure` block, the block the report and `bspice app fmea` read:
 *  analysis, missionHours, temperature, maxDepth and rateSpread. Keys it does not set are left out. */
export function failFromSaved(s: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const num = (k: string) => (typeof s[k] === 'number' && isFinite(s[k] as number) ? (s[k] as number) : undefined);
  const a = typeof s.analysis === 'string' ? s.analysis.toLowerCase() : '';
  if (a === 'op' || a === 'tran' || a === 'transient') out.base = a === 'op' ? 'op' : 'tran';
  const h = num('missionHours'), hours = s.missionUnit === 'hours';
  if (hours) out.yunit = 'hours';
  if (h !== undefined) out.years = String(+(hours ? h : h / 8760).toPrecision(6));
  const t = num('temperature');
  if (t !== undefined) out.temp = String(t);
  const d = num('maxDepth');
  if (d !== undefined) out.cascades = d > 0 ? 'on' : 'off';
  const sp = num('rateSpread');
  if (sp !== undefined) out.spread = String(sp);
  const fa = num('failsAt');
  if (fa !== undefined) out.failsAt = String(fa);
  if (typeof s.property === 'string') out.prop = s.property;
  return out;
}

/** The saved `sim.failure` block from the tab's fields, over the block already there (its structure and other keys
 *  are kept). Years are saved as missionHours. Cascades off is maxDepth 0, on keeps a saved depth. */
export function failToSaved(p: Record<string, string | undefined>, prev: Record<string, unknown>, parse: (s: string) => number): Record<string, unknown> {
  const out: Record<string, unknown> = { ...prev };
  const val = (k: string) => { const v = (p[k] ?? '').trim(); const x = parse(v); return v && isFinite(x) ? x : undefined; };
  out.analysis = p.base === 'tran' ? 'tran' : 'op';
  const y = val('years');
  if (y !== undefined) out.missionHours = +(p.yunit === 'hours' ? y : y * 8760).toPrecision(12); else delete out.missionHours;
  if (p.yunit === 'hours') out.missionUnit = 'hours'; else delete out.missionUnit;
  const t = val('temp');
  if (t !== undefined) out.temperature = t; else delete out.temperature;
  if (p.cascades === 'off') out.maxDepth = 0;
  else if (!(typeof prev.maxDepth === 'number' && prev.maxDepth > 0)) delete out.maxDepth;
  const sp = val('spread');
  if (sp !== undefined) out.rateSpread = sp; else delete out.rateSpread;
  const fa = val('failsAt');
  if (fa !== undefined && fa !== 1) out.failsAt = fa; else delete out.failsAt;
  if (p.prop) out.property = p.prop; else delete out.property;
  return out;
}

/** Severity names, as the approved FMEA table shows them (3 is the destructive cascade, 4 a run that could not be judged). */
export const SEV_NAME = ['No effect', 'Degraded', 'Fails spec', 'Destructive', 'Not judged'];
export function sevName(s: number | null): string {
  return s == null ? 'Does not apply' : SEV_NAME[s] ?? 'Not judged';
}

/** The row's rate in FIT: the part's rate times the mode's share. */
export const rowFit = (r: FmeaRowJson): number => r.rateFit * r.share;

/** The row's rate as the table shows it: null for a part with failure modes but no rate (the engine orders it by a
 *  stand-in 1 FIT and leaves it out of the estimate). */
export const tableFit = (rep: FmeaReportJson, r: FmeaRowJson): number | null => (rep.probability?.noRate?.includes(r.part) ? null : rowFit(r));

/** The row's rate over the mission, as the engine counts it: the reference rate times the part's own Arrhenius factor,
 *  0 for a part with no rate. Without per-part factors in the report, the factor of the whole circuit. */
function missionFit(rep: FmeaReportJson): (r: FmeaRowJson) => number {
  const p = rep.probability;
  const noRate = new Set(p?.noRate ?? []);
  const af = new Map((p?.part ?? []).map(x => [x.part, x.accelerationFactor ?? 1] as [string, number]));
  const counted = rep.rows.filter(r => (r.severity === 2 || r.severity === 3) && !noRate.has(r.part));
  const raw = counted.reduce((a, r) => a + rowFit(r), 0);
  const whole = !af.size && p?.lambdaFit != null && raw > 0 ? p.lambdaFit / raw : 1;
  return r => (noRate.has(r.part) ? 0 : rowFit(r) * (af.get(r.part) ?? whole));
}

/** The mode as the table reads it: "open", "short", "drift low ×0.5", a pin mode with its pins. */
export function modeText(r: FmeaRowJson): string {
  const m = r.mode.replace(/_/g, ' ');
  return r.pins.length ? `${m} ${r.pins.join('-')}` : m;
}

export type FailSort = 'part' | 'rate' | 'severity';
export interface FailFilter { part: string; severity: string; sort: FailSort }
export const NO_FILTER: FailFilter = { part: '', severity: '', sort: 'part' };

/** The rows a filter keeps, in the chosen order (part order is the report's own order). */
export function filterRows(rows: FmeaRowJson[], f: FailFilter): FmeaRowJson[] {
  const keep = rows.filter(r => (!f.part || r.part === f.part) && (!f.severity || String(r.severity ?? '') === f.severity));
  if (f.sort === 'rate') return [...keep].sort((a, b) => rowFit(b) - rowFit(a));
  if (f.sort === 'severity') return [...keep].sort((a, b) => (b.severity ?? -1) - (a.severity ?? -1));
  return keep;
}

/** The count line over the table: modes, how many fail the spec (severity 2 and up), how many cascade. */
export function countLine(rows: FmeaRowJson[]): string {
  const fail = rows.filter(r => r.severity != null && r.severity >= 2 && r.severity <= 3).length;
  const cas = rows.filter(r => r.cascade.length).length;
  return `${rows.length} modes · ${fail} fail the spec · ${cas} ${cas === 1 ? 'cascade' : 'cascades'}`;
}

/** The parts in report order, once each (the Part filter). */
export const partsOf = (rows: FmeaRowJson[]): string[] => [...new Set(rows.map(r => r.part))];

/** Percent text with enough digits for a small chance: 12.3, 0.45, 0.012. */
export function pctText(p: number): string {
  const x = p * 100;
  return x >= 1 ? x.toFixed(1) : x >= 0.1 ? x.toFixed(2) : x.toFixed(3);
}
/** "1 in 2 300" for a chance. */
export function oneIn(p: number): string {
  return p > 0 ? Math.round(1 / p).toLocaleString('en-US').replace(/,/g, ' ') : '–';
}
const pOf = (lam: number, hours: number) => 1 - Math.exp(-lam * 1e-9 * hours);

/** The Whole circuit line: "0.45 % · 51.2 FIT", a dash for a figure the engine could not give. */
export function wholeText(est: { p: number | null; lambda: number | null } | null): string {
  if (!est || est.p == null || !isFinite(est.p)) return '–';
  return est.lambda != null && isFinite(est.lambda) ? `${pctText(est.p)} % · ${est.lambda.toFixed(1)} FIT` : `${pctText(est.p)} %`;
}

/** The mission estimate: chance, interval from the rate spread, the drivers (counted rows by rate). Null without a
 *  mission time in the report. */
export function estimate(rep: FmeaReportJson) {
  const p = rep.probability;
  if (!p) return null;
  const fit = missionFit(rep);
  const counted = rep.rows.filter(r => (r.severity === 2 || r.severity === 3) && fit(r) > 0);
  const lam = counted.reduce((a, r) => a + fit(r), 0) || 1;
  const top = [...counted].sort((a, b) => fit(b) - fit(a)).map(r => ({ row: r, fit: fit(r), share: fit(r) / lam }));
  const lo = p.lambdaFitLow != null ? pOf(p.lambdaFitLow, p.missionHours) : null;
  const hi = p.lambdaFitHigh != null ? pOf(p.lambdaFitHigh, p.missionHours) : null;
  return { p: p.pFail, lo, hi, hours: p.missionHours, years: p.missionHours / 8760, lambda: p.lambdaFit, top, temperature: p.temperature, spread: p.rateSpread };
}

/** The estimate per measurement (one card each, as approved): the rows that take it out of its limits (or destroy a
 *  part), their rates scaled by the report's own temperature factor, the chance over the mission and the interval. */
export function estimatesByMeasure(rep: FmeaReportJson) {
  const p = rep.probability;
  if (!p) return [];
  const fit = missionFit(rep);
  const counted = rep.rows.filter(r => (r.severity === 2 || r.severity === 3) && fit(r) > 0);
  const sp = p.rateSpread ?? 1;
  return rep.nominal.map(m => {
    const rows = counted.filter(r => r.severity === 3 || r.measurements.some(x => x.name === m.name && x.pass === false));
    const lam = rows.reduce((a, r) => a + fit(r), 0);
    const top = [...rows].sort((a, b) => fit(b) - fit(a)).map(r => ({ row: r, fit: fit(r), share: lam ? fit(r) / lam : 0 }));
    const lim = rep.rows.flatMap(r => r.measurements).find(x => x.name === m.name);
    return { name: m.name, unit: m.unit, nominal: m.value, min: lim?.min ?? null, max: lim?.max ?? null, lambda: lam, p: pOf(lam, p.missionHours), lo: sp > 1 ? pOf(lam / sp, p.missionHours) : null, hi: sp > 1 ? pOf(lam * sp, p.missionHours) : null, top };
  });
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csvNum = (v: number | null | undefined) => (v != null && isFinite(v) ? String(+v.toPrecision(6)) : '');

/** The FMEA table as plain CSV: one line per part and mode, a value and a pass/fail column per measurement (units in
 *  the header), severity, the cascade chain and why a row has no result. */
export function fmeaCsv(rep: FmeaReportJson): string {
  const ms = rep.nominal;
  const head = ['part', 'mode', 'pins', 'share', 'FIT', ...ms.flatMap(m => [`${m.name} (${m.unit})`, `${m.name} pass`]), 'severity', 'cascade', 'note'];
  const lines = rep.rows.map(r => [
    r.part, r.mode, r.pins.join(' '), csvNum(r.share), csvNum(tableFit(rep, r)),
    ...ms.flatMap(m => { const x = r.measurements.find(q => q.name === m.name); return [csvNum(x?.value), x?.pass == null ? '' : x.pass ? 'pass' : 'fail']; }),
    sevName(r.severity), r.cascade.map(s => `${s.part} ${s.mode}`).join('; '), r.diagnostic ?? r.cascadeNote ?? '',
  ].map(v => csvCell(String(v))).join(','));
  return [head.map(csvCell).join(','), ...lines].join('\n') + '\n';
}

/** One measurement cell: the faulted value with its unit and pass/fail (null: no limits, not judged). */
export function measureCell(m: FmeaMeasureJson | undefined, eng: (v: number, u: string) => string): { text: string; pass: boolean | null } {
  if (!m || m.value == null) return { text: '–', pass: m?.pass ?? null };
  return { text: eng(m.value, m.unit), pass: m.pass };
}

/** The cascade chain of a row as steps: the first fault, then each destroyed part with the stress against its rating. */
export function chainOf(r: FmeaRowJson, eng: (v: number, u: string) => string) {
  const unit = (rating: string) => (/^(p|prated|pmax)/i.test(rating) ? 'W' : /^i/i.test(rating) ? 'A' : 'V');
  const first = { part: r.part, what: r.mode === 'short' ? 'Shorted (0 Ω)' : r.mode === 'open' ? 'Open' : modeText(r), stress: '', failed: true };
  const steps = r.cascade.map(s => ({
    part: s.part,
    what: `Over ${unit(s.rating) === 'W' ? 'power' : unit(s.rating) === 'A' ? 'current' : 'voltage'}, ${s.mode === 'open' ? 'opens' : 'shorts'}`,
    stress: `${eng(s.value, unit(s.rating))} of ${eng(s.ratingValue, unit(s.rating))} · ${(s.pct / 100).toFixed(s.pct >= 1000 ? 0 : 1)} ×`,
    failed: true,
  }));
  return [first, ...steps];
}
