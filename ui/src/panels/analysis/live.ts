// The plot of a long Simulate transient while it runs (desktop app): adapters.ts asks the native engine for the run so
// far every second (desktop simulate_live, thinned to what a plot needs) and puts it here as a transient result; the
// Analysis view draws it, marked as in progress, until the full result replaces it.
import { signal } from '@preact/signals';
import type { AnalysisResult } from './types';

/** The run so far: a transient result whose last sample is at `upTo` of `stop` (its time axis ends with a NaN point at
 *  `stop`, so the plot keeps the whole run's time axis and the traces grow along it). Null when no run is in flight. */
export type LiveResult = AnalysisResult & { live: { upTo: number; stop: number; engine: string } };
export const liveResult = signal<LiveResult | null>(null);
/** Off: Simulate shows only the progress bar until the result (the exe QA script times the run both ways). */
export const liveView = signal(true);

/** Slices of the run's time the live plot keeps (two points each: the lowest and highest value). */
export const LIVE_SLICES = 2000;
/** Time between two looks at the run (ms). */
export const LIVE_EVERY = 1000;
