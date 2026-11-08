// Drives the energy meter (editor/energy.ts) from the live frame while the Energy view is on, and publishes the ledger
// at 10 Hz for the panel. Costs nothing when the view is off: the effect only reads two signals.
import { effect, signal, untracked } from '@preact/signals';
import * as S from './sim';
import * as C from './circuit';
import { EnergyMeter, type Ledger } from '../editor/energy';
import { energyAverage, energyView } from '../editor/signals';

export const meter = new EnergyMeter();
/** The ledger the panel shows (null: view off, or no frame yet). */
export const ledger = signal<Ledger | null>(null);
/** Loads picked by hand this session (the ledger's Load toggle). Not saved with the circuit. */
export const loadOverride = signal<ReadonlyMap<string, boolean>>(new Map());
/** Callers that need the meter running without the view (get_energy). */
const demand = signal(0);

export function toggleLoad(id: string, isLoad: boolean) {
  const m = new Map(loadOverride.peek());
  m.set(id, isLoad);
  loadOverride.value = m;
}

let lastPub = 0, pubTimer: ReturnType<typeof setTimeout> | null = null;
function publish() {
  const now = performance.now();
  if (now - lastPub >= 100) { lastPub = now; ledger.value = meter.ledger(energyAverage.peek()); return; }
  if (!pubTimer) pubTimer = setTimeout(() => { pubTimer = null; lastPub = performance.now(); ledger.value = meter.ledger(energyAverage.peek()); }, 100);
}

effect(() => {
  const on = energyView.value, want = demand.value > 0, over = loadOverride.value;
  if (!on && !want) {
    untracked(() => { meter.plan = null; meter.reset(); if (ledger.peek()) ledger.value = null; });
    return;
  }
  const f = S.frame.value;
  if (!f) return;
  untracked(() => {
    const d = C.doc.peek();
    // a frame of another circuit (an edit or a tab switch in flight) has another part count: skip it
    if (f.pinI.length !== d.parts.length) return;
    meter.push(d, f, performance.now(), over);
    if (on) publish();
  });
});
effect(() => { energyAverage.value; if (energyView.peek()) untracked(() => { ledger.value = meter.ledger(energyAverage.peek()); }); });

/** The ledger for an agent: runs the meter for `ms` (the view need not be on) and returns it, averaged or instant. */
export async function sampleEnergy(ms = 800, average = true): Promise<Ledger | null> {
  demand.value++;
  try { await new Promise(r => setTimeout(r, ms)); return meter.ledger(average); }
  finally { demand.value--; }
}
