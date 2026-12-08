// Inspector "Live values": everything the simulation knows about one part, refreshed with the readouts (4 Hz live, or
// the moment under the scope's playhead while paused). The rows come from liveRows.ts (shared with the pinned live
// values cards on the schematic): the device's own quantities, the power it takes, every pin's voltage and current,
// and the engine's extra readouts for it.
import { signal } from '@preact/signals';
import { readoutFrame } from '@/state/sim';
import { eng } from '@/shell/format';
import type { BscPart } from '@/engine/types';
import { rememberPref } from '@/state/ui';
import { qtyProbe, probeOnce } from '@/editor/menu';
import { liveSet, showRow, type Row } from './liveRows';

/** Folded or open, for every part (the inspector remounts on each selection) and remembered with the view prefs. */
const liveOpen = signal(true);
rememberPref('liveValuesOpen', liveOpen, v => typeof v === 'boolean');

export function LiveValues({ part }: { part: BscPart }) {
  const open = liveOpen.value, setOpen = (v: boolean) => { liveOpen.value = v; };
  const f = readoutFrame.value;
  const ls = liveSet(part, f);
  if (!f || !ls) return null;
  const rows: Row[] = [...ls.dev];
  ls.pins.forEach(p => rows.push({ label: `V ${p.name}`, value: p.v, unit: 'V', title: 'Pin voltage against ground' }));
  ls.pins.forEach(p => rows.push({ label: `I ${p.name}`, value: p.i, unit: 'A', title: 'Current into the part at this pin' }));
  // the model's own readouts: each is a physical quantity the part reports; a click probes it, its value then shows
  // beside the part and on the scope
  rows.push(...ls.extra);
  const show = showRow;
  return (
    <div class={'insp-live insp-sec' + (open ? ' open' : '')}>
      <button type="button" class="insp-sec-h insp-live-h" aria-expanded={open} onClick={() => setOpen(!open)}><svg class="insp-chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2 6.5 5 3.5 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" /></svg>Live values<span class="insp-live-t">{eng(f.t, 's')}</span></button>
      {open && <dl class="insp-live-g">
        {rows.map((x, i) => <div key={`${i}:${x.label}`} class={(x.label.length > 18 ? 'wide' : '') + (x.key ? ' insp-live-q' : '') || undefined} title={x.title ?? (typeof x.value === 'number' && x.unit ? eng(x.value, x.unit, 6) : undefined)}
          {...(x.key ? { role: 'button', tabIndex: 0, onClick: () => probeOnce(qtyProbe(part.id, x.key!)), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); probeOnce(qtyProbe(part.id, x.key!)); } } } : {})}><dt>{x.label}</dt><dd>{show(x)}</dd></div>)}
      </dl>}
    </div>
  );
}
