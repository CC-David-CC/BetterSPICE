// Library entries offered in the command palette: symbols, models and examples.
import { editor } from '@/shell/adapters';
import { CATEGORIES } from './categories';
import { filterModels } from './catalog';
import { examples, openExample } from '@/panels/examples/data';

export interface PaletteItem { id: string; label: string; path: string; hotkey?: string; run: () => void }

export function searchPaletteExtras(q: string): PaletteItem[] {
  const ql = q.trim().toLowerCase();
  if (ql.length < 2) return [];
  const out: PaletteItem[] = [];
  for (const c of CATEGORIES) for (const v of c.variants) {
    if (`${v.label} ${c.label}`.toLowerCase().includes(ql) || ql.split(/\s+/).every(t => `${v.label} ${c.label}`.toLowerCase().includes(t)))
      out.push({ id: `sym:${c.id}:${v.label}`, label: `Place ${v.label}`, path: c.label, run: () => editor.place(v.type, v.variant) });
  }
  for (const m of filterModels(q, null, ['All']).slice(0, 25))
    out.push({ id: `model:${m.mpn}`, label: `${m.mpn} · ${m.desc}`, path: `Model · ${m.dialect}`, run: () => editor.place(m.type, m.variant, m.mpn) });
  for (const e of examples.value.filter(e => e.name.toLowerCase().includes(ql)).slice(0, 10))
    out.push({ id: `ex:${e.path}`, label: `Open example: ${e.name}`, path: e.category, run: () => openExample(e, false) });
  return out;
}
