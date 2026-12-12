// The derating and smoke result as the backend returns it (bspice derate / get_derating / the engine's stress::derate),
// sorted and counted for the Derating tab and the report section. Pure functions, no UI.
import { eng } from '../../engine/format';
import { withRatings } from '../analysis/failure';
import type { BscDoc } from '../../engine/types';

export type DerateState = 'PASS' | 'DERATE' | 'SMOKE' | 'NO_RATING' | 'NOT_CHECKED';

export interface DerateRow {
  part: string;
  kind: string;
  key: string;
  what: string | null;
  unit: string | null;
  value: number | null;
  rating: number | null;
  percent: number | null;
  time: number | null;
  rms: number | null;
  avg: number | null;
  avgPercent: number | null;
  statistic: string | null;
  state: DerateState;
  note?: string;
}

export interface DerateSummary { parts: number; rated: number; pass: number; derate: number; smoke: number; noRating: number; notChecked: number }

export interface DerateResult {
  file: string;
  limit: number;
  analysis: { op: boolean; tran: { stop: number; maxStep: number; start?: number } | null };
  summary: DerateSummary;
  rows: DerateRow[];
  note?: string;
  /** the temperature around the parts the run used (°C), when the setup set one */
  temp?: number | null;
}

const ORDER: Record<DerateState, number> = { SMOKE: 0, DERATE: 1, PASS: 2, NOT_CHECKED: 3, NO_RATING: 4 };

/** Rated rows, the heaviest first (percent of rating, then part name). */
export function ratedRows(r: DerateResult): DerateRow[] {
  return r.rows
    .filter(x => x.percent != null && (x.state === 'PASS' || x.state === 'DERATE' || x.state === 'SMOKE'))
    .sort((a, b) => (b.percent! - a.percent!) || a.part.localeCompare(b.part));
}

/** Rows with no rating or not checked, listed below the rated ones and never dropped. */
export function unratedRows(r: DerateResult): DerateRow[] {
  return r.rows.filter(x => x.state === 'NO_RATING' || x.state === 'NOT_CHECKED').sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.part.localeCompare(b.part));
}

/** Count: beyond rating (SMOKE), above the limit (DERATE), within (PASS). */
export function counts(r: DerateResult): { beyond: number; near: number; ok: number } {
  return { beyond: r.summary.smoke, near: r.summary.derate, ok: r.summary.pass };
}

/** "0.250 W", "44.8 mW", "14.3 mA", "1.00 A", "10.0 V"; a dash with no figure. */
export function fig(v: number | null, unit: string | null): string {
  if (v == null || !isFinite(v)) return '–';
  const d = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2));
  const a = Math.abs(v);
  if (unit === '°C') return v.toFixed(0) + ' °C';
  if (unit === 'W') return a < 0.1 ? eng(v, 'W') : a < 1 ? v.toFixed(3) + ' W' : d(v) + ' W';
  if (unit === 'A') return a >= 1 ? d(v) + ' A' : a >= 1e-3 ? d(v * 1e3) + ' mA' : eng(v, 'A');
  if (unit === 'V') return a >= 1 ? d(v) + ' V' : a >= 0.01 ? v.toFixed(2) + ' V' : eng(v, 'V');
  return eng(v, unit ?? '');
}

/** "112 %" (one decimal under 10 %). */
export function pct(p: number | null): string {
  if (p == null || !isFinite(p)) return '–';
  return (Math.abs(p) < 10 ? p.toFixed(1) : p.toFixed(0)) + ' %';
}

/** Bar width in percent of the track: the track ends at 120 % of the rating so a part over it still shows. */
export const TRACK = 120;
export function barWidth(p: number | null): number {
  if (p == null || !isFinite(p) || p <= 0) return 0;
  return Math.min(100, (p / TRACK) * 100);
}

/** The next standard rating up for the part's figure, for the "Use ..." hint on a SMOKE or DERATE row. The same
 *  lists as the report's Derating and smoke section (bs-verify report_sec.rs next_rating). */
const POWER = [0.063, 0.1, 0.125, 0.25, 0.5, 1, 2, 3, 5, 10];
const VOLT = [4, 6.3, 10, 16, 25, 35, 50, 63, 100, 160, 200, 250, 400, 450, 630, 1000];
const AMP = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 1.5, 2, 3, 5, 10, 20];
export function nextRating(row: DerateRow, limit: number): number | null {
  if (row.value == null || row.unit == null) return null;
  const need = Math.abs(row.value) / (limit / 100);
  const list = row.unit === 'W' ? POWER : row.unit === 'V' ? VOLT : row.unit === 'A' ? AMP : null;
  if (!list) return null;
  return list.find(x => x >= need * (1 - 1e-9)) ?? null;
}

/** A figure without trailing zeros: "0.25 W", "10 V", "1.81 A". */
const short = (v: number | null, unit: string | null) => (unit === 'W' && v != null && Math.abs(v) >= 1e-3 && Math.abs(v) < 0.1 ? `${v.toFixed(3)} W` : fig(v, unit)).replace(/(\.\d*?)0+(?= )/, '$1').replace(/\.(?= )/, '');

/** One short line per row over the limit, the heaviest first: "0.25 W on a 0.125 W part. Use 0.5 W." */
export function smokeList(r: DerateResult, n = 3, rows: (DerateRow & { label?: string })[] = ratedRows(r)): { part: string; text: string }[] {
  return rows.filter(x => x.state !== 'PASS').slice(0, n).map(x => {
    const nx = nextRating(x, r.limit);
    if (x.unit === '°C') return { part: x.label ?? x.part, text: `${short(x.value, x.unit)} on a ${short(x.rating, x.unit)} part. Lower its power or thermal resistance.` };
    const base = `${short(x.value, x.unit)} on a ${short(x.rating, x.unit)} part.`;
    return { part: x.label ?? x.part, text: nx != null ? `${base} Use ${short(nx, x.unit)}.` : base };
  });
}

/** Rows by state: beyond the rating, above the limit, within. */
export function rowCounts(rows: DerateRow[]): { beyond: number; near: number; ok: number } {
  return { beyond: rows.filter(x => x.state === 'SMOKE').length, near: rows.filter(x => x.state === 'DERATE').length, ok: rows.filter(x => x.state === 'PASS').length };
}

/** Which stresses the setup shows (Power, Voltage, Current: on or off). */
export interface DerateShow { power: boolean; voltage: boolean; current: boolean; temperature?: boolean }
export const SHOW_ALL: DerateShow = { power: true, voltage: true, current: true, temperature: true };

/** The rated rows of the stresses switched on, heaviest first. */
export function shownRows(r: DerateResult, show: DerateShow = SHOW_ALL): DerateRow[] {
  return ratedRows(r).filter(x => (x.unit === 'W' ? show.power : x.unit === 'V' ? show.voltage : x.unit === 'A' ? show.current : x.unit === '°C' ? show.temperature !== false : true));
}

/** Parts by their worst shown row: beyond the rating, above the limit, within. */
export function partCounts(rows: DerateRow[]): { beyond: number; near: number; ok: number } {
  const worst = new Map<string, DerateState>();
  for (const x of rows) {
    const w = worst.get(x.part);
    if (!w || ORDER[x.state] < ORDER[w]) worst.set(x.part, x.state);
  }
  const c = { beyond: 0, near: 0, ok: 0 };
  for (const s of worst.values()) { if (s === 'SMOKE') c.beyond++; else if (s === 'DERATE') c.near++; else c.ok++; }
  return c;
}

/** How far the worst figure is over the rating: "+0.125 W", or a dash within it. */
export function overBy(x: DerateRow): string {
  if (x.value == null || x.rating == null || Math.abs(x.value) <= x.rating) return '–';
  return '+' + fig(Math.abs(x.value) - x.rating, x.unit);
}

/** The temperature around the parts a Temperature row was read at: Tj = Ta + P x Rth and percent = (Tj - Ta) / (Tj max -
 *  Ta) give Ta back. Null with no such row. */
export function ambientOf(rows: DerateRow[]): number | null {
  const x = rows.find(y => y.unit === '°C' && y.value != null && y.rating != null && y.percent != null && Math.abs(y.percent - 100) > 1e-6);
  if (!x) return null;
  const f = x.percent! / 100;
  return Math.round(((x.value! - f * x.rating!) / (1 - f)) * 10) / 10;
}

/** When the worst figure happened: "steady" when the run's average is within 5 % of it (or at the operating point),
 *  else "at 12.3 ms". */
export function whenText(r: DerateResult, x: DerateRow): string {
  if (x.time == null) return '–';
  // the junction temperature is read from the average power, at the temperature around the part
  if (x.unit === '°C') { const ta = r.temp ?? ambientOf(r.rows); return ta != null ? `steady, ${ta} °C around it` : 'steady'; }
  if (!r.analysis.tran) return 'steady';
  if (x.avg != null && x.value != null && Math.abs(x.value) > 0 && Math.abs(x.avg) >= 0.95 * Math.abs(x.value)) return 'steady';
  return 'at ' + eng(x.time, 's');
}

/** The stress in a word or two: "Power", "Voltage", "Current", "Reverse voltage". */
const STRESS: Record<string, string> = { 'working voltage': 'Voltage', 'maximum voltage': 'Voltage', 'rated current': 'Current', 'forward current': 'Current', 'maximum current': 'Current' };
export function stressName(x: DerateRow): string {
  const w = x.what ?? '';
  return STRESS[w] ?? (w ? w[0].toUpperCase() + w.slice(1) : '–');
}

/** A part of the circuit as the grouping reads it. */
export interface DeratePart { id: string; type: string; p?: Record<string, unknown>; model?: string }

/** Rows of identical parts (same type, values and model) under the same stress and rating, as one row of the worst
 *  figure named "D1 to D4". `parts` absent: no grouping. */
export function groupedRows(rows: DerateRow[], parts?: DeratePart[]): (DerateRow & { label: string })[] {
  if (!parts) return rows.map(x => ({ ...x, label: x.part }));
  const byId = new Map(parts.map(p => [p.id, p]));
  const sig = (x: DerateRow) => { const p = byId.get(x.part); return p ? `${p.type}|${p.model ?? ''}|${JSON.stringify(p.p ?? {})}|${x.key}|${x.rating}|${x.unit}` : `|${x.part}|${x.key}`; };
  const groups = new Map<string, DerateRow[]>();
  for (const x of rows) { const k = sig(x); groups.set(k, [...(groups.get(k) ?? []), x]); }
  const out: (DerateRow & { label: string })[] = [];
  for (const g of groups.values()) {
    const worst = g.reduce((a, b) => ((b.percent ?? -1) > (a.percent ?? -1) ? b : a));
    out.push({ ...worst, label: g.length > 1 ? partRange(g.map(x => x.part)) : worst.part });
  }
  return out.sort((a, b) => (b.percent! - a.percent!) || a.label.localeCompare(b.label));
}

/** "D1 to D4" for a run of numbered names with one prefix, else "D1, D3". */
export function partRange(ids: string[]): string {
  const m = ids.map(id => /^(.*?)(\d+)$/.exec(id));
  if (m.every(x => x && x[1] === m[0]![1])) {
    const n = m.map(x => Number(x![2])).sort((a, b) => a - b);
    if (n.every((v, i) => i === 0 || v === n[i - 1] + 1)) return `${m[0]![1]}${n[0]} to ${m[0]![1]}${n[n.length - 1]}`;
  }
  return [...ids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(', ');
}

const STATUS: Record<DerateState, string> = { SMOKE: 'Beyond', DERATE: 'Above', PASS: 'Within', NO_RATING: 'No rating', NOT_CHECKED: 'Not checked' };
/** The status word of a row: "Beyond", "Above 80 %", "Within". */
export function statusText(x: DerateRow, limit: number): string {
  return x.state === 'DERATE' ? `${STATUS.DERATE} ${limit} %` : STATUS[x.state];
}

/** The shown rows as CSV: part, stress, rating, worst, unit, time, percent of rating, status. */
export function derateCsv(r: DerateResult, show: DerateShow = SHOW_ALL): string {
  const q = (t: string) => (/[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t);
  const n = (v: number | null) => (v == null || !isFinite(v) ? '' : String(v));
  const lines = ['part,stress,rating,worst,unit,time_s,percent_of_rating,status'];
  for (const x of shownRows(r, show)) lines.push([q(x.part), q(x.what ?? ''), n(x.rating), n(x.value), x.unit ?? '', n(x.time), n(x.percent), statusText(x, r.limit)].join(','));
  return lines.join('\n') + '\n';
}

/** The document Analysis > Derating sends to the desktop: the engine document with the parts' ratings put back (the
 *  engine document leaves them out, and without them every part reads "no rating"), and the temperature around the
 *  parts when one is set. A flattened multi-sheet document keeps its ratings already. */
export function derateDoc(engineDoc: BscDoc, root: BscDoc, sheets: boolean, temp?: number): BscDoc {
  const rated = sheets ? engineDoc : withRatings(engineDoc, root);
  return temp === undefined ? rated : { ...rated, sim: { ...(rated.sim ?? {}), temp } };
}
