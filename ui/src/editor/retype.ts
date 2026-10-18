// Change a part's type in place (DC source -> sine -> pulse ...): same pins and wires, values carried over.
// Used by the inspector's "Source type" field and by `{ op: 'set', key: 'type' }` (agents, MCP).
import type { BscPart } from '../engine/types';

/** Interchangeable two-terminal sources (all + / − with the same pin layout). */
export const SOURCE_TYPES: { type: string; label: string; current?: boolean }[] = [
  { type: 'vdc', label: 'DC voltage' },
  { type: 'vsin', label: 'Sine (AC) voltage' },
  { type: 'vpulse', label: 'Pulse / square voltage' },
  { type: 'vpwl', label: 'PWL voltage' },
  { type: 'battery', label: 'Battery' },
  { type: 'idc', label: 'DC current', current: true },
  { type: 'isin', label: 'Sine (AC) current', current: true },
];
const SET = new Set(SOURCE_TYPES.map(s => s.type));
export const isSourceType = (t: string) => SET.has(t);
export function canRetype(from: string, to: string) { return from === to || (SET.has(from) && SET.has(to)); }

const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && isFinite(Number(v)) ? Number(v) : d);
/** keys that mean the same thing for every source (AC analysis stimulus, labels) */
const KEEP = ['ac', 'acmag', 'acphase', 'label', 'note'];

/** What the source does, independent of its type: level (DC), swing and frequency. */
function essence(type: string, p: Record<string, any>) {
  switch (type) {
    case 'vdc': case 'battery': { const v = num(p.v, type === 'battery' ? 3.7 : 5); return { lo: v, hi: v, dc: v, freq: num(p.freq, NaN) }; }
    case 'idc': { const i = num(p.i, 1e-3); return { lo: i, hi: i, dc: i, freq: NaN }; }
    case 'vsin': case 'isin': {
      const a = num(p.amp, type === 'vsin' ? 5 : 1e-3), o = num(p.offset, 0);
      return { lo: o - a, hi: o + a, dc: a, freq: num(p.freq, 50) };
    }
    case 'vpulse': { const v1 = num(p.v1, 0), v2 = num(p.v2, 5), per = num(p.period, 1e-5); return { lo: v1, hi: v2, dc: v2, freq: per > 0 ? 1 / per : NaN }; }
    case 'vpwl': {
      const pts: number[][] = Array.isArray(p.points) ? p.points : [];
      const vs = pts.map(q => num(q?.[1], 0));
      const hi = vs.length ? Math.max(...vs) : 5, lo = vs.length ? Math.min(...vs) : 0;
      return { lo, hi, dc: hi, freq: NaN };
    }
  }
  return { lo: 0, hi: 5, dc: 5, freq: NaN };
}

/** Parameters for `to` that reproduce what the `from` source did as closely as the new waveform allows. */
export function retypeParams(from: string, to: string, p: Record<string, any> = {}): Record<string, any> {
  const e = essence(from, p);
  const toCurrent = to === 'idc' || to === 'isin', fromCurrent = from === 'idc' || from === 'isin';
  const out: Record<string, any> = {};
  for (const k of KEEP) if (p[k] !== undefined) out[k] = p[k];
  // volts and amps don't convert: switching between a voltage and a current source keeps only the timing
  const same = toCurrent === fromCurrent;
  const f = isFinite(e.freq) && e.freq > 0 ? e.freq : 50;
  switch (to) {
    case 'vdc': out.v = same ? e.dc : 5; break;
    case 'battery': out.v = same ? e.dc : 3.7; out.r = num(p.r, 0.05); if (p.capacity_ah !== undefined) out.capacity_ah = p.capacity_ah; break;
    case 'idc': out.i = same ? e.dc : 1e-3; break;
    case 'vsin': case 'isin': {
      const swing = same ? (e.hi - e.lo) / 2 : 0;
      // a DC level becomes the amplitude (DC 5 V -> 5 V sine); a pulse/PWL keeps its levels (0..5 V -> 2.5 V ± 2.5 V)
      out.amp = same ? (swing > 0 ? swing : Math.abs(e.dc)) : (to === 'vsin' ? 5 : 1e-3);
      out.freq = from === 'vsin' || from === 'isin' || from === 'vpulse' ? f : num(p.freq, 50);
      out.offset = same && swing > 0 ? (e.hi + e.lo) / 2 : 0;
      if (p.phase !== undefined && (from === 'vsin' || from === 'isin')) out.phase = p.phase;
      break;
    }
    case 'vpulse': {
      const per = 1 / f;
      out.v1 = same && e.hi !== e.lo ? e.lo : 0;
      out.v2 = same ? e.hi : 5;
      out.period = Number(per.toPrecision(6));
      out.width = Number((per / 2).toPrecision(6));
      for (const k of ['delay', 'rise', 'fall']) if (p[k] !== undefined) out[k] = p[k];
      break;
    }
    case 'vpwl': {
      if (from === 'vpwl') { out.points = p.points; break; }
      const lo = same ? e.lo : 0, hi = same ? e.hi : 5, per = 1 / f;
      out.points = lo === hi ? [[0, hi]] : [[0, lo], [per / 4, hi], [per / 2, hi], [(3 * per) / 4, lo]];
      break;
    }
  }
  return out;
}

/** The part with its new type; `undefined` when the two types are not interchangeable. */
export function retypePart(part: BscPart, to: string): BscPart | undefined {
  if (part.type === to) return part;
  if (!canRetype(part.type, to)) return undefined;
  const np: BscPart = { ...part, type: to, p: retypeParams(part.type, to, part.p ?? {}) };
  if (to !== 'battery') delete (np as any).variant;
  return np;
}
