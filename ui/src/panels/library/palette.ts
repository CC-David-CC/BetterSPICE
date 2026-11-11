// Library entries offered in the command palette: symbols, models and examples.
import { placeOrTurn } from './place';
import { CATEGORIES } from './categories';
import { families, partInfo, tilesOf } from './taxonomy';
import { filterModels, ensureAll, loadCatalog } from './catalog';
import { examples, openExample } from '@/panels/examples/data';
import { placeModel } from '@/panels/model/ModelDialog';

export interface PaletteItem { id: string; label: string; path: string; hotkey?: string; run: () => void; disabled?: boolean }

/** Every placeable symbol once, under the name the library shows it by: the library's tiles (one Switch, one Relay, their
 *  variants as "Switch, toggle"), then the built-in parts the taxonomy does not list. */
function symbolEntries(): { label: string; path: string; type: string; variant?: string }[] {
  const out: { label: string; path: string; type: string; variant?: string }[] = [];
  const seen = new Set<string>(), names = new Set<string>();
  const add = (label: string, path: string, type: string, variant?: string) => {
    const k = `${type}|${variant ?? ''}`;
    if (seen.has(k)) return;
    seen.add(k); names.add(label.toLowerCase());
    out.push({ label, path, type, variant });
  };
  for (const f of families.value) for (const s of f.subcategories) for (const t of tilesOf(s)) {
    const info = partInfo(t.p);
    if (!info.known) continue;
    const name = t.label ?? info.label;
    add(name, `${f.label} · ${s.label}`, t.p.type, t.p.variant);
    for (const a of t.alts ?? []) add(`${name}, ${a.label}`, `${f.label} · ${s.label}`, a.p.type, a.p.variant);
  }
  // built-in entries not in the taxonomy (and not a second part under a name already listed)
  for (const c of CATEGORIES) for (const v of c.variants) if (!names.has(v.label.toLowerCase())) add(v.label, c.label, v.type, v.variant);
  return out;
}

export function searchPaletteExtras(q: string): PaletteItem[] {
  const ql = q.trim().toLowerCase();
  if (ql.length < 2) return [];
  const out: PaletteItem[] = [];
  for (const v of symbolEntries()) {
    const hay = `${v.label} ${v.path}`.toLowerCase();
    if (hay.includes(ql) || ql.split(/\s+/).every(t => hay.includes(t)))
      out.push({ id: `sym:${v.type}:${v.variant ?? ''}`, label: `Place ${v.label}`, path: v.path, run: () => placeOrTurn(v.type, v.variant) });
  }
  // search the whole catalog, not just the kinds the library happened to open (results fill in as shards arrive)
  void loadCatalog().then(() => ensureAll());
  // the part gets what Assign model gives it (library file, fitted values, pin map); duplicate MPNs need distinct ids
  filterModels(q, null, ['All']).slice(0, 25).forEach((m, i) => {
    const warn = m.issue ? ' · cannot be simulated' : m.status === 'enc' ? ' · encrypted' : m.status === 'bad' ? ' · fails in ngspice' : '';
    out.push({ id: `model:${i}:${m.mpn}`, label: `${m.mpn} · ${m.desc}`, path: `Model · ${m.dialect}${warn}`, run: () => { void placeModel(m); } });
  });
  for (const e of examples.value.filter(e => e.name.toLowerCase().includes(ql)).slice(0, 10))
    out.push({ id: `ex:${e.path}`, label: `Open example: ${e.name}`, path: e.category, run: () => openExample(e, false) });
  return out;
}
