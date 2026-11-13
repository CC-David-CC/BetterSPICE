// Blown fuses, tripped breakers and tripped resettable fuses (PPTC) on the schematic (DEVICES_EXT A8 / A9).
// The live engine reports each fuse's `blown` (and a PPTC's `tripped`) in its readouts; a Simulate run reports the
// fuses that blew as W_FUSE_BLOWN warnings with the part and the time. The symbol draws the part open (a broken
// element, a short flash when it goes, a BLOWN / TRIPPED mark) and the part offers Replace fuse / Reset breaker:
// one-time fuses stay open until replaced, breakers until reset by hand; thermostats and PPTCs reset themselves.
// Replace / Reset counts the part's `replaced` up: an edit the engine applies in place (devices/ext/thermal.rs Fuse
// update), so nothing else of the running circuit restarts.
import { signal } from '@preact/signals';
import * as C from '../state/circuit';
import * as S from '../state/sim';
import type { BscPart } from '../engine/types';

/** What the symbol of a fuse / PPTC draws: open or not, the flash (1 just blown, 0 after ~0.7 s), the word, and a
 *  blow that only a Simulate run saw (time in s). */
export interface FusePop { open: boolean; flash: number; word: string; runAt?: number }

const FLASH_MS = 700;
/** wall time each part was first seen open in the live view (the flash runs from there) */
const seen = new Map<string, number>();

/** Fuses that blew in the last Simulate run: part id -> run time (s). Cleared by the next run and by an edit. */
export const runBlown = signal<ReadonlyMap<string, number>>(new Map());
/** the circuit of that run (its parts and wires: a run's own settings saved into the document are no edit) */
let runDoc: { parts: unknown; wires: unknown } | null = null;
const sameCircuit = () => { const d = C.doc.peek(); return !!runDoc && d.parts === runDoc.parts && d.wires === runDoc.wires; };

/** The W_FUSE_BLOWN warnings of a finished bs-engine run (any analysis): the parts and when they blew. */
export function noteRunFuses(ds: readonly { code?: string; parts?: readonly string[]; time?: number | null }[]) {
  const m = new Map<string, number>();
  for (const d of ds) if (d.code === 'W_FUSE_BLOWN') for (const id of d.parts ?? []) if (!m.has(id)) m.set(id, typeof d.time === 'number' ? d.time : NaN);
  const d = C.doc.peek();
  runDoc = { parts: d.parts, wires: d.wires };
  if (m.size || runBlown.peek().size) runBlown.value = m;
}

/** When the last Simulate run blew this part (s), while the circuit is still that run's; undefined otherwise. */
export function runBlownAt(id: string): number | undefined {
  const rb = runBlown.value;
  return rb.has(id) && sameCircuit() ? rb.get(id) : undefined;
}

/** The word a part shows while open. */
export function openWord(part: Pick<BscPart, 'type' | 'variant'>): string {
  if (part.type === 'pptc') return 'TRIPPED';
  if (part.variant === 'breaker') return 'TRIPPED';
  if (part.variant === 'thermal' || part.variant === 'thermostat') return 'OPEN';
  return 'BLOWN';
}

/** One-time fuses are replaced, breakers reset; thermal cut-offs are replaced too; thermostats and PPTCs reset on
 *  their own (no action). */
export function resetAction(part: Pick<BscPart, 'type' | 'variant'>): 'Replace fuse' | 'Reset breaker' | null {
  if (part.type !== 'fuse' || part.variant === 'thermostat') return null;
  return part.variant === 'breaker' ? 'Reset breaker' : 'Replace fuse';
}

/** The state of a fuse / PPTC from its live readouts (`extra`, may be absent) and the last Simulate run. */
export function fusePop(part: BscPart, extra: Record<string, number> | undefined, now = performance.now()): FusePop | undefined {
  if (part.type !== 'fuse' && part.type !== 'pptc') return undefined;
  const v = extra?.[part.type === 'pptc' ? 'tripped' : 'blown'];
  const live = typeof v === 'number' && v >= 0.5;
  let flash = 0;
  if (live) {
    let t0 = seen.get(part.id);
    if (t0 === undefined) { t0 = now; seen.set(part.id, t0); }
    flash = Math.max(0, 1 - (now - t0) / FLASH_MS);
  } else seen.delete(part.id);
  // a run's blow, while the circuit is still the run's and the live view does not show the part open itself
  const rb = runBlown.peek();
  const runAt = !live && rb.has(part.id) && sameCircuit() ? rb.get(part.id) : undefined;
  if (!live && runAt === undefined) return undefined;
  return { open: live, flash, word: openWord(part), ...(runAt !== undefined ? { runAt } : {}) };
}

/** Whether the part is open in the live view now (the live readout). */
export function isOpenLive(part: BscPart): boolean {
  const ex = S.frame.peek()?.extra?.[part.id] as Record<string, number> | undefined;
  return !!ex && (ex[part.type === 'pptc' ? 'tripped' : 'blown'] ?? 0) >= 0.5;
}

/** Replace a blown fuse / reset a tripped breaker: one undo step ("F1 replaced"). False when the part has no such
 *  action. In the live view the engine closes it at once (cold); without a live view the run marks clear. */
export function replaceFuse(id: string): boolean {
  const part = C.doc.peek().parts.find(p => p.id === id);
  const act = part && resetAction(part);
  if (!part || !act) return false;
  const n = Math.max(0, Math.round(Number(part.p?.replaced ?? 0)) || 0) + 1;
  const ops: { op: 'set'; id: string; key: string; value: number }[] = [{ op: 'set', id, key: 'replaced', value: n }];
  // a part saved as "Starts blown" starts closed from now on
  if (Number(part.p?.blown ?? 0) >= 0.5) ops.push({ op: 'set', id, key: 'blown', value: 0 });
  C.applyOps(ops, 'user', { summary: `${id} ${act === 'Reset breaker' ? 'reset' : 'replaced'}` });
  seen.delete(id);
  if (runBlown.peek().has(id)) { const m = new Map(runBlown.peek()); m.delete(id); runBlown.value = m; }
  return true;
}

/** A click on a fuse in the schematic: a blown fuse / tripped breaker is replaced / reset; anything else is left
 *  alone (false). */
export function clickFuse(part: BscPart): boolean {
  if (part.type !== 'fuse' || !resetAction(part)) return false;
  const open = isOpenLive(part) || Number(part.p?.blown ?? 0) >= 0.5 || runBlown.peek().has(part.id);
  return open ? replaceFuse(part.id) : false;
}
