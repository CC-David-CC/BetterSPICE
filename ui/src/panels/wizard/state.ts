// Part Wizard state, persisted to localStorage so "progress is saved".
import { signal, effect } from '@preact/signals';
import type { Col } from './templates';
import type { SymbolDoc } from '@/editor/symbols/usersym';

export interface FieldVal { min?: string; typ?: string; max?: string; page?: string }
export interface PinRow { number: string; name: string; function: string }
export interface WizState {
  step: number;
  template: string | null;
  identity: { mpn: string; manufacturer: string; family: string; description: string; datasheetUrl: string; datasheetFile: string };
  values: Record<string, FieldVal>;
  pkg: { name: string; mounting: 'smd' | 'tht' | 'other'; pins: PinRow[] };
  spice: { file: string; dialect: 'spice3' | 'pspice' | 'ltspice' | 'hspice'; subckt: string; encrypted: boolean };
  curves: Record<string, string>; // "x y; x y" text per curve key
  /** custom symbol from the symbol editor (written as the .bspart `symbol` section) */
  symbol?: SymbolDoc | null;
  focus: string | null;
}

export const STEPS = ['Part type', 'Identity', 'Electrical', 'Pins and package', 'Thermal', 'Model and verify', 'Save'] as const;

const empty = (): WizState => ({
  step: 0, template: null,
  identity: { mpn: '', manufacturer: '', family: '', description: '', datasheetUrl: '', datasheetFile: '' },
  values: {}, pkg: { name: '', mounting: 'smd', pins: [] },
  spice: { file: '', dialect: 'spice3', subckt: '', encrypted: false }, curves: {}, focus: null,
});

const KEY = 'bs.partWizard.v1';
function load(): WizState {
  try { const s = localStorage.getItem(KEY); if (s) return { ...empty(), ...JSON.parse(s) }; } catch { /* storage unavailable */ }
  return empty();
}
export const wiz = signal<WizState>(load());
effect(() => { const v = wiz.value; try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } });

export function patch(p: Partial<WizState>) { wiz.value = { ...wiz.value, ...p }; }
export function setValue(key: string, col: Col | 'page', v: string) {
  const cur = wiz.value.values[key] ?? {};
  wiz.value = { ...wiz.value, values: { ...wiz.value.values, [key]: { ...cur, [col]: v } } };
}
export function resetWizard() { wiz.value = empty(); }
