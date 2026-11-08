// The timebase control (simulated seconds per real second): slider, value field and unit. Shared by the toolbar and the viewer.
import { computed, signal } from '@preact/signals';
import { useRef, useState } from 'preact/hooks';
import { showToast } from '@/state/ui';
import { parseValue } from '@/editor/inline';
import { speed, sim } from './adapters';

/** Timebase (simulated seconds per real second): 1 ps/s ... 10 s/s. The slider spans 1 ... 1000 of the chosen unit. */
const TB_UNITS: [string, number][] = [['ps', 1e-12], ['ns', 1e-9], ['µs', 1e-6], ['ms', 1e-3], ['s', 1]];
const TB_MIN = 1e-12, TB_MAX = 10;
/** the unit a timebase reads best in (1 ... 999 of it) */
function tbUnitFor(v: number): number {
  let u = TB_UNITS[0][1];
  for (const [, m] of TB_UNITS) if (v >= m * 0.9995) u = m;
  return u;
}
/** unit picked in the selector (or by typing a value with a prefix); kept while the timebase stays within 1 ... 1000 of it */
const tbPick = signal<number | null>(null);
export const tbUnit = computed(() => {
  const v = speed.value, u = tbPick.value;
  return u !== null && v >= u * 0.9995 && v <= u * 1000.5 ? u : tbUnitFor(v);
});
export const tbName = (u: number) => TB_UNITS.find(x => x[1] === u)?.[0] ?? 's';
/** clean float noise: 2e-9 stays 2e-9, not 2.0000000000000003e-9 */
const tbClean = (v: number) => Math.max(TB_MIN, Math.min(TB_MAX, Number(v.toPrecision(4))));
/** slider position (log10 of the value in the unit, 0 ... 3) -> value in the unit, snapped to 1 / 2 / 5 near each decade */
function snapMant(lg: number): number {
  const v = Math.pow(10, lg), dec = Math.pow(10, Math.floor(lg + 1e-9));
  for (const m of [1, 2, 5, 10]) if (Math.abs(v - m * dec) / (m * dec) < 0.04) return m * dec;
  return Number(v.toPrecision(2));
}
function setTimebase(v: number, unit?: number) {
  if (!(v > 0)) return;
  if (unit !== undefined) tbPick.value = unit;
  sim.setSpeed(tbClean(v));
}
/** "20" = 20 of the selected unit; "20n", "20 ns", "1e-8", "2m" are absolute and switch the unit */
function commitTimebase(text: string) {
  const t = text.replace(/\s+/g, '').replace(/\/s$/, '');
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(t)) { setTimebase(Number(t) * tbUnit.peek()); return; }
  // (a typo or a value of 0 or less is said; 5x was read as 5 s/s)
  const x = parseValue(t, 's');
  if (x > 0) setTimebase(x, tbUnitFor(Math.max(TB_MIN, Math.min(TB_MAX, x))));
  else showToast(`Timebase: "${text.trim()}" is not a time above zero; try 20, 500 ps, 2 µ or 10m.`, 5000);
}

function TimebaseInput() {
  const [edit, setEdit] = useState<string | null>(null);
  const cancelled = useRef(false);
  const u = tbUnit.value;
  const idle = String(Number((speed.value / u).toPrecision(4)));
  const shown = edit ?? idle;
  return <input class="simfield speed-in" aria-label="Simulated time per real second" value={shown} spellcheck={false}
    title="Type a value in the selected unit (20), or with a unit to switch to it (500 ps, 2 µ, 10m)"
    onFocus={e => { cancelled.current = false; setEdit(shown); (e.currentTarget as HTMLInputElement).select(); }}
    onInput={e => setEdit((e.currentTarget as HTMLInputElement).value)}
    onBlur={() => { const text = edit; setEdit(null); if (cancelled.current) { cancelled.current = false; return; } if (text !== null && text.trim() && text.trim() !== idle) commitTimebase(text); }}
    onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelled.current = true; setEdit(null); (e.currentTarget as HTMLInputElement).blur(); } e.stopPropagation(); }} />;
}

export function Timebase() {
  const u = tbUnit.value, hi = Math.log10(Math.min(1000, TB_MAX / u));
  return (
    <div class="speedgrp" role="group" aria-label="Simulation speed" title="Timebase: simulated time per real second (drag within the unit, pick the unit, or type a value)">
      <small>Timebase</small>
      <input type="range" class="speed-range" aria-label="Timebase slider" min={0} max={hi} step={0.005}
        value={Math.log10(speed.value / u)} onInput={e => setTimebase(snapMant(Number((e.currentTarget as HTMLInputElement).value)) * u, u)} />
      <TimebaseInput />
      <select class="simfield speed-unitsel" aria-label="Timebase unit" value={String(u)}
        onChange={e => { const nu = Number((e.currentTarget as HTMLSelectElement).value); setTimebase(Math.min(1000 * nu, Math.max(nu, (speed.peek() / u) * nu)), nu); }}>
        {TB_UNITS.map(([name, m]) => <option key={name} value={String(m)}>{name}</option>)}
      </select>
      <span class="speed-unit">/s</span>
    </div>
  );
}

