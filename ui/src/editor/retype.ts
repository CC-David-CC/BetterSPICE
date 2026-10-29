// Change a part's type in place (DC source -> sine -> pulse ...): same pins and wires, values carried over.
// Used by the inspector's "Source type" field and by `{ op: 'set', key: 'type' }` (agents, MCP).
import type { BscPart } from '../engine/types';
import { funcShape } from '../engine/funcgen';
import { defaultVariant } from './symbols/catalog';

/** Interchangeable two-terminal sources (all + / − with the same pin layout). */
export const SOURCE_TYPES: { type: string; label: string; current?: boolean }[] = [
  { type: 'vdc', label: 'DC voltage' },
  { type: 'vsin', label: 'Sine (AC)' },
  { type: 'vsquare', label: 'Square' },
  { type: 'vfunc', label: 'Function generator' },
  { type: 'vpulse', label: 'Pulse' },
  { type: 'vpwl', label: 'PWL' },
  { type: 'battery', label: 'Battery' },
  { type: 'idc', label: 'DC current', current: true },
  { type: 'isin', label: 'Sine current', current: true },
  { type: 'ifunc', label: 'Function gen. current', current: true },
];
const SET = new Set(SOURCE_TYPES.map(s => s.type));
export const isSourceType = (t: string) => SET.has(t);
export function canRetype(from: string, to: string) { return from === to || (SET.has(from) && SET.has(to)); }

const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && isFinite(Number(v)) ? Number(v) : d);
/** keys that mean the same thing for every source (AC analysis stimulus, labels) */
const KEEP = ['ac', 'acmag', 'acphase', 'label', 'note'];

/** What the source does, independent of its type: level (DC), swing and frequency. */
function essence(type: string, p: Record<string, any>, variant?: string) {
  switch (type) {
    case 'vdc': case 'battery': { const v = num(p.v, type === 'battery' ? 3.7 : 5); return { lo: v, hi: v, dc: v, freq: num(p.freq, NaN) }; }
    case 'idc': { const i = num(p.i, 1e-3); return { lo: i, hi: i, dc: i, freq: NaN }; }
    case 'vsin': case 'isin': {
      const a = num(p.amp, type === 'vsin' ? 5 : 1e-3), o = num(p.offset, 0);
      return { lo: o - a, hi: o + a, dc: a, freq: num(p.freq, 50) };
    }
    case 'vpulse': { const v1 = num(p.v1, 0), v2 = num(p.v2, 5), per = num(p.period, 1e-5); return { lo: v1, hi: v2, dc: v2, freq: per > 0 ? 1 / per : NaN }; }
    case 'vsquare': { const lo = num(p.vlo, 0), hi = num(p.vhi, 5); return { lo, hi, dc: hi, freq: num(p.freq, 1e3) }; }
    case 'vfunc': case 'ifunc': {
      const sh = funcShape(p, variant, type === 'ifunc');
      const lo = sh.kind === 'sin' ? sh.offset - sh.amp : sh.v1, hi = sh.kind === 'sin' ? sh.offset + sh.amp : sh.v2;
      return { lo, hi, dc: hi, freq: sh.kind === 'sin' ? sh.freq : 1 / sh.period };
    }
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
export function retypeParams(from: string, to: string, p: Record<string, any> = {}, variant?: string): Record<string, any> {
  const e = essence(from, p, variant);
  const toCurrent = to === 'idc' || to === 'isin' || to === 'ifunc', fromCurrent = from === 'idc' || from === 'isin' || from === 'ifunc';
  const out: Record<string, any> = {};
  for (const k of KEEP) if (p[k] !== undefined) out[k] = p[k];
  // volts and amps don't convert: switching between a voltage and a current source keeps only the timing
  const same = toCurrent === fromCurrent;
  const f = isFinite(e.freq) && e.freq > 0 ? e.freq : 50;
  switch (to) {
    case 'vdc': out.v = same ? e.dc : 5; break;
    // a current source has no voltage to keep: the battery follows its chemistry's curve
    case 'battery': if (same) out.v = e.dc; out.r = num(p.r, 0.05); if (p.capacity_ah !== undefined) out.capacity_ah = p.capacity_ah; break;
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
    case 'vfunc': case 'ifunc': {
      const lo = same ? Math.min(e.lo, e.hi === e.lo ? 0 : e.lo) : 0, hi = same ? e.hi : (to === 'vfunc' ? 5 : 1e-3);
      const pp = Math.abs(hi - lo) || (to === 'vfunc' ? 5 : 2e-3);
      out[to === 'vfunc' ? 'vpp' : 'ipp'] = Number(pp.toPrecision(6));
      const eps = pp * 1e-6;
      if (Math.abs(lo) <= eps) out.levels = 'from0';
      else if (Math.abs(lo + hi) <= eps) out.levels = 'centred';
      else { out.levels = 'custom'; out.offset = Number(((hi + lo) / 2).toPrecision(6)); }
      out.freq = Number((isFinite(e.freq) && e.freq > 0 ? e.freq : 1e3).toPrecision(6));
      if (from === 'vpulse') {
        const per = num(p.period, 1e-5), rise = num(p.rise, 1e-9), fall = num(p.fall, 1e-9), width = num(p.width, per / 2);
        out.duty = Math.min(1, Math.max(0, (rise / 2 + width + fall / 2) / per));
        out.rise = rise; out.fall = fall;
        if (p.delay !== undefined) out.delay = p.delay;
      }
      if (from === 'vfunc' || from === 'ifunc') for (const k of ['duty', 'rise', 'fall', 'phase', 'delay']) if (p[k] !== undefined) out[k] = p[k];
      if ((from === 'vsin' || from === 'isin') && p.phase !== undefined) out.phase = p.phase;
      break;
    }
    case 'vsquare': {
      out.vlo = same && e.hi !== e.lo ? e.lo : 0;
      out.vhi = same ? e.hi : 5;
      out.freq = Number((isFinite(e.freq) && e.freq > 0 ? e.freq : 1e3).toPrecision(6));
      if (from === 'vpulse') { const per = num(p.period, 1e-5); out.duty = Math.min(1, Math.max(0, (num(p.rise, 1e-9) / 2 + num(p.width, per / 2) + num(p.fall, 1e-9) / 2) / per)); }
      else if (p.duty !== undefined) out.duty = p.duty;
      else out.duty = 0.5;
      break;
    }
    case 'vpulse': {
      if (from === 'vfunc') {
        const sh = funcShape(p, variant);
        if (sh.kind === 'pulse') { Object.assign(out, { v1: sh.v1, v2: sh.v2, delay: Math.max(0, sh.delay), rise: sh.rise, fall: sh.fall, width: sh.width, period: sh.period }); break; }
      }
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
  const np: BscPart = { ...part, type: to, p: retypeParams(part.type, to, part.p ?? {}, part.variant) };
  if (to === 'vfunc' || to === 'ifunc') {
    // keep the waveform: sine stays sine, a function generator keeps its wave, anything else becomes a square
    const was = part.type === 'vfunc' || part.type === 'ifunc' ? (part.p?.wave ?? part.variant) : part.type === 'vsin' || part.type === 'isin' ? 'sine' : 'square';
    (np as any).variant = String(was || 'square');
    delete np.p!.wave;
  } else if (to === 'battery') (np as any).variant = defaultVariant('battery'); // the old source's variant (square, sine) is no chemistry: the engine refused the part
  else delete (np as any).variant;
  return np;
}
