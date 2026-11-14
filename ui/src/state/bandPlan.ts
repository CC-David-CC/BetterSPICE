// The corners of the live tolerance band (state/band.ts), as bs_engine::tolerance picks them: pure, for the tests.
import type { BscDoc } from '@/engine/types';
import type { BandEv } from '@/engine/live/bandCore';

/** bs_engine::tolerance::TolPart, as the WASM tolParts gives it (tol as a fraction). */
export interface TolPart { id: string; key: string; nominal: number; tol: number; dist: string; explicit: boolean; /** tol is an amount in the unit of key, not a fraction (op-amp offset, crystal ppm) */ abs?: boolean; /** drawn from the second random stream (engine EXTRA_TOLS) */ fresh?: boolean }

export const lowOf = (p: TolPart) => (p.abs ? p.nominal - p.tol : p.nominal * (1 - p.tol));
export const highOf = (p: TolPart) => (p.abs ? p.nominal + p.tol : p.nominal * (1 + p.tol));
/** Corner k of plan_corners: part i high when bit i of k is set. */
export const cornerValues = (parts: TolPart[], k: number) => parts.map((p, i) => ((k / 2 ** i) | 0) % 2 === 1 ? highOf(p) : lowOf(p));
/** Corner engines the band uses by default (more only with "every corner"). */
export const BAND_DEFAULT = 8;
/** The corners the band runs: every corner when there are engines for all 2^n of them (at most BAND_DEFAULT unless
 *  `every`: then every free engine), else the 2 extremes (every part low, every part high). */
export function bandCorners(n: number, every: boolean, engines: number): number[] {
  const total = 2 ** n, limit = every ? engines : Math.min(engines, BAND_DEFAULT);
  if (n === 0 || limit < 2) return [];
  if (total <= limit) return Array.from({ length: total }, (_, k) => k);
  return [0, total - 1];
}
/** The document with corner `k`'s part values (bs_engine::tolerance::apply). */
export function cornerDoc(doc: BscDoc, parts: TolPart[], k: number): BscDoc {
  const vals = cornerValues(parts, k);
  const at = new Map(parts.map((p, i) => [p.id, i]));
  return { ...doc, parts: doc.parts.map(q => { const i = at.get(q.id); return i === undefined ? q : { ...q, p: { ...(q.p ?? {}), [parts[i].key]: vals[i] } }; }) };
}
/** A nominal command as corner k repeats it: a new value of a toleranced part goes in at the corner's end. Null: the
 *  command cannot be repeated exactly (a toleranced value given as text, or a new tolerance). */
export function cornerEv(ev: BandEv, parts: TolPart[], k: number, doc: (d: BscDoc) => BscDoc): BandEv | null {
  if (ev.k === 'edit') return { ...ev, doc: doc(ev.doc) };
  if (ev.k !== 'params') return ev;
  const ops: { id: string; key: string; value: unknown }[] = [];
  for (const op of ev.ops) {
    const i = parts.findIndex(p => p.id === op.id);
    if (i < 0) { ops.push(op); continue; }
    if (op.key === 'tol' || op.key === 'tolDist') return null;
    if (op.key !== parts[i].key) { ops.push(op); continue; }
    if (typeof op.value !== 'number') return null;
    const p = { ...parts[i], nominal: op.value };
    ops.push({ ...op, value: ((k / 2 ** i) | 0) % 2 === 1 ? highOf(p) : lowOf(p) });
  }
  return { ...ev, ops };
}
