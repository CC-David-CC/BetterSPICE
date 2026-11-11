// State of the Analysis view's plot options. Module signals, not component state, so they survive switching the
// analysis kind, the Split / Analysis mode and the pop-out window. Display choices apply to every kind; the trace
// choices (hidden, renamed, coloured, removed) belong to one kind, since each kind names its traces its own way.
import type { Limits } from '../scope/scale-limits';
import { signal } from '@preact/signals';
import { onChange } from '@/state/circuit';
import { rememberPref } from '@/state/ui';
import type { AnalysisKind } from './types';
import { EMPTY_OV, type AnScale, type TraceOv } from './view-options';

export const anCursors = signal(false);
/** one pane per unit (the toolbar toggle) */
export const anSplit = signal(true);
/** one pane per trace */
export const anStacked = signal(false);
/** currents next to voltages: their own pane or over the voltages on a second axis at the right */
export const anCurrents = signal<'own' | 'overlay'>('own');
export const anStats = signal(false);
export const anScale = signal<AnScale>('auto');
/** Fit Y, as on the live scope: with Auto scale the vertical axis follows the time window you zoom to. Off keeps the axis of the
 *  whole run. Kept per viewer. */
export const anFitY = signal(true);
rememberPref('anFitY', anFitY, v => typeof v === 'boolean');
/** bump to fit the vertical axis to the view now (drops a vertical zoom made with a box) */
export const anFitYNow = signal(0);
export function setFitY(on: boolean) { anFitY.value = on; anFitYNow.value++; }
/** min and max typed by hand, per unit (scale mode manual) */
export const anLimits = signal<Limits>({});
/** ranges frozen by "Fix current scale" ("<kind>|<pane key>") */
export const anHeld = new Map<string, [number, number]>();

/** The transient plot's playhead (run time; null = none). The plot, the Go to box and the readouts on the schematic share it. */
export const anPlayhead = signal<number | null>(null);

export const anTraces = signal<Partial<Record<AnalysisKind, TraceOv>>>({});
export const ovOf = (k: AnalysisKind): TraceOv => anTraces.value[k] ?? EMPTY_OV;
export function setOv(k: AnalysisKind, patch: Partial<TraceOv>) {
  anTraces.value = { ...anTraces.peek(), [k]: { ...(anTraces.peek()[k] ?? EMPTY_OV), ...patch } };
}
export function setScaleMode(m: AnScale) { anHeld.clear(); anScale.value = m; }

// another circuit: its trace names are different ones
let lastRoot: unknown = null;
onChange(e => {
  if (e.kind !== 'load') return;
  anHeld.clear();
  if (e.root === lastRoot) return;
  lastRoot = e.root;
  anTraces.value = {};
});
