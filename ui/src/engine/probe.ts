// Probe values from a frame (pure: used by the live view, the offline analyses and their workers).
import type { BscDoc, BscProbe, Frame, Pt } from './types';
import { pkey } from './types';
import { bypassOf } from '../editor/bypass';

/** Value of a probe in a frame (NaN when it cannot be resolved). `d` is the document the frame belongs to. */
export function probeValue(p: BscProbe, f: Frame, d: BscDoc): number {
  const v = (at?: Pt) => { if (!at) return NaN; const n = f.netOfPoint.get(pkey(at[0], at[1])); return n === undefined ? NaN : f.nodeV[n]; };
  if (p.kind === 'v') return v(p.at);
  if (p.kind === 'vd') return v(p.at) - v(p.ref);
  // a bypassed part is not simulated: its current is no number, never the 0 A of a part the engine left out
  if (p.kind === 'i') { const i = d.parts.findIndex(q => q.id === p.part); if (i >= 0 && bypassOf(d.parts[i])) return NaN; const pi = i >= 0 ? f.pinI[i] : undefined; return pi ? pi[probePin(p)] ?? NaN : NaN; }
  return NaN;
}

/** The pin a current probe reads (`pin`, an index into the part's pins in docs/DEVICES.md order), 0 when not set. */
export function probePin(p: BscProbe): number {
  const k = p.pin;
  return typeof k === 'number' && Number.isInteger(k) && k >= 0 ? k : 0;
}

/** The bypass of the part a current probe reads ('open' / 'short'), null for any other probe (editor/bypass.ts). */
export function probeBypass(p: BscProbe, d: BscDoc): 'open' | 'short' | null {
  return p.kind === 'i' && p.part ? bypassOf(d.parts.find(q => q.id === p.part)) : null;
}
