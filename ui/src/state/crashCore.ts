// After a run that ended without closing (a crash, the app was stopped, the power went), the next start asks before it
// reopens the unsaved circuits it kept (state/autosave.ts). This is the pure part: the copies put aside by "Start fresh"
// (kept for KEEP_DAYS, then dropped), merging the copies a start would reopen, and the words of the question.
// No imports: node tests load this file as it is.

/** How long "Start fresh" keeps the unsaved copies for File > Recover unsaved circuits. */
export const KEEP_DAYS = 7;
export const KEEP_MS = KEEP_DAYS * 86_400_000;

/** One kept circuit, as the autosave copy holds it. */
export interface CopyDoc { title: string; path: string | null; text: string; sheetFiles?: string[]; base?: string }
/** The copies one "Start fresh" put aside: `time` when they were written, `until` when they are dropped. */
export interface KeptSet { time: number; until: number; docs: CopyDoc[] }

const isDoc = (d: unknown): d is CopyDoc => !!d && typeof (d as CopyDoc).text === 'string' && typeof (d as CopyDoc).title === 'string';

/** The kept sets in storage that are still in their time (anything damaged or older counts as nothing). */
export function parseKept(raw: string | null | undefined, now = Date.now()): KeptSet[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  const sets = (v as { sets?: unknown })?.sets;
  if (!Array.isArray(sets)) return [];
  const out: KeptSet[] = [];
  for (const s of sets) {
    const until = Number(s?.until), time = Number(s?.time);
    if (!Number.isFinite(until) || until <= now || !Array.isArray(s?.docs)) continue;
    const docs = (s.docs as unknown[]).filter(isDoc);
    if (docs.length) out.push({ time: Number.isFinite(time) ? time : 0, until, docs });
  }
  return out;
}

/** The text to store: the sets still in time plus `set`. */
export function addKept(raw: string | null | undefined, set: KeptSet, now = Date.now()): string {
  return JSON.stringify({ v: 1, sets: [...parseKept(raw, now), set] });
}

/** The circuit text in one form (the session keeps it compact, the autosave copy as the file is written). */
const same = (t: string) => { try { return JSON.stringify(JSON.parse(t)); } catch { return t; } };
/** `a` then the circuits of `b` that are not already in `a` (the same circuit: two tabs' copies of one example, or a copy
 *  that is also in the session). */
export function mergeDocs(a: CopyDoc[], b: CopyDoc[]): CopyDoc[] {
  const seen = new Set(a.map(d => same(d.text)));
  const out = [...a];
  for (const d of b) { const k = same(d.text); if (!seen.has(k)) { seen.add(k); out.push(d); } }
  return out;
}

/** The words of the question. `titles`: the unsaved circuits, `when`: the time of their copies, as the user reads it. */
export function crashQuestion(titles: string[], when: string): { title: string; what: string; choice: string } {
  const n = titles.length;
  const names = n <= 4 ? titles.join(', ') : `${titles.slice(0, 4).join(', ')} and ${n - 4} more`;
  return {
    title: 'BetterSPICE did not close properly',
    what: `Last time BetterSPICE ended without closing (a crash, the app was stopped, or the computer lost power). ${n === 1 ? 'One circuit had' : `${n} circuits had`} unsaved edits: ${names}. The copies are from ${when}.`,
    choice: `Reopen brings back the circuits that were open, with their unsaved edits. Start fresh opens a blank sheet and keeps the copies for ${KEEP_DAYS} days: File > Recover unsaved circuits reopens them.`,
  };
}
