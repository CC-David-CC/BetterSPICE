// Time window maths of the logic analyser, the same rules as the live scope: wheel zoom about the pointer, drag pan,
// follow the newest sample while the window sits at the live end, Fit, and a scrub track over the whole recording.
// Also the search over decoded frames and the CSV export. Pure functions (no DOM, no signals).
import type { Ann } from './decoders';
import { annText } from './decoders';

export interface Win { span: number; end: number }
/** The held window state: span null = automatic, end null = following the live time. */
export interface ViewState { span: number | null; end: number | null }

/** Within this fraction of the span of the live end, a window counts as following the newest sample. */
export const LIVE_SNAP = 0.02;

/** Wheel zoom about the time under the pointer; f < 1 zooms in. A window zoomed in at the live end keeps following. */
export function zoomAbout(v: { span: number; end: number }, t: number, f: number, now: number, wasLive: boolean): ViewState {
  const span = Math.max(1e-15, v.span * f);
  const end = t + (v.end - t) * (span / v.span);
  return { span, end: wasLive && f < 1 && Math.abs(end - now) < v.span * LIVE_SNAP ? null : end };
}

/** Pan by a fraction of the span (positive = later). Reaching the live end goes back to following it. */
export function panWindow(v: { span: number; end: number }, frac: number, now: number): ViewState {
  const end = v.end + frac * v.span;
  return end >= now - v.span * LIVE_SNAP ? { span: v.span, end: null } : { span: v.span, end };
}

/** Drag pan: the window as it was at the start of the drag, moved by dx pixels of a plot `width` pixels wide. */
export function dragWindow(start: { span: number; end: number }, dx: number, width: number, now: number): ViewState {
  return panWindow({ span: start.span, end: start.end - (dx / Math.max(1, width)) * start.span }, 0, now);
}

/** Keep a window inside the recording: the end never passes the live time, and the start not before the first sample
 *  (when the window is shorter than the recording). */
export function clampEnd(end: number, span: number, first: number, now: number): number {
  const lo = Number.isFinite(first) ? first + Math.min(span, now - first) : -Infinity;
  return Math.max(lo, Math.min(now, end));
}

/** Fit: the whole recording while paused, the automatic live window while running. */
export function fitView(running: boolean, first: number, now: number): ViewState {
  if (running || !Number.isFinite(first) || !(now > first)) return { span: null, end: null };
  return { span: now - first, end: null };
}

/** Centre the window on time t (a scrub): the span stays; the end stops at the live time. */
export function centreOn(span: number, t: number, first: number, now: number): ViewState {
  const end = clampEnd(t + span / 2, span, first, now);
  return end >= now - span * LIVE_SNAP ? { span, end: null } : { span, end };
}

/** Two cursors for the toolbar button: A and B at a third and two thirds of the window. */
export function defaultCursors(start: number, end: number): { a: number; b: number } {
  const w = end - start;
  return { a: start + w / 3, b: start + (2 * w) / 3 };
}

/** The cursor (a or b) within `tol` seconds of t, or null: the nearer one wins. */
export function cursorNear(cur: { a: number | null; b: number | null }, t: number, tol: number): 'a' | 'b' | null {
  const da = cur.a === null ? Infinity : Math.abs(cur.a - t), db = cur.b === null ? Infinity : Math.abs(cur.b - t);
  if (Math.min(da, db) > tol) return null;
  return da <= db ? 'a' : 'b';
}

/* ------------------------------------------------------------ search over decoded frames */
/** Text of a frame as the user sees it, plus the forms a search can use (hex, decimal, the character). */
export function annHaystack(a: Ann, fmt: 'hex' | 'dec' | 'bin' | 'ascii'): string {
  const parts = [annText(a, fmt), a.track, a.kind, a.err ?? ''];
  if (a.value !== undefined) {
    parts.push(String(a.value), '0x' + a.value.toString(16), a.value.toString(2));
    if (a.value >= 0x20 && a.value < 0x7f) parts.push(String.fromCharCode(a.value));
  }
  return parts.join(' ').toLowerCase();
}

/** Frames matching a query: a number (5, 0x1F, b101), or text found in the label, kind, track or error. */
export function searchAnns(anns: Ann[], query: string, fmt: 'hex' | 'dec' | 'bin' | 'ascii'): Ann[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  let num: number | null = null;
  if (/^0x[0-9a-f]+$/.test(q)) num = parseInt(q.slice(2), 16);
  else if (/^b[01]+$/.test(q)) num = parseInt(q.slice(1), 2);
  else if (/^\d+$/.test(q)) num = Number(q);
  return anns.filter(a => (num !== null && a.value === num) || annHaystack(a, fmt).includes(q)).sort((x, y) => x.t0 - y.t0);
}

/** The next match after (dir 1) or before (dir -1) time t, wrapping round; -1 when there is none. */
export function nextMatch(times: number[], t: number, dir: 1 | -1): number {
  if (!times.length) return -1;
  if (dir > 0) { const k = times.findIndex(x => x > t + 1e-15); return k < 0 ? 0 : k; }
  for (let k = times.length - 1; k >= 0; k--) if (times[k] < t - 1e-15) return k;
  return times.length - 1;
}

/* ------------------------------------------------------------ export */
const q = (s: string) => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

/** CSV of the decoded frames: start, end, track, kind, text, error. Times in seconds. */
export function annsCsv(anns: Ann[], fmt: 'hex' | 'dec' | 'bin' | 'ascii'): string {
  const rows = ['start_s,end_s,track,kind,value,error'];
  for (const a of [...anns].sort((x, y) => x.t0 - y.t0 || x.t1 - y.t1)) rows.push([a.t0.toPrecision(9), a.t1.toPrecision(9), q(a.track), a.kind, q(annText(a, fmt)), q(a.err ?? '')].join(','));
  return rows.join('\n') + '\n';
}

/** CSV of channel edges: time then the value each channel takes at that time (empty before its first sample). */
export function edgesCsv(chans: { name: string; t: ArrayLike<number>; v: ArrayLike<number>; base: number }[]): string {
  const times = [...new Set(chans.flatMap(c => Array.from(c.t as ArrayLike<number>, Number)))].sort((a, b) => a - b);
  const idx = chans.map(() => 0), cur = chans.map(c => c.base);
  const out = ['time_s,' + chans.map(c => q(c.name)).join(',')];
  const show = (x: number) => (Number.isNaN(x) ? 'X' : String(x));
  out.push('start,' + chans.map(c => show(c.base)).join(','));
  for (const t of times) {
    chans.forEach((c, k) => { while (idx[k] < c.t.length && Number(c.t[idx[k]]) <= t) { cur[k] = Number(c.v[idx[k]]); idx[k]++; } });
    out.push(t.toPrecision(9) + ',' + cur.map(show).join(','));
  }
  return out.join('\n') + '\n';
}

/** A held window kept inside the recording: not before its first sample, and at the live end it follows again. */
export function constrain(v: ViewState, first: number, now: number): ViewState {
  if (v.end === null || v.span === null) return v;
  const end = clampEnd(v.end, v.span, first, now);
  return end >= now - v.span * LIVE_SNAP ? { span: v.span, end: null } : { span: v.span, end };
}
