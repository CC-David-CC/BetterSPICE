// The calculators' session state: which calculator the window shows, each calculator's values, choices, solved field
// and units (kept for the session, also across a reload of the page), and the recent ones the picker offers on 1 to 3.
import { signal } from '@preact/signals';
import { CALCS } from './defs/index';
import type { CalcDef, CalcState, CalcSuggestion, Field } from './types';
import { openDialog } from '@/state/ui';

const SS = 'bs.calc.session', RECENT = 'bs.calc.recent';
interface Saved { id: string; states: Record<string, CalcState>; units: Record<string, Record<string, number>> }
function read(): Saved {
  try { const v = JSON.parse(sessionStorage.getItem(SS) || 'null'); if (v && typeof v === 'object' && v.states) return v; } catch { /* none */ }
  return { id: 'filter', states: {}, units: {} };
}
const saved = read();
const save = () => { try { sessionStorage.setItem(SS, JSON.stringify({ id: calcId.peek(), states: saved.states, units: saved.units })); } catch { /* session only */ } };

/** the calculator shown ('all': the overview of every calculator) */
export const calcId = signal<string>(saved.id);
/** bumped on every change of a calculator's state, so the window re-renders */
export const calcVersion = signal(0);

export const byId = (id: string) => CALCS.find(d => d.id === id);
export const visible = (x: { when?: (s: CalcState) => boolean }, s: CalcState) => !x.when || x.when(s);
const lastSolvable = (d: CalcDef, s: CalcState) => [...d.fields].reverse().find(f => f.solvable && visible(f, s))?.key;

export function defaultState(d: CalcDef): CalcState {
  const s: CalcState = { v: Object.fromEntries(d.fields.map(f => [f.key, f.value])), c: Object.fromEntries((d.choices ?? []).map(c => [c.key, c.value])) };
  s.solve = d.solveDefault ?? lastSolvable(d, s);
  return s;
}
/** a state whose solved field is shown (a choice can hide it: RC -> RL hides C) */
function fixSolve(d: CalcDef, s: CalcState): CalcState {
  const f = d.fields.find(x => x.key === s.solve);
  if (f && f.solvable && visible(f, s)) return s;
  const want = d.solveDefault && d.fields.find(x => x.key === d.solveDefault && x.solvable && visible(x, s)) ? d.solveDefault : lastSolvable(d, s);
  return { ...s, solve: want };
}
export function stateOf(d: CalcDef): CalcState {
  const s = saved.states[d.id];
  const base = defaultState(d);
  if (!s) return base;
  // a value or choice the def no longer has is dropped, a new one gets its default
  return fixSolve(d, { v: { ...base.v, ...Object.fromEntries(Object.entries(s.v ?? {}).filter(([k, v]) => k in base.v && typeof v === 'number' && isFinite(v))) }, c: { ...base.c, ...Object.fromEntries(Object.entries(s.c ?? {}).filter(([k]) => k in base.c)) }, solve: s.solve ?? base.solve });
}
export function setState(d: CalcDef, s: CalcState) { saved.states[d.id] = fixSolve(d, s); save(); calcVersion.value++; }
export function resetState(d: CalcDef) { delete saved.states[d.id]; delete saved.units[d.id]; save(); calcVersion.value++; }

/** the unit a field is shown in (multiplier): the user's pick, else the best one for the value */
export function unitOf(d: CalcDef, f: Field, v: number): number {
  const u = f.units;
  if (!u?.length) return 1;
  const pick = saved.units[d.id]?.[f.key];
  if (pick && u.some(x => x[1] === pick)) return pick;
  const a = Math.abs(v);
  if (!(a > 0) || !isFinite(a)) return u.find(x => x[1] === 1)?.[1] ?? u[0][1];
  let best = u[0][1];
  for (const [, m] of [...u].sort((x, y) => x[1] - y[1])) if (a >= m * 0.9995) best = m;
  return best;
}
export function setUnit(d: CalcDef, key: string, mult: number) { (saved.units[d.id] ??= {})[key] = mult; save(); calcVersion.value++; }

/* ---------------------------------------------------------------- recent */
export function recentIds(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT) || '[]'); return Array.isArray(v) ? v.map(String).filter(id => byId(id)).slice(0, 3) : []; } catch { return []; }
}
function remember(id: string) { try { localStorage.setItem(RECENT, JSON.stringify([id, ...recentIds().filter(x => x !== id)].slice(0, 3))); } catch { /* session only */ } }

/* ---------------------------------------------------------------- open */
/** Show a calculator in the window (and open it), with the values a selection suggested. */
export function openCalc(id: string, preset?: CalcSuggestion | null) {
  const d = byId(id);
  if (!d && id !== 'all') return;
  if (d) {
    remember(id);
    if (preset) {
      const s = stateOf(d);
      setState(d, { v: { ...s.v, ...(preset.v ?? {}) }, c: { ...s.c, ...(preset.c ?? {}) }, solve: preset.solve ?? s.solve });
      // values the selection brought in are shown in their own best unit
      for (const k of Object.keys(preset.v ?? {})) if (saved.units[d.id]) delete saved.units[d.id][k];
    }
  }
  calcId.value = id;
  save();
  openDialog('calc');
}
/** where the picker returns to on Esc (opened from the calculator window) */
export const pickerFrom = signal<'calc' | null>(null);
export function openPicker(from: 'calc' | null = null) { pickerFrom.value = from; openDialog('calcpick'); }
