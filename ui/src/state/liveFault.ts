// Failed parts in the live view (right-click a part > Fail this part): a fault the live engine runs while the file keeps
// the part as drawn. Open and short go to the engine as a bypass of its copy of the part (editor/bypass.ts), a drift
// scales the part's value in that copy. The faults belong to the open circuit: opening another one clears them.
import { signal } from '@preact/signals';
import type { BscDoc, BscPart } from '../engine/types';
import { parseEng } from '../engine/format';

export type FaultMode = 'open' | 'short' | 'high' | 'low';

/** Failed parts by id. A new object on every change. */
export const liveFaults = signal<Readonly<Record<string, FaultMode>>>({});

/** The value a drift scales, per part type. */
const DRIFT_KEY: Record<string, string> = { res: 'r', cap: 'c', ind: 'l', pot: 'r' };
export const DRIFT = { high: 1.5, low: 0.5 } as const;

/** The modes a part can fail in: open always, short for two pins, drift for a part with a value. Empty for a ground. */
export function faultModes(p: BscPart | undefined | null): FaultMode[] {
  if (!p || p.type === 'gnd' || !Array.isArray(p.pins) || p.pins.length < 2) return [];
  const out: FaultMode[] = ['open'];
  if (p.pins.length === 2) out.push('short');
  if (driftValue(p) !== null) out.push('high', 'low');
  return out;
}

function driftValue(p: BscPart): number | null {
  const k = DRIFT_KEY[p.type];
  const v = k ? (p.p as Record<string, unknown> | undefined)?.[k] : undefined;
  const x = typeof v === 'number' ? v : typeof v === 'string' ? parseEng(v) : NaN;
  return isFinite(x) && x > 0 ? x : null;
}

/** The fault as a menu item. */
export const FAULT_ITEM: Record<FaultMode, string> = { open: 'Open', short: 'Short', high: `Drift high ×${DRIFT.high}`, low: `Drift low ×${DRIFT.low}` };

/** "RL failed open". */
export function faultText(id: string, m: FaultMode): string {
  return m === 'open' ? `${id} failed open` : m === 'short' ? `${id} failed short` : m === 'high' ? `${id} drifted high` : `${id} drifted low`;
}

/** Fail a part, or put it back (null). */
export function setFault(id: string, m: FaultMode | null) {
  const cur = liveFaults.peek();
  if ((cur[id] ?? null) === m) return;
  const next = { ...cur };
  if (m) next[id] = m; else delete next[id];
  liveFaults.value = next;
}

/** The document the live engine runs with the faults in: the same object when none applies. Part order is kept (the
 *  readouts index parts by position). */
export function withFaults(d: BscDoc, faults: Readonly<Record<string, FaultMode>> = liveFaults.peek()): BscDoc {
  let hit = false;
  const parts = d.parts.map(p => {
    const m = faults[p.id];
    if (!m || !faultModes(p).includes(m)) return p;
    hit = true;
    if (m === 'open' || m === 'short') return { ...p, bypass: m } as BscPart;
    const k = DRIFT_KEY[p.type], v = driftValue(p) as number;
    return { ...p, p: { ...(p.p ?? {}), [k]: v * DRIFT[m] } } as BscPart;
  });
  return hit ? { ...d, parts } : d;
}
