// The shared pieces of J6 group C (the mixed-signal blocks of blocks.rs and the analog blocks of ext/analog.rs), line for
// line from crates/bs-engine/src/devices/blocks.rs (Io, vrel, leaks, SampleClock), num.rs and circuit.rs.
import type { BscPart } from '../../types';
import { nv, type Ctx, type ParamSpec } from '../devices';
import { num, reached, nextAfter, Thresh } from '../j1/common';

/** blocks.rs Io: vhi 5 V, vth vhi / 2, hyst 2 % of |vhi|, rout 50 ohm, tr 10 ns */
export interface Io { vhi: number; vth: number; hyst: number; rout: number; tr: number }
export function io(p: BscPart): Io {
  const vhi = num(p, 'vhi', 5);
  return { vhi, vth: num(p, 'vth', 0.5 * vhi), hyst: Math.max(num(p, 'hyst', 0.02 * Math.abs(vhi)), 0), rout: Math.max(num(p, 'rout', 50), 1e-6), tr: Math.max(num(p, 'tr', 1e-8), 1e-12) };
}
export const ioThresh = (o: Io) => new Thresh(o.vth, o.hyst);
/** blocks.rs vrel: V(n) - V(g) */
export const vrel = (c: Ctx, n: number, g: number) => nv(c, n) - nv(c, g);
/** f64::round: half away from zero */
export const rround = (x: number) => (x < 0 ? -Math.round(-x) : Math.round(x));

/** blocks.rs SampleClock: a fixed-rate sample clock with exact breakpoints */
export class SampleClock {
  fs: number; next = 0;
  constructor(fs: number) { this.fs = Math.max(fs, 1e-9); }
  /** true when t is a sample instant (advances the clock) */
  due(t: number) {
    if (reached(t, this.next)) { const k = Math.floor(t * this.fs + 1e-6) + 1; this.next = k / this.fs; return true; }
    return false;
  }
  nextBp(t: number) { return nextAfter(t, [this.next, this.next + 1 / this.fs]); }
}

/** params.rs Spec helpers: the parameter ranges the Rust check_part refuses outside (no default: a key the part does not set
 *  is not checked) */
export const gt0 = { def: undefined, gt: 0 };
export const ge0 = { def: undefined, min: 0 };
export const any = { def: undefined };
export const range = (min: number, max: number) => ({ def: undefined, min, max });
export function specOf(m: Record<string, { def: undefined; gt?: number; min?: number; max?: number }>): ParamSpec { return m as ParamSpec; }

/** a JSON number list (serde as_array + as_f64 on every element), or null */
export function nums(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  for (const x of v) if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  return v.slice() as number[];
}
/** msig.rs json_param: a value given as JSON text is parsed, any other value is itself (undefined when missing or unparsable, null for a null) */
export function jsonParam(p: BscPart, k: string): unknown {
  const v = p.p?.[k];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return undefined; } }
  return v;
}
