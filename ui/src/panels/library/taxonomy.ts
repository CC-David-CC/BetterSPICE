// Library taxonomy: ui/public/catalog/taxonomy.json (AG7, docs/CATEGORIES.md): families -> subcategories -> parts.
// Falls back to the built-in categories (categories.ts) when the file is missing.
import { signal } from '@preact/signals';
import { CATALOG } from '@/editor';
import { CATEGORIES } from './categories';

export type Level = 'exact' | 'behavioural' | 'pass-through' | 'placeholder';
export interface TaxPart { type: string; variant?: string }
export interface Subcategory {
  id: string; label: string; parts: TaxPart[]; hotkey: string | null; hotkey_suggested?: boolean | null;
  models: string[]; templates?: string[]; level: Level; status: string; note?: string;
}
export interface Family { id: string; label: string; summary?: string; subcategories: Subcategory[] }

/** Catalog shard kinds for a taxonomy model kind. */
const MODEL_KINDS: Record<string, string[]> = {
  mosfet: ['nmos', 'pmos'], bjt: ['npn', 'pnp'], ldo: ['regulator'], switcher: ['regulator'], regulator: ['regulator'], driver: ['other'],
  diode: ['diode'], zener: ['zener'], schottky: ['schottky'], led: ['led'], nmos: ['nmos'], pmos: ['pmos'], npn: ['npn'], pnp: ['pnp'],
  jfet: ['jfet'], opamp: ['opamp'], comparator: ['comparator'], reference: ['reference'], timer: ['timer'], logic: ['logic'],
};
export function shardKinds(models: string[]): string[] { return [...new Set(models.flatMap(m => MODEL_KINDS[m] ?? []))]; }

function fallback(): Family[] {
  return CATEGORIES.map(c => ({
    id: c.id, label: c.label, summary: c.summary,
    subcategories: [{ id: c.id, label: c.label, parts: c.variants.map(v => ({ type: v.type, variant: v.variant })), hotkey: null, models: c.modelCats, level: 'behavioural' as Level, status: 'engine', note: c.note }],
  }));
}

export const families = signal<Family[]>(fallback());
export const taxonomySource = signal<'builtin' | 'taxonomy'>('builtin');

let p: Promise<void> | null = null;
export function loadTaxonomy(): Promise<void> {
  return (p ??= (async () => {
    try {
      const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
      const r = await fetch(base + 'catalog/taxonomy.json');
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return;
      const j = await r.json();
      if (Array.isArray(j.families) && j.families.length) { families.value = withBuiltinParts(j.families); taxonomySource.value = 'taxonomy'; }
    } catch { /* keep built-in */ }
  })());
}

/** Parts the built-in categories list that a taxonomy file made before them does not (the transformer with windings and taps and its
 *  templates): added to the subcategory that holds the plain transformer. A regenerated taxonomy has them and nothing is added. */
function withBuiltinParts(fs: Family[]): Family[] {
  const mine = CATEGORIES.flatMap(c => c.variants).filter(v => v.type === 'xfmr_wdg');
  const has = (s: Subcategory, v: { type: string; variant?: string }) => s.parts.some(p => p.type === v.type && p.variant === v.variant);
  for (const f of fs) for (const s of f.subcategories) {
    if (s.id !== 'transformer' || !s.parts.some(p => p.type === 'xfmr')) continue;
    for (const v of mine) if (!has(s, v)) s.parts.push({ type: v.type, variant: v.variant });
  }
  return oneGenericIc(withSequential(withPowerFlags(fs)));
}

/** Power flags with a voltage (type `power`, tools in the library): next to the voltage sources, in a group of their own with
 *  the ground. A taxonomy file made before them has none; one that lists them is left alone. */
export const POWER_FLAGS: TaxPart[] = ['name', 'v5', 'v3v3', 'v12', 'vm12', 'vm5'].map(variant => ({ type: 'power', variant }));
function withPowerFlags(fs: Family[]): Family[] {
  const f = fs.find(x => x.id === 'sources');
  if (!f || f.subcategories.some(s => s.parts.some(p => p.type === 'power'))) return fs;
  const at = f.subcategories.findIndex(s => s.parts.some(p => p.type === 'gnd'));
  f.subcategories.splice(at < 0 ? f.subcategories.length : at, 0, {
    id: 'powerflags', label: 'Power flags and rails (VCC, VDD, supply)', parts: POWER_FLAGS.map(p => ({ ...p })), hotkey: null, models: [], level: 'exact', status: 'engine',
    note: 'A flag names a net (Shift+G). A flag with a voltage is an ideal DC source from its net to the main ground: place Rail +5V, or give any flag a voltage in the Inspector.',
  });
  return fs;
}

/** The engine's sequential parts (JK and T flip-flops, D and SR latches, with the D flip-flop): a "Sequential logic"
 *  group of the Logic family, after its flip-flops group. A taxonomy file made before these parts has no such group;
 *  one that already lists them is left alone. */
export const SEQUENTIAL: TaxPart[] = [{ type: 'jkff' }, { type: 'tff' }, { type: 'dlatch' }, { type: 'srlatch' }, { type: 'dff' }];
function withSequential(fs: Family[]): Family[] {
  const f = fs.find(x => x.id === 'logic');
  if (!f || f.subcategories.some(s => s.parts.some(p => p.type === 'jkff'))) return fs;
  const at = f.subcategories.findIndex(s => s.id === 'flipflops');
  f.subcategories.splice(at < 0 ? f.subcategories.length : at + 1, 0, {
    id: 'sequential', label: 'Sequential logic', parts: SEQUENTIAL.map(p => ({ ...p })), hotkey: null, models: [], level: 'behavioural', status: 'engine',
  });
  return fs;
}

/** One generic IC in the library: the Subcircuit / IC part (type subckt: pins and title you edit, a vendor .subckt you
 *  Assign, Move pins). The older "Generic (pinout)" box (chip, variant generic) is replaced by it in every subcategory
 *  that lists it, once per subcategory. Circuits that already hold a chip box keep it and open as before. */
export function oneGenericIc(fs: Family[]): Family[] {
  for (const f of fs) for (const s of f.subcategories) {
    if (!s.parts.some(p => p.type === 'chip' && p.variant === 'generic')) continue;
    const out: TaxPart[] = [];
    for (const p of s.parts) {
      const q: TaxPart = p.type === 'chip' && p.variant === 'generic' ? { type: 'subckt' } : p;
      if (!out.some(o => o.type === q.type && o.variant === q.variant)) out.push(q);
    }
    s.parts = out;
  }
  return fs;
}

/** Label and design symbol of a taxonomy part: the built-in drawing when one exists, else the editor's symbol. */
const builtin = new Map<string, { label: string; sym: string }>();
for (const c of CATEGORIES) for (const v of c.variants) { const k = `${v.type}|${v.variant ?? ''}`; if (!builtin.has(k)) builtin.set(k, { label: v.label, sym: v.sym }); }
export function partInfo(p: TaxPart): { label: string; sym: string; known: boolean } {
  const b = builtin.get(`${p.type}|${p.variant ?? ''}`);
  const info = CATALOG[p.type];
  const vname = p.variant ? info?.variants?.find(v => v.id === p.variant)?.name : undefined;
  const label = b?.label ?? (vname ? (vname.length < 18 ? vname : vname.split(/[,(]/)[0].trim()) : info?.name ?? p.type.replace(/_/g, ' '));
  return { label, sym: b?.sym ?? 'ic', known: !!info };
}

/** A library tile: a part, or one part that names its variants (one Switch, one Relay), each still placeable. */
export interface Tile { p: TaxPart; label?: string; alts?: { label: string; p: TaxPart }[] }
const same = (a: TaxPart, b: TaxPart) => a.type === b.type && (a.variant ?? '') === (b.variant ?? '');
/** Switch and relay tiles that were listed several times under near-equal names: one tile each, its variants named
 *  on it. A variant that is a pill is not repeated as a tile of the same group. */
const MERGED: { p: TaxPart; label: string; alts: [string, TaxPart][] }[] = [
  { p: { type: 'switch' }, label: 'Switch', alts: [['toggle', { type: 'sw', variant: 'toggle' }], ['push', { type: 'sw', variant: 'push_no' }], ['SPDT', { type: 'sw', variant: 'spdt' }]] },
  { p: { type: 'relay', variant: 'spdt' }, label: 'Relay', alts: [['SPST', { type: 'relay', variant: 'spst_no' }], ['SPDT', { type: 'relay', variant: 'spdt' }], ['latching', { type: 'relay_latch', variant: 'single_coil' }]] },
];
const tileCache = new WeakMap<TaxPart[], Tile[]>();
export function tilesOf(s: Subcategory): Tile[] {
  let t = tileCache.get(s.parts);
  if (t) return t;
  const merged = MERGED.filter(m => s.parts.some(p => same(p, m.p)));
  const hidden = (p: TaxPart) => merged.some(m => !same(p, m.p) && m.alts.some(([, a]) => same(a, p)));
  t = [];
  for (const p of s.parts) {
    if (hidden(p)) continue;
    const m = merged.find(x => same(x.p, p));
    t.push(m ? { p, label: m.label, alts: m.alts.map(([label, a]) => ({ label, p: a })) } : { p });
  }
  // the merged tile leads its group
  t.sort((a, b) => (b.alts ? 1 : 0) - (a.alts ? 1 : 0));
  tileCache.set(s.parts, t);
  return t;
}

export const LEVEL_LABEL: Record<Level, string> = { exact: 'Exact', behavioural: 'Behavioural', 'pass-through': 'Pass-through', placeholder: 'Placeholder' };
