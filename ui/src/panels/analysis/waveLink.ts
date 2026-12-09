// What the waveform plot and the signal list tell each other (Analysis view only; see WaveView `linked`).
import { signal } from '@preact/signals';

/** The trace the pointer is on in the signal list: the plot draws it thick. */
export const listHover = signal<string | null>(null);
/** The x (time) under the pointer on the plot, null when the pointer is elsewhere: the list shows each signal's value there. */
export const plotHoverX = signal<number | null>(null);

/** The data type of a trace (or several) dragged between the charts of the Analysis plot, from a legend chip or the signal
 *  list. The data is one name or a JSON array of names (parseDrop). */
export const AN_DRAG = 'application/x-bs-an-trace';
export function parseDrop(d: string): string[] {
  if (d.startsWith('[')) { try { const a = JSON.parse(d); if (Array.isArray(a)) return a.filter((x): x is string => typeof x === 'string'); } catch { /* a name */ } }
  return d ? [d] : [];
}
/** The traces picked in the signal list (Shift / Ctrl click): dragged together, and what Delete takes off. */
export const selTraces = signal<string[]>([]);
/** The trace nearest the pointer on the plot (within a few pixels), null when none. */
export const plotHot = signal<string | null>(null);
/** A trace is being dragged: the "Drop here for a new pane" strip under the last pane shows. */
export const anDragging = signal(false);
