// Probe values from a frame (pure: used by the live view, the offline analyses and their workers).
import type { BscDoc, BscProbe, Frame, Pt } from './types';
import { pkey } from './types';
import { bypassOf } from '../editor/bypass';
import { readoutUnit } from '../panels/inspector/ext-readouts';

/** Value of a probe in a frame (NaN when it cannot be resolved). `d` is the document the frame belongs to. */
export function probeValue(p: BscProbe, f: Frame, d: BscDoc): number {
  const v = (at?: Pt) => { if (!at) return NaN; const n = f.netOfPoint.get(pkey(at[0], at[1])); return n === undefined ? NaN : f.nodeV[n]; };
  if (p.kind === 'v') return v(p.at);
  if (p.kind === 'vd') return v(p.at) - v(p.ref);
  // a bypassed part is not simulated: its current is no number, never the 0 A of a part the engine left out
  if (p.kind === 'i') { const i = d.parts.findIndex(q => q.id === p.part); if (i >= 0 && bypassOf(d.parts[i])) return NaN; const pi = i >= 0 ? f.pinI[i] : undefined; return pi ? pi[probePin(p)] ?? NaN : NaN; }
  // a physical quantity: the part's readout in the frame (Frame.extra, the engine's Device::readouts)
  if (p.kind === 'q') { if (!p.part || !p.q || bypassOf(d.parts.find(q => q.id === p.part))) return NaN; const x = f.extra?.[p.part]?.[p.q]; return typeof x === 'number' ? x : NaN; }
  return NaN;
}

/** True for a probe of a part's physical quantity (`kind: 'q'`: `part` and the readout key `q`). */
export const isQtyProbe = (p: BscProbe): boolean => p.kind === 'q' && typeof p.part === 'string' && typeof p.q === 'string' && p.q !== '';

/** The engine's signal name of a quantity probe: `@M1[rpm]` (bs-engine readouts.rs). */
export const qtySignal = (part: string, q: string): string => `@${part}[${q}]`;

/** The unit of a probe's value: A for a current, V for a voltage, the readout's unit for a quantity ("rpm", "°C",
 *  "" for a state or a fraction). `d` gives the part's type (some keys mean other things on other types). */
export function probeUnit(p: BscProbe, d?: BscDoc): string {
  if (p.kind === 'i') return 'A';
  if (p.kind === 'q') return readoutUnit(d?.parts.find(q => q.id === p.part)?.type ?? '', p.q ?? '');
  return 'V';
}

/** The pin a current probe reads (`pin`, an index into the part's pins in docs/DEVICES.md order), 0 when not set. */
export function probePin(p: BscProbe): number {
  const k = p.pin;
  return typeof k === 'number' && Number.isInteger(k) && k >= 0 ? k : 0;
}

/** The bypass of the part a current probe reads ('open' / 'short'), null for any other probe (editor/bypass.ts). */
export function probeBypass(p: BscProbe, d: BscDoc): 'open' | 'short' | null {
  return (p.kind === 'i' || p.kind === 'q') && p.part ? bypassOf(d.parts.find(q => q.id === p.part)) : null;
}
