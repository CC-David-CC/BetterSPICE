// Notices about the models of the open sheet's parts (a retired catalog model, a vendor model the live view has no fit
// for). Filled by panels/library/modelNotices.ts; shown with every other diagnostic (state/sim.ts `diags`).
import { signal } from '@preact/signals';
import type { Diag } from '../engine/types';

export const modelDiags = signal<Diag[]>([]);
