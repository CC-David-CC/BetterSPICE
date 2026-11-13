// Drives the energy meter (editor/energy.ts) while the Energy view is on (or an agent asks for the ledger), and publishes the
// ledger at 10 Hz for the panel. Costs nothing when the view is off: the effect only reads two signals.
//
// Two feeds. The frame the UI shows (about 60 a second) gives the wires and, when nothing better exists, the parts. The
// engine's own stored frames (engine/live/snaps.ts, as many as the scope's sample spacing gives, a hundred or two per
// refresh) give the parts: a switching circuit sampled once per animation frame shows the same few moments of its cycle
// again and again, and its averages come out several percent off. Averaged over the stored frames, weighted by the time
// between them, they come out right.
import { computed, effect, signal, untracked } from '@preact/signals';
import * as S from './sim';
import * as C from './circuit';
import { AVG_TAU, EnergyMeter, type Ledger } from '../editor/energy';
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

/** The paused scope's playhead is on a recorded moment: the Energy view shows that moment instead of the live values. */
const scrubbing = () => !S.running.peek() && S.scrubTime.peek() !== null;
let wasScrub = false;

let lastPub = 0, pubTimer: ReturnType<typeof setTimeout> | null = null;
function publish() {
  const now = performance.now();
  if (now - lastPub >= 100) { lastPub = now; ledger.value = meter.ledger(energyAverage.peek()); return; }
  if (!pubTimer) pubTimer = setTimeout(() => { pubTimer = null; lastPub = performance.now(); ledger.value = meter.ledger(energyAverage.peek()); }, 100);
}

/** run time of the newest stored frame the meter took in, and the wall time one last arrived */
let denseT = -Infinity, denseAt = -Infinity, polling = false;

async function poll() {
  // a paused scope playhead on an earlier moment: the figures are that moment's, nothing newer is taken in
  if (scrubbing()) return;
  if (polling) return;
  polling = true;
  try {
    const fs = await S.energyFrames(denseT, 4096);
    const d = C.doc.peek();
    // frames of this circuit only: an edit or a tab switch in flight has another part count
    const ok = fs ? fs.filter(f => f.pinI.length === d.parts.length) : [];
    if (!ok.length || !(energyView.peek() || demand.peek() > 0)) return;
    const rate = S.simRateNow() > 0 ? S.simRateNow() : S.speed.peek();
    const n = meter.pushDense(d, ok, AVG_TAU * rate, loadOverride.peek());
    if (n) { denseT = ok[ok.length - 1].t; denseAt = performance.now(); publish(); }
  } finally { polling = false; }
}

const active = computed(() => energyView.value || demand.value > 0);
// the engine's stored frames are fetched every 100 ms while the meter runs
effect(() => {
  if (!active.value) return;
  S.setEnergyFrames(true);
  const timer = setInterval(poll, 100);
  return () => { clearInterval(timer); S.setEnergyFrames(false); };
});
// the frame the UI shows: the wires, and the parts too while no stored frames arrive (paused, just edited)
effect(() => {
  const on = energyView.value, over = loadOverride.value;
  if (!active.value) {
    untracked(() => { meter.plan = null; meter.reset(); denseT = -Infinity; denseAt = -Infinity; if (ledger.peek()) ledger.value = null; });
    return;
  }
  const scrub = !S.running.value && S.scrubTime.value !== null;
  if (scrub) {
    // the moment under the playhead (the readouts' frame), as the Measurements table and the probe tags show it
    const sf = S.readoutFrame.value;
    if (sf) untracked(() => {
      const d = C.doc.peek();
      if (sf.pinI.length !== d.parts.length) return;
      wasScrub = true;
      meter.pushStill(d, sf, over);
      if (on) { lastPub = performance.now(); ledger.value = meter.ledger(energyAverage.peek()); }
    });
    return;
  }
  if (wasScrub) { wasScrub = false; untracked(() => { meter.reset(); denseT = -Infinity; denseAt = -Infinity; }); }
  const f = S.frame.value;
  // no frame: the run restarted or the circuit is being rebuilt. Start the figures over (the stored frames run ahead of the
  // display frame, so the time going back is not a sign of it)
  if (!f) { untracked(() => { meter.reset(); denseT = -Infinity; denseAt = -Infinity; }); return; }
  untracked(() => {
    const d = C.doc.peek();
    if (f.pinI.length !== d.parts.length) return;
    // while the circuit runs the parts come from the stored frames alone (mixing in the display frame, which runs ahead of them,
    // would send the averages back and forth); paused, or when none arrive, the display frame gives the parts
    const parts = !S.running.peek() || performance.now() - denseAt > 1500;
    meter.push(d, f, performance.now(), over, parts);
    if (on && parts) publish();
  });
});
effect(() => { energyAverage.value; if (energyView.peek()) untracked(() => { ledger.value = meter.ledger(energyAverage.peek()); }); });

/** The ledger for an agent: runs the meter for `ms` (the view need not be on) and returns it, averaged or instant. */
export async function sampleEnergy(ms = 800, average = true): Promise<Ledger | null> {
  demand.value++;
  try { await new Promise(r => setTimeout(r, ms)); return meter.ledger(average); }
  finally { demand.value--; }
}
