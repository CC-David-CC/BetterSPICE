// The pure side of the shared curve editor (CurveEditor.tsx): what a curve parameter is, reading a pasted datasheet table,
// writing it back as text, checking it and sampling it for the preview. No DOM, so the tests load it in node.
//
// A curve is stored on the part as an array of [x, y] pairs in SI units (`p[key] = [[0, 1], [5, 0.7], ...]`), sorted by x.
// The engine reads it with `curve(p, key)` and `Curve::at` (crates/bs-engine/src/devices/curve.rs), which interpolate the
// same way `evalCurve` does here (linear, or in log x / log y when the spec says so; held flat beyond the ends).
import { parseValue } from '@/editor/inline';

export type Pts = [number, number][];
export interface CurveAxis {
  /** short name shown over the column ("Voltage") */
  label: string;
  /** unit of the stored (SI) value ("V"); '' for a ratio */
  unit: string;
  /** shown = stored x scale: 100 with unit '%' shows a 0.7 factor as 70 % (a plain number typed in is read in the shown unit) */
  scale?: number;
  /** logarithmic axis: values must be above 0, the preview and the interpolation are in log */
  log?: boolean;
}
export interface CurveSpec {
  x: CurveAxis;
  y: CurveAxis;
  /** heading of the editor */
  title: string;
  /** one line under it: what the curve is and what the engine does with it */
  hint?: string;
  /** an example for the paste box */
  example?: string;
}

/** The points of a stored value; anything that is not a pair of finite numbers is dropped. */
export function curvePoints(raw: unknown): Pts {
  if (!Array.isArray(raw)) return [];
  return raw.map(q => (Array.isArray(q) ? [Number(q[0]), Number(q[1])] : [NaN, NaN]) as [number, number]).filter(q => isFinite(q[0]) && isFinite(q[1]));
}

const PRE: Record<number, string> = { 12: 'T', 9: 'G', 6: 'M', 3: 'k', 0: '', [-3]: 'm', [-6]: 'u', [-9]: 'n', [-12]: 'p', [-15]: 'f' };
/** Full precision with an SI prefix ("1.2345m"): a cell must show the stored number, or an edit would round the point. */
export function plainValue(x: number, unit = ''): string {
  if (!x || !isFinite(x)) return `${x}${unit}`;
  const e = Math.max(-15, Math.min(12, Math.floor(Math.log10(Math.abs(x)) / 3) * 3));
  return `${Number((x / 10 ** e).toPrecision(12))}${PRE[e]}${unit}`;
}

/** The text of a stored value in the shown unit ("70" for 0.7 with scale 100). */
export function shownText(stored: number, ax: CurveAxis): string {
  const s = ax.scale ?? 1;
  return s === 1 ? plainValue(stored, ax.unit) : String(Number((stored * s).toPrecision(12)));
}

/** One cell's text as a stored (SI) number; NaN when it is not a number (text after the number that is no unit is refused). */
export function readCell(text: string, ax: CurveAxis): number {
  let t = text.trim();
  const s = ax.scale ?? 1;
  // a percent sign is always a percent, whatever the column shows
  if (t.endsWith('%')) { const v = parseValue(t.slice(0, -1)); return v / 100; }
  if (s !== 1) { const v = parseValue(ax.unit && t.endsWith(ax.unit) ? t.slice(0, -ax.unit.length) : t); return v / s; }
  if (ax.unit && t.toLowerCase().endsWith(ax.unit.toLowerCase()) && !/^[-+]?[\d.]+[eE][-+]?\d+$/.test(t)) t = t.slice(0, -ax.unit.length);
  return parseValue(t);
}

/** Whether a stored point is acceptable on these axes (log axes need values above 0). */
export function pointProblem(q: [number, number], spec: CurveSpec): string | null {
  if (!isFinite(q[0]) || !isFinite(q[1])) return 'is not a number';
  if (spec.x.log && !(q[0] > 0)) return `${spec.x.label.toLowerCase()} must be above 0 on a log axis`;
  if (spec.y.log && !(q[1] > 0)) return `${spec.y.label.toLowerCase()} must be above 0 on a log axis`;
  return null;
}

/** A pasted table: one point per line, two columns separated by tabs, commas, semicolons or spaces (a spreadsheet or a
 *  datasheet table). A first line that is not numbers is a header and skipped; any other line that is not a point is
 *  reported and nothing is read (`bad`). Values may carry SI prefixes and the unit ("2.2k", "10mV", "70%"). */
export function parseCurveText(text: string, spec: CurveSpec): { pts: Pts; bad: string | null } {
  const pts: Pts = [];
  let bad: string | null = null;
  let firstData = true;
  const row = (f: string[], i: number, line: string) => {
    const x = readCell(f[0], spec.x), y = f.length === 2 ? readCell(f[1], spec.y) : NaN;
    if (isFinite(x) && isFinite(y)) {
      const why = pointProblem([x, y], spec);
      if (why) bad ??= `Line ${i + 1}: "${line.trim()}": ${why}. Nothing was changed.`;
      else pts.push([x, y]);
      firstData = false;
    } else if (firstData && pts.length === 0 && f.every(w => !isFinite(readCell(w, spec.x)))) {
      // a header such as "Vdc  C/C0": skipped (once, before the first number)
      firstData = false;
    } else bad ??= `Line ${i + 1}: "${line.trim()}" is not two numbers (${spec.x.label.toLowerCase()} and ${spec.y.label.toLowerCase()}). Nothing was changed.`;
  };
  text.split(/\r?\n/).forEach((line, i) => {
    // a line of "x y, x y, x y" (the examples under the editor) is several points; "x, y" is one
    if (!line.includes('\t') && line.includes(',')) {
      const chunks = line.split(',').map(c => c.trim().split(/\s+/).filter(Boolean)).filter(c => c.length);
      if (chunks.length > 1 && chunks.every(c => c.length === 2)) { chunks.forEach(c => row(c, i, line)); return; }
    }
    // a tab separates the columns of a spreadsheet or datasheet paste (a cell may hold "5 V"); else commas, semicolons or spaces
    const f = line.trim().split(line.includes('\t') ? /\s*[\t;,]\s*/ : /[;,\s]+/).filter(Boolean);
    if (!f.length) return;
    row(f, i, line);
  });
  return { pts: bad ? [] : sortPts(pts), bad };
}

/** x ascending; two points at one x keep the later one (a pasted table with a repeated row). */
export function sortPts(pts: Pts): Pts {
  const s = pts.map(q => [...q] as [number, number]).sort((a, b) => a[0] - b[0]);
  return s.filter((q, i) => i === s.length - 1 || s[i + 1][0] !== q[0]);
}

/** The text of a curve as "x  y" lines in the shown units (what Edit as text shows). */
export function curveText(pts: Pts, spec: CurveSpec): string {
  return pts.map(q => `${shownText(q[0], spec.x)}  ${shownText(q[1], spec.y)}`).join('\n');
}

/** The curve's value at x: the piecewise interpolation the engine uses (log axes interpolate in log), held flat beyond the ends. */
export function evalCurve(pts: Pts, x: number, spec: Pick<CurveSpec, 'x' | 'y'>): number {
  if (!pts.length) return NaN;
  if (x <= pts[0][0]) return pts[0][1];
  const n = pts.length;
  if (x >= pts[n - 1][0]) return pts[n - 1][1];
  let k = 1;
  while (pts[k][0] < x) k++;
  const [x0, y0] = pts[k - 1], [x1, y1] = pts[k];
  const t = spec.x.log ? Math.log(x / x0) / Math.log(x1 / x0) : (x - x0) / (x1 - x0);
  return spec.y.log ? Math.exp(Math.log(y0) + t * (Math.log(y1) - Math.log(y0))) : y0 + t * (y1 - y0);
}

/** Plot geometry for the preview: axis ranges (with a margin on linear axes, whole decades on log ones), tick values and
 *  a mapping to pixels. */
export interface PlotBox { x0: number; x1: number; y0: number; y1: number; xt: number[]; yt: number[] }
function range(vals: number[], log: boolean): [number, number, number[]] {
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (log) {
    const a = Math.floor(Math.log10(lo)), b = Math.max(Math.ceil(Math.log10(hi)), a + 1);
    const t: number[] = []; for (let e = a; e <= b; e++) t.push(10 ** e);
    return [10 ** a, 10 ** b, t];
  }
  if (lo === hi) { lo -= Math.abs(lo) * 0.5 || 0.5; hi += Math.abs(hi) * 0.5 || 0.5; }
  const span = hi - lo, raw = span / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw) ?? mag * 10;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const t: number[] = []; for (let v = a; v <= b + step * 1e-9; v += step) t.push(Number(v.toPrecision(12)));
  return [a, b, t];
}
export function plotBox(pts: Pts, spec: CurveSpec): PlotBox {
  const [x0, x1, xt] = range(pts.map(q => q[0]), !!spec.x.log);
  const [y0, y1, yt] = range(pts.map(q => q[1]), !!spec.y.log);
  return { x0, x1, y0, y1, xt, yt };
}
/** Pixel position of a value inside a W x H area with the given log flags. */
export function toPx(v: number, lo: number, hi: number, size: number, log: boolean): number {
  return log ? (Math.log(v / lo) / Math.log(hi / lo)) * size : ((v - lo) / (hi - lo)) * size;
}
/** The curve as an SVG path through `steps` samples (a log x axis samples in log). */
export function curvePath(pts: Pts, spec: CurveSpec, box: PlotBox, w: number, h: number, steps = 64): string {
  const out: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = spec.x.log ? box.x0 * (box.x1 / box.x0) ** t : box.x0 + t * (box.x1 - box.x0);
    const y = evalCurve(pts, x, spec);
    const px = toPx(x, box.x0, box.x1, w, !!spec.x.log), py = h - toPx(y, box.y0, box.y1, h, !!spec.y.log);
    out.push(`${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`);
  }
  return out.join(' ');
}
