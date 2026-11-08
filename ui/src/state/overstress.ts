// Standing overstress warnings in the live view. Every refresh of the readings, the parts over a rating they carry and any
// diode or LED straight across an ideal source become warnings (editor/overstress.ts), which the Diagnostics panel, the
// status badge, the tag on the part and the canvas pulse (editor.ts drawOverPower) all read through sim.diags.
//
// A reading that goes over for a moment (a pulsed load) would flicker the row on and off, so a warning stays for HOLD_MS
// after the last frame that showed it, and then goes by itself (also while the run is paused, by a timer).
import { effect } from '@preact/signals';
import { doc } from './circuit';
import { readings, stressDiags } from './sim';
import { topology } from './circuit';
import { overstress } from '../editor/overstress';
import type { Diag } from '../engine/types';

const HOLD_MS = 2500;
const held = new Map<string, { d: Diag; until: number }>();
let timer: ReturnType<typeof setTimeout> | undefined;

const key = (d: Diag) => `${d.code}|${d.parts.join(',')}`;
const same = (a: Diag[], b: Diag[]) => a.length === b.length && a.every((d, i) => d.message === b[i].message && key(d) === key(b[i]));

function refresh() {
  const now = Date.now();
  const d = doc.peek(), r = readings.peek(), t = topology.peek();
  const found = overstress(d.parts, id => { const x = r[id]; return x ? { v: x.v, i: x.i, p: x.p } : null; }, (i, pin) => t.pinNets[i]?.[pin]);
  for (const x of found) held.set(key(x), { d: x, until: now + HOLD_MS });
  const live = new Set(d.parts.map(p => p.id));
  for (const [k, h] of held) if (h.until < now || !h.d.parts.every(id => live.has(id))) held.delete(k);
  const out = [...held.values()].map(h => h.d);
  if (!same(out, stressDiags.peek())) stressDiags.value = out;
  clearTimeout(timer);
  if (held.size) timer = setTimeout(refresh, 400);
}

let started = false;
/** Start watching the readings (once). */
export function startOverstress() {
  if (started) return;
  started = true;
  effect(() => { readings.value; doc.value; refresh(); });
}
