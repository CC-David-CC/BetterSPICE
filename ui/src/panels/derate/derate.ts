// The derating and smoke result as the backend returns it (bspice derate / get_derating / the engine's stress::derate),
// sorted and counted for the Derating tab and the report section. Pure functions, no UI.
import { eng } from '../../engine/format';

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

/** "0.25 W" with the unit; a dash with no figure. */
export function fig(v: number | null, unit: string | null): string {
  return v == null ? '–' : eng(v, unit ?? '');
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

/** The next standard rating up for the part's figure, for the "Use ..." hint on a SMOKE or DERATE row. */
const POWER = [0.0625, 0.1, 0.125, 0.25, 0.333, 0.5, 0.75, 1, 2, 3, 5, 10];
const VOLT = [4, 6.3, 10, 16, 25, 35, 50, 63, 100, 160, 200, 250, 400, 450, 630, 1000];
export function nextRating(row: DerateRow, limit: number): number | null {
  if (row.value == null || row.unit == null) return null;
  const need = Math.abs(row.value) / (limit / 100);
  const list = row.unit === 'W' ? POWER : row.unit === 'V' ? VOLT : null;
  if (!list) return null;
  return list.find(x => x >= need) ?? null;
}

/** One short line per part over the limit, the heaviest first: "0.25 W on a 0.125 W part. Use 0.5 W." */
export function smokeList(r: DerateResult, n = 3): { part: string; text: string }[] {
  return ratedRows(r).filter(x => x.state !== 'PASS').slice(0, n).map(x => {
    const nx = nextRating(x, r.limit);
    const base = `${fig(x.value, x.unit)} on a ${fig(x.rating, x.unit)} part.`;
    return { part: x.part, text: nx != null ? `${base} Use ${fig(nx, x.unit)}.` : base };
  });
}

/** Which stresses the setup shows (Power, Voltage, Current: on or off). */
export interface DerateShow { power: boolean; voltage: boolean; current: boolean }
export const SHOW_ALL: DerateShow = { power: true, voltage: true, current: true };

/** The rated rows of the stresses switched on, heaviest first. */
export function shownRows(r: DerateResult, show: DerateShow = SHOW_ALL): DerateRow[] {
  return ratedRows(r).filter(x => (x.unit === 'W' ? show.power : x.unit === 'V' ? show.voltage : x.unit === 'A' ? show.current : true));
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

/** When the worst figure happened: "at 12.3 ms", "steady" for the operating point. */
export function whenText(r: DerateResult, x: DerateRow): string {
  if (x.time == null) return '–';
  return r.analysis.tran ? 'at ' + eng(x.time, 's') : 'steady';
}

/** "Rated" stress name with a capital: "Power", "Working voltage". */
export function stressName(x: DerateRow): string {
  const w = x.what ?? '';
  return w ? w[0].toUpperCase() + w.slice(1) : '–';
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
