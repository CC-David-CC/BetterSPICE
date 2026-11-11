// "What's new": the new features of each version, shown once on the first start after the version changed
// (WhatsNewDialog.tsx), and from Help > What's new. Newest version first. Plain English, one short sentence or two per item.
// A version without an entry here (a patch release) shows nothing and is only remembered as seen.

export interface WhatsNewItem { title: string; text: string }
export interface Release { version: string; items: WhatsNewItem[] }

export const WHATS_NEW: Release[] = [
  {
    version: '0.4.0',
    items: [
      { title: 'A new live look', text: 'One voltage scale from 1 mV to 1 kV: pale yellow to green at 48 V, blue past 50 V, red to purple for negative. Current dots grow into dashes with the current. View > Live look switches back to Classic at any time.' },
      { title: 'The library, redesigned', text: 'Every group is one block with its symbols and its vendor models apart. Each model shows once, and Show all models opens the whole group with search.' },
      { title: 'A better Inspector', text: 'Values sit in groups (Levels, Timing, Edges), the arrow keys nudge the focused value (Shift ten times, Ctrl a tenth) and a changed value has a reset to its default. Every slider stays.' },
      { title: 'Probe suggestions', text: 'A circuit without probes suggests a few in the empty scope, once per circuit. You can turn it off.' },
      { title: 'Auto maximum step', text: 'Simulate picks the maximum step from the circuit (its sources and time constants) and says why under the field. A value you type still wins.' },
      { title: 'A start-up kick for oscillators', text: 'An oscillator that sits exactly balanced, and would wait for noise, can get a few microvolts on one input at the start. Kick it once, or always.' },
      { title: 'Threads, said plainly', text: 'The status bar says that a transient runs step by step on one thread, and that parameter steps and tolerance runs use many.' },
    ],
  },
];

/** "0.4.0" from "v0.4.0", "0.4.0-beta", "0.4.0 (browser)". Empty when there is no version in it. */
export function plainVersion(v: string | null | undefined): string {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(v ?? '');
  return m ? `${+m[1]}.${+m[2]}.${+m[3]}` : '';
}

/** The notes of a version, if it has any. */
export function notesFor(version: string): Release | null {
  const v = plainVersion(version);
  return WHATS_NEW.find(r => r.version === v) ?? null;
}

/** a.b.c order: negative when `a` is older than `b` */
function cmpVersion(a: string, b: string): number {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** What to show at a start: the newest notes after the version seen last, up to `current`, else nothing. A patch release
 *  without notes shows nothing after its own minor version (0.4.0 to 0.4.1), and one that skipped a version with notes
 *  shows those (0.3.8 or an install from before the notes to 0.4.1: the 0.4.0 notes, which it never showed). */
export function toShowAtStart(seen: string | null, current: string): Release | null {
  const cur = plainVersion(current), was = plainVersion(seen);
  if (!cur || was === cur) return null;
  return WHATS_NEW.find(r => cmpVersion(r.version, cur) <= 0 && (!was || cmpVersion(r.version, was) > 0)) ?? null;
}
