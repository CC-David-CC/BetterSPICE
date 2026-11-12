// The wrap-up of a Simulate run in the window, after the engine is done: receiving a big result in pieces, reading it,
// drawing it. The Analysis view shows it as the last step with its own bar (a full bar with a spinner looked done).
import { signal } from '@preact/signals';

export interface RunPhase { label: string; done?: number; total?: number }
export const runPhase = signal<RunPhase | null>(null);
