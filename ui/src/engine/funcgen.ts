// Function generator sources (vfunc / ifunc): one waveform definition shared by the JS engine, the inspector's
// preview and the symbol, mirroring crates/bs-engine/src/devices/sources.rs `Wave::func` exactly (same defaults,
// clamps and edge placement), so what the preview draws is what the engines simulate.
import { partNum } from './format';

export type FuncWave = 'square' | 'sine' | 'triangle' | 'sawtooth';
export type FuncLevels = 'from0' | 'centred' | 'custom';
export const FUNC_WAVES: { id: FuncWave; label: string }[] = [
  { id: 'square', label: 'Square' }, { id: 'sine', label: 'Sine' }, { id: 'triangle', label: 'Triangle' }, { id: 'sawtooth', label: 'Sawtooth' },
];
export const FUNC_LEVELS: { id: FuncLevels; label: string }[] = [
  { id: 'from0', label: 'From 0 (0 … Vpp)' }, { id: 'centred', label: 'Centred on 0 (± Vpp/2)' }, { id: 'custom', label: 'Custom offset' },
];

// (text as the engine reads it, Part::num: a file's "1k" was the default here, so the preview was not what is simulated)
const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' ? partNum(v, d) : d);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const remEuclid = (a: number, b: number) => ((a % b) + b) % b;

export function funcWaveOf(p: Record<string, any> | undefined, variant?: string): FuncWave {
  const w = String(p?.wave ?? (variant || 'square'));
  return w === 'sin' ? 'sine' : w === 'tri' ? 'triangle' : w === 'saw' || w === 'ramp' ? 'sawtooth' : (['square', 'sine', 'triangle', 'sawtooth'].includes(w) ? w as FuncWave : 'square');
}

/** Resolved waveform: either a sine or an exact piecewise-linear pulse (like SPICE PULSE). */
export type FuncShape =
  // a sine runs from `delay` on and holds its starting value before (a negative delay is a plain time shift)
  | { kind: 'sin'; amp: number; freq: number; offset: number; phase: number; delay: number; theta?: number }
  | { kind: 'pulse'; v1: number; v2: number; delay: number; rise: number; fall: number; width: number; period: number };

export function funcShape(p: Record<string, any> = {}, variant?: string, current = false): FuncShape {
  const wave = funcWaveOf(p, variant);
  const freq = Math.max(1e-12, num(p.freq, 1e3));
  const period = 1 / freq;
  const pp = Math.abs(num(current ? p.ipp : p.vpp, current ? 2e-3 : 5));
  const levels = String(p.levels ?? 'from0');
  const mid = levels === 'centred' || levels === 'centered' ? 0 : levels === 'custom' ? num(p.offset, 0) : pp / 2;
  const lo = mid - pp / 2, hi = mid + pp / 2;
  const duty = clamp(num(p.duty, 0.5), 0, 1);
  const phase = num(p.phase, 0);
  const delay = Math.max(0, num(p.delay, 0));
  const shift = delay - remEuclid(phase / 360, 1) * period;
  // starts at the beginning of its period (mid level, rising) at `shift`, like the other waves: a start delay holds the mid level
  if (wave === 'sine') return { kind: 'sin', amp: pp / 2, freq, offset: mid, phase: 0, delay: shift };
  if (wave === 'triangle') {
    const rise = clamp(duty * period, period * 1e-6, period * (1 - 1e-6));
    return { kind: 'pulse', v1: lo, v2: hi, delay: shift, rise, fall: period - rise, width: 0, period };
  }
  if (wave === 'sawtooth') {
    const fall = clamp(num(p.fall, period * 1e-3), 1e-12, period * 0.5);
    return { kind: 'pulse', v1: lo, v2: hi, delay: shift, rise: period - fall, fall, width: 0, period };
  }
  const rise = clamp(num(p.rise, 1e-9), 1e-12, period * 0.45);
  const fall = clamp(num(p.fall, 1e-9), 1e-12, period * 0.45);
  const width = clamp(duty * period - (rise + fall) / 2, 0, Math.max(0, period - rise - fall));
  return { kind: 'pulse', v1: lo, v2: hi, delay: shift, rise, fall, width, period };
}

export function shapeValue(s: FuncShape, t: number): number {
  // theta: the SPICE SIN damping, amplitude x exp(-theta (t - delay))
  if (s.kind === 'sin') return s.offset + s.amp * (s.theta ? Math.exp(-s.theta * Math.max(0, t - s.delay)) : 1) * Math.sin(2 * Math.PI * s.freq * Math.max(0, t - s.delay) + (s.phase * Math.PI) / 180);
  if (t < s.delay) return s.v1;
  const u = (t - s.delay) % s.period;
  if (u < s.rise) return s.v1 + ((s.v2 - s.v1) * u) / s.rise;
  if (u < s.rise + s.width) return s.v2;
  if (u < s.rise + s.width + s.fall) return s.v2 + ((s.v1 - s.v2) * (u - s.rise - s.width)) / s.fall;
  return s.v1;
}

/** Points of `periods` periods starting at t0, with every corner included (exact polyline for previews). */
export function shapePoints(s: FuncShape, t0: number, periods = 2, n = 400): [number, number][] {
  const T = s.kind === 'sin' ? 1 / s.freq : s.period, t1 = t0 + periods * T;
  const ts: number[] = [];
  if (s.kind === 'sin' && s.delay > t0) {
    // a sine holds flat until its start delay: sample only the running part (a long delay spread the n points over
    // it, a few per period, and the preview drew an aliased beat instead of the sine)
    ts.push(t0);
    const a = Math.min(s.delay, t1), m = Math.min(4000, Math.max(n, Math.ceil(((t1 - a) / T) * 40)));
    for (let k = 0; k <= m; k++) ts.push(a + ((t1 - a) * k) / m);
  } else for (let k = 0; k <= n; k++) ts.push(t0 + ((t1 - t0) * k) / n);
  if (s.kind === 'pulse') {
    const k0 = Math.floor((t0 - s.delay) / T) - 1, k1 = Math.ceil((t1 - s.delay) / T) + 1;
    for (let k = k0; k <= k1; k++) {
      const b = s.delay + k * T;
      for (const off of [0, s.rise, s.rise + s.width, s.rise + s.width + s.fall]) { const t = b + off; if (t >= t0 && t <= t1) ts.push(t); }
    }
  }
  ts.sort((a, b) => a - b);
  return ts.map(t => [t, shapeValue(s, t)]);
}

/** Breakpoints (corners) strictly after t, for the JS engine's step control. */
export function shapeNextBreak(s: FuncShape, t: number): number {
  if (s.kind === 'sin') return t < s.delay ? s.delay : Infinity;
  if (t < s.delay) return s.delay;
  const base = s.delay + Math.floor((t - s.delay) / s.period) * s.period;
  for (const off of [0, s.rise, s.rise + s.width, s.rise + s.width + s.fall, s.period, s.period + s.rise]) { const b = base + off; if (b > t + 1e-18) return b; }
  return base + 2 * s.period;
}
