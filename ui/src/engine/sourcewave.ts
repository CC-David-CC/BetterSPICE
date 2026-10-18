// The time function of every independent source, for inspector previews and symbols. Mirrors
// crates/bs-engine/src/devices/sources.rs Wave::from_part (same defaults and clamps), so a preview shows exactly
// what the engines simulate. Function generators delegate to engine/funcgen.ts.
import { funcShape, shapePoints, shapeValue, type FuncShape } from './funcgen';

const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : d);

export type SourceWave =
  | { kind: 'dc'; v: number; unit: string }
  | { kind: 'shape'; sh: FuncShape; unit: string }
  | { kind: 'pwl'; pts: [number, number][]; unit: string };

export const PREVIEW_TYPES = new Set(['vdc', 'battery', 'idc', 'vsin', 'isin', 'vpulse', 'vsquare', 'vpwl', 'vfunc', 'ifunc']);

/** Simple square (vsquare): low / high levels, frequency, duty; 1 ns edges inside the period (Rust: same). */
export function squareShape(p: Record<string, any> = {}): FuncShape {
  const lo = num(p.vlo, 0), hi = num(p.vhi, 5);
  const period = 1 / Math.max(1e-12, num(p.freq, 1e3));
  const duty = Math.min(1, Math.max(0, num(p.duty, 0.5)));
  const edge = Math.min(1e-9, period * 1e-3);
  const width = Math.min(Math.max(0, duty * period - edge), Math.max(0, period - 2 * edge));
  return { kind: 'pulse', v1: lo, v2: hi, delay: 0, rise: edge, fall: edge, width, period };
}

export function sourceWave(type: string, variant: string | undefined, p: Record<string, any> = {}): SourceWave | null {
  switch (type) {
    case 'vdc': return { kind: 'dc', v: num(p.v, 5), unit: 'V' };
    case 'battery': return { kind: 'dc', v: num(p.v, 3.7), unit: 'V' };
    case 'idc': return { kind: 'dc', v: num(p.i, 1e-3), unit: 'A' };
    case 'vsin': return { kind: 'shape', unit: 'V', sh: { kind: 'sin', amp: num(p.amp, 5), freq: num(p.freq, 50), offset: num(p.offset, 0), phase: num(p.phase, 0) } };
    case 'isin': return { kind: 'shape', unit: 'A', sh: { kind: 'sin', amp: num(p.amp, 1e-3), freq: num(p.freq, 50), offset: num(p.offset, 0), phase: num(p.phase, 0) } };
    case 'vpulse': {
      const period = Math.max(1e-15, num(p.period, 1e-5));
      return { kind: 'shape', unit: 'V', sh: { kind: 'pulse', v1: num(p.v1, 0), v2: num(p.v2, 5), delay: Math.max(0, num(p.delay, 0)), rise: Math.max(1e-12, num(p.rise, 1e-9)), fall: Math.max(1e-12, num(p.fall, 1e-9)), width: Math.max(0, num(p.width, 5e-6)), period } };
    }
    case 'vsquare': return { kind: 'shape', unit: 'V', sh: squareShape(p) };
    case 'vfunc': return { kind: 'shape', unit: 'V', sh: funcShape(p, variant) };
    case 'ifunc': return { kind: 'shape', unit: 'A', sh: funcShape(p, variant, true) };
    case 'vpwl': {
      const pts: [number, number][] = Array.isArray(p.points) ? p.points.filter((q: any) => Array.isArray(q) && q.length >= 2).map((q: any) => [num(q[0], 0), num(q[1], 0)] as [number, number]) : [];
      return { kind: 'pwl', unit: 'V', pts: pts.length ? pts : [[0, 0]] };
    }
  }
  return null;
}

/** Points to draw (corners included) and the time span shown. */
export function wavePoints(w: SourceWave, n = 400): { pts: [number, number][]; span: number } {
  if (w.kind === 'dc') return { pts: [[0, w.v], [1, w.v]], span: 1 };
  if (w.kind === 'pwl') {
    const tEnd = Math.max(...w.pts.map(q => q[0]), 0);
    const span = tEnd > 0 ? tEnd * 1.15 : 1;
    const pts: [number, number][] = [];
    if (w.pts[0][0] > 0) pts.push([0, w.pts[0][1]]);
    pts.push(...w.pts, [span, w.pts[w.pts.length - 1][1]]);
    return { pts, span };
  }
  const sh = w.sh;
  const T = sh.kind === 'sin' ? 1 / Math.max(sh.freq, 1e-12) : sh.period;
  // a pulse with a start delay shows the delay plus two periods
  const t0 = 0, periods = sh.kind === 'pulse' && sh.delay > 0 ? 2 + sh.delay / T : 2;
  const pts = shapePoints(sh, t0, periods, n);
  return { pts, span: periods * T };
}

export { shapeValue };
