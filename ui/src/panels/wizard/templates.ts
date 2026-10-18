// Part Wizard templates: parts/templates/*.json from the repo (AG5, docs/BSPART.md §12), bundled samples as fallback.
import { signal } from '@preact/signals';

export type Col = 'min' | 'typ' | 'max';
export interface TField {
  key: string; label: string; symbol?: string; unit: string; columns: Col[]; required?: boolean; group: string;
  range?: [number, number]; conditions?: string[]; datasheet_hint?: string;
}
export interface TCurve { key: string; label: string; x: string; x_unit: string; y_unit: string; group?: string; datasheet_hint?: string }
export interface Template {
  template: number; name: string; kind: string; label: string; device: string; reg_kind?: string;
  groups: string[]; pins: string[]; fields: TField[]; curves?: TCurve[];
}

const repo = import.meta.glob('../../../../parts/templates/*.json', { import: 'default' });
const bundled = import.meta.glob('../../shell/samples/templates/*.json', { import: 'default', eager: true }) as Record<string, Template>;

export const templates = signal<Template[]>(sortT(Object.values(bundled)));
export const templatesSource = signal<'sample' | 'repo'>('sample');

function sortT(l: Template[]) { return [...l].sort((a, b) => a.label.localeCompare(b.label)); }

let loaded = false;
export async function loadTemplates() {
  if (loaded) return; loaded = true;
  const keys = Object.keys(repo).filter(k => !k.endsWith('/index.json'));
  if (!keys.length) return;
  try {
    const list = (await Promise.all(keys.map(k => repo[k]()))) as Template[];
    const ok = list.filter(t => t && Array.isArray(t.fields) && t.name);
    if (ok.length) { templates.value = sortT(ok); templatesSource.value = 'repo'; }
  } catch { /* keep bundled */ }
}

/** docs/BSPART.md §12: group → section. */
export function sectionOf(group: string): 'thermal' | 'noise' | 'package' | 'electrical' {
  if (group === 'Thermal') return 'thermal';
  if (group === 'Noise and ripple') return 'noise';
  if (group === 'Package') return 'package';
  return 'electrical';
}
