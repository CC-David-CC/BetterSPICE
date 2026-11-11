// Plain wire (wireseg): resistance and self-inductance from length, size, material and temperature. Mirrors
// crates/bs-engine/src/devices/wireseg.rs (same constants and precedence: mm2, then awg, then d).
import { partNum } from './format';

// (text as the engine reads it, Part::num: a file's "1k" was the default here, so the preview was not what is simulated)
const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' ? partNum(v, d) : d);

export const awgDiameter = (n: number) => 0.127e-3 * Math.pow(92, (36 - n) / 39);
/** Nearest AWG gauge for a diameter (m). */
export const awgOf = (d: number) => Math.round(36 - 39 * Math.log(d / 0.127e-3) / Math.log(92));
export const METRIC_MM2 = [0.14, 0.25, 0.34, 0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120];
export const AWG_LIST = [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];

export interface WireGeom { len: number; d: number; mm2: number; awg: number; r: number; l: number; ok: boolean; error?: string }

export function wireGeom(p: Record<string, any> = {}): WireGeom {
  const len = num(p.len, 1);
  let d: number;
  if (p.mm2 !== undefined && p.mm2 !== null) d = 2 * Math.sqrt(num(p.mm2, 0.5) * 1e-6 / Math.PI);
  else if (p.awg !== undefined && p.awg !== null) d = awgDiameter(num(p.awg, 20));
  else if (p.d !== undefined && p.d !== null) d = num(p.d, 0.8e-3);
  else d = 2 * Math.sqrt(0.5e-6 / Math.PI);
  const bad = (error: string): WireGeom => ({ len, d, mm2: NaN, awg: NaN, r: NaN, l: NaN, ok: false, error });
  if (!(len > 0)) return bad('Length must be greater than 0.');
  if (!(d > 0)) return bad('Wire size must be greater than 0.');
  const al = ['al', 'aluminium', 'aluminum'].includes(String(p.material ?? 'cu'));
  const [rho20, alpha] = al ? [2.82e-8, 0.00403] : [1.724e-8, 0.00393];
  const rho = rho20 * Math.max(0.05, 1 + alpha * (num(p.temp, 20) - 20));
  const area = Math.PI * d * d / 4;
  const r = rho * len / area;
  const l = Math.max(2e-7 * len * (Math.log(2 * len / (d / 2)) - 0.75), 2e-7 * len * 0.1);
  return { len, d, mm2: area * 1e6, awg: awgOf(d), r, l, ok: true };
}
