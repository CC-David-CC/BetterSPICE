// Part Wizard templates: parts/templates/*.json from the repo (AG5, docs/BSPART.md §12), bundled samples as fallback.
import { signal } from '@preact/signals';

export type Col = 'min' | 'typ' | 'max';
export interface TField {
  key: string; label: string; symbol?: string; unit: string; columns: Col[]; required?: boolean; group: string;
  range?: [number, number]; conditions?: string[]; datasheet_hint?: string;
}
export interface TCurve { key: string; label: string; x: string; x_unit: string; y_unit: string; group?: string; datasheet_hint?: string }
export interface Template {
  template: number; name: string; kind: string; label: string;
  /** device type ('' for generic.device, whose part names it in model.live.device) */
  device: string; reg_kind?: string;
  /** device variants the part can be (relay contact forms, sensor kinds, ...) and their pin lists */
  variants?: string[]; pins_by_variant?: Record<string, string[]>;
  /** generic.device: every device type the part may simulate as */
  devices?: string[];
  groups: string[]; pins: string[]; fields: TField[]; curves?: TCurve[];
}

const repo = import.meta.glob(['../../../../parts/templates/*.json', '../../../../parts/templates/ext/*.json'], { import: 'default' });
const bundled = import.meta.glob('../../shell/samples/templates/*.json', { import: 'default', eager: true }) as Record<string, Template>;

export const templates = signal<Template[]>(sortT(Object.values(bundled)));
export const templatesSource = signal<'sample' | 'repo'>('sample');

function sortT(l: Template[]) { return [...l].sort((a, b) => a.label.localeCompare(b.label)); }

export interface IndexEntry { name: string; kind: string; label: string; device: string; fields: number; file: string }

let loading: Promise<void> | null = null;
/** Loads every template listed in parts/templates/index.json (top level and ext/), falling back to the bundled set.
 *  Every caller waits for the same load (editing a part needs the full set, not the bundled samples). */
export function loadTemplates(): Promise<void> {
  if (!loading) loading = loadAll();
  return loading;
}
async function loadAll() {
  const key = (f: string) => Object.keys(repo).find(k => k.endsWith('/parts/templates/' + f));
  const idxKey = key('index.json');
  try {
    let files: string[];
    if (idxKey) files = ((await repo[idxKey]()) as IndexEntry[]).map(e => e.file);
    else files = Object.keys(repo).filter(k => !k.endsWith('/index.json')).map(k => k.split('/parts/templates/')[1]);
    const list = (await Promise.all(files.map(f => { const k = key(f); return k ? repo[k]().catch(() => null) : Promise.resolve(null); }))) as (Template | null)[];
    // one template per kind (parts/templates and parts/templates/ext both carry fuse and relay)
    const seen = new Set<string>();
    const ok = list.filter((t): t is Template => !!t && Array.isArray(t.fields) && !!t.name).filter(t => !seen.has(t.kind) && !!seen.add(t.kind))
      .map(t => ({ ...t, device: t.device ?? '', pins: Array.isArray(t.pins) ? t.pins : [] }));
    if (ok.length) { templates.value = sortT(ok); templatesSource.value = 'repo'; }
  } catch { /* keep bundled */ }
}

/** Taxonomy family of a template: listed in a subcategory's templates, else by kind prefix, else by device type. */
const KIND_FAMILY: Record<string, string> = {
  passive: 'passives', source: 'sources', diode: 'diodes', thyristor: 'diodes', transistor: 'transistors', analog: 'analog', regulator: 'power',
  power: 'power', electromech: 'electromech', protection: 'protection', opto: 'opto', sensor: 'sensors', logic: 'logic', digital: 'logic',
  interface: 'interface', timing: 'timing', converter: 'mixed', mixed: 'mixed', mcu: 'mcu', memory: 'mcu', connector: 'connectors',
  mechanical: 'connectors', rf: 'rf', audio: 'audio', motor: 'motors', actuator: 'motors', display: 'displays',
};
export function familyOf(t: Template, fams: { id: string; label: string; subcategories: { templates?: string[]; parts: { type: string }[] }[] }[]): { id: string; label: string } {
  for (const f of fams) if (f.subcategories.some(s => s.templates?.includes(t.name))) return f;
  const byKind = fams.find(f => f.id === KIND_FAMILY[t.kind.split('.')[0]]);
  if (byKind) return byKind;
  for (const f of fams) if (f.subcategories.some(s => s.parts.some(p => p.type === t.device))) return f;
  return { id: 'other', label: 'Other' };
}

/** docs/BSPART.md §12: group → section. */
export function sectionOf(group: string): 'thermal' | 'noise' | 'package' | 'electrical' {
  if (group === 'Thermal') return 'thermal';
  if (group === 'Noise and ripple') return 'noise';
  if (group === 'Package') return 'package';
  return 'electrical';
}
