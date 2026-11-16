// Per-part view settings that stay with the part until it is deleted: the Inspector slider ranges (part.sliders,
// { key: { min, max, log } }). They are the part's own, saved in the .bsc and copied with the part, but they are not
// edits of the circuit: setting one adds no undo step, and Undo / Redo of the circuit edits around it keep the range
// the part has now (state/circuit.ts restore). The engines, the SPICE export and verify never read them.
import type { BscDoc, BscPart } from '../engine/types';
import { replaceAtPath, resolvePath, type SheetRef } from './flatten';

/** The keys of a part that are view settings of this kind (kept through Undo and Redo). */
export const VIEW_KEYS = ['sliders'] as const;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function carryPart(from: BscPart | undefined, to: BscPart): BscPart {
  if (!from) return to;
  let out: BscPart | null = null;
  for (const k of VIEW_KEYS) {
    const a = (from as unknown as Record<string, unknown>)[k], b = (to as unknown as Record<string, unknown>)[k];
    if (same(a, b)) continue;
    out ??= { ...to };
    if (a === undefined) delete (out as unknown as Record<string, unknown>)[k]; else (out as unknown as Record<string, unknown>)[k] = a;
  }
  return out ?? to;
}

/**
 * `to` (a state Undo or Redo goes back to) with the view settings every part has in `from` (the state now), matched by
 * part id, in the circuit and in every sheet held in it. A part only `to` has (one Undo brings back after a delete) keeps
 * its own. Returns `to` itself when nothing differs, so an Undo back to the saved state still reads as saved.
 */
export function carryViewSettings(from: BscDoc, to: BscDoc): BscDoc {
  if (from === to) return to;
  const byId = new Map((from.parts ?? []).map(p => [p.id, p]));
  let changed = false;
  const parts = (to.parts ?? []).map(p => { const q = carryPart(byId.get(p.id), p); if (q !== p) changed = true; return q; });
  let sheets = to.sheets;
  if (to.sheets?.length && from.sheets?.length) {
    const fs = new Map(from.sheets.map(s => [s.id, s]));
    const ns = to.sheets.map(s => {
      const f = fs.get(s.id);
      const fd = f?.doc && typeof f.doc === 'object' ? (f.doc as BscDoc) : null, td = s.doc && typeof s.doc === 'object' ? (s.doc as BscDoc) : null;
      if (!fd || !td) return s;
      const d = carryViewSettings(fd, td);
      return d === td ? s : { ...s, doc: d };
    });
    if (ns.some((s, i) => s !== to.sheets![i])) { sheets = ns; changed = true; }
  }
  return changed ? { ...to, parts, ...(sheets ? { sheets } : {}) } : to;
}

/**
 * `to` (a state in the undo or redo history) with the view settings parts `ids` of the sheet at `path` have in `from`
 * (the state now), or null when one of them is not in `to` (the state before the part was added or after it was deleted).
 * A setting set now holds in every state of the part's life, so Undo past the part's add and Redo bring it back with it.
 */
export function carryPartsAt(from: BscDoc, to: BscDoc, path: SheetRef[], ids: ReadonlySet<string>): BscDoc | null {
  const fd = resolvePath(from, path), td = resolvePath(to, path);
  if (!fd || !td) return null;
  const byId = new Map(fd.parts.map(p => [p.id, p]));
  let n = 0, changed = false;
  const parts = td.parts.map(p => {
    if (!ids.has(p.id)) return p;
    n++;
    const q = carryPart(byId.get(p.id), p);
    if (q !== p) changed = true;
    return q;
  });
  if (n < ids.size) return null;
  return changed ? replaceAtPath(to, path, { ...td, parts }) : to;
}
