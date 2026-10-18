// Probe values from a frame (pure: used by the live view, the offline analyses and their workers).
import type { BscDoc, BscProbe, Frame, Pt } from './types';
import { pkey } from './types';

/** Value of a probe in a frame (NaN when it cannot be resolved). `d` is the document the frame belongs to. */
export function probeValue(p: BscProbe, f: Frame, d: BscDoc): number {
  const v = (at?: Pt) => { if (!at) return NaN; const n = f.netOfPoint.get(pkey(at[0], at[1])); return n === undefined ? NaN : f.nodeV[n]; };
  if (p.kind === 'v') return v(p.at);
  if (p.kind === 'vd') return v(p.at) - v(p.ref);
  if (p.kind === 'i') { const i = d.parts.findIndex(q => q.id === p.part); const pi = i >= 0 ? f.pinI[i] : undefined; return pi ? pi[0] : NaN; }
  return NaN;
}
