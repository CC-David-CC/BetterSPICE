// Bypassed parts: a part kept in the drawing but left out of the simulation (docs/ARCHITECTURE.md, part key "bypass").
// "open": not fitted, as if deleted (the nets only it held float); "short": a wire from its first pin to its second, for
// two-pin parts only. The engine does the same (crates/bs-engine/src/circuit.rs take_bypassed); these helpers serve the
// editor, the JS fallback engine and the panels that must not show numbers for a part that is not simulated.
import type { BscDoc, BscPart } from '../engine/types';

export type BypassMode = 'open' | 'short';

/** The part's bypass, or null when it is in the circuit (absent, null, or a value the engine refuses). */
export function bypassOf(p: object | undefined | null): BypassMode | null {
  const b = p ? (p as { bypass?: unknown }).bypass : undefined;
  return b === 'open' || b === 'short' ? b : null;
}

/** Bypassed parts by id (empty for most circuits). */
export function bypassedIds(doc: BscDoc): Map<string, BypassMode> {
  const m = new Map<string, BypassMode>();
  for (const p of doc.parts) { const b = bypassOf(p); if (b) m.set(p.id, b); }
  return m;
}

/** A part that can be bypassed at all (a ground symbol cannot), and one that can be bypassed as a short (two pins). */
export const canBypass = (p: BscPart) => p.type !== 'gnd';
export const canShort = (p: BscPart) => canBypass(p) && p.pins.length === 2;

/** "open" -> "Bypassed: open". */
export function bypassText(b: BypassMode): string { return b === 'short' ? 'Bypassed: short' : 'Bypassed: open'; }

/** Why a part has no numbers: "R5 is bypassed (open)". */
export function bypassReason(id: string, b: BypassMode): string { return `${id} is bypassed (${b})`; }

/** The document as the simulation sees it (what the Rust engine does while netlisting): open parts removed, shorted ones
 *  removed with a wire across their pins. The same object when nothing is bypassed. */
export function simulatedDoc(doc: BscDoc): BscDoc {
  if (!doc.parts.some(p => bypassOf(p) && canBypass(p) && (bypassOf(p) === 'open' || p.pins.length === 2))) return doc;
  const wires = [...doc.wires];
  const parts = doc.parts.filter(p => {
    const b = bypassOf(p);
    if (!b || !canBypass(p) || (b === 'short' && p.pins.length !== 2)) return true;
    if (b === 'short') wires.push([p.pins[0][0], p.pins[0][1], p.pins[1][0], p.pins[1][1]]);
    return false;
  });
  return { ...doc, parts, wires };
}
