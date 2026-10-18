// Model catalog: loaded from ui/public/catalog/models.json (AG5) with a bundled sample as fallback.
import { signal, computed } from '@preact/signals';
import sample from '@/shell/samples/models.json';
import { CATEGORIES } from './categories';

export interface Model {
  mpn: string; desc: string; mfr: string; dialect: string;
  /** ok = verified, enc = encrypted / vendor-only, cv = converted dialect */
  status: 'ok' | 'enc' | 'cv';
  cat: string; type: string; variant?: string; file?: string;
  /** lower-case haystack for search */
  hay: string;
  /** index of the library category */
  ci: number;
}

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

const catIndex = new Map<string, number>();
CATEGORIES.forEach((c, i) => c.modelCats.forEach(m => catIndex.set(m, i)));
const typeToCat: Record<string, string> = { nmos: 'mosfet', pmos: 'mosfet', npn: 'bjt', pnp: 'bjt', njf: 'jfet', pjf: 'jfet', led: 'diode', reg: 'regulator', vref: 'reference', timer555: 'timer', opamp: 'opamp', comparator: 'comparator', cap: 'capacitor', ind: 'inductor', res: 'resistor', xfmr: 'transformer' };

export function normalise(r: Raw): Model {
  const mpn = str(r.mpn ?? r.name ?? r.model);
  const desc = str(r.desc ?? r.description ?? r.summary);
  const mfr = str(r.mfr ?? r.manufacturer ?? r.vendor);
  const dialect = str(r.dialect ?? r.format ?? 'SPICE');
  const type = str(r.type ?? r.kind ?? '');
  const cat = str(r.cat ?? r.category ?? typeToCat[type] ?? '').toLowerCase();
  const s = str(r.status ?? (r.verified === true ? 'ok' : r.encrypted ? 'enc' : 'ok'));
  const status = (s === 'enc' || s === 'encrypted' ? 'enc' : s === 'cv' || s === 'converted' ? 'cv' : 'ok') as Model['status'];
  const ci = catIndex.get(cat) ?? catIndex.get(typeToCat[type] ?? '') ?? -1;
  return { mpn, desc, mfr, dialect, status, cat, type, variant: str(r.variant) || undefined, file: str(r.file) || undefined, ci, hay: `${mpn} ${desc} ${mfr} ${dialect} ${cat}`.toLowerCase() };
}

export const models = signal<Model[]>((sample as Raw[]).map(normalise));
export const catalogSource = signal<'sample' | 'catalog'>('sample');

export async function loadCatalog() {
  const big = new URLSearchParams(location.search).get('bigcatalog');
  if (big) { models.value = synthBig(Number(big) || 50000); return; }
  try {
    const r = await fetch('/catalog/models.json');
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return;
    const j = await r.json();
    const arr: Raw[] = Array.isArray(j) ? j : Array.isArray(j.models) ? j.models : [];
    if (arr.length) { models.value = arr.map(normalise); catalogSource.value = 'catalog'; }
  } catch { /* keep sample */ }
}

/** Stress-test catalog (?bigcatalog=50000) for the virtualized list. */
function synthBig(n: number): Model[] {
  const base = models.value;
  const out: Model[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const b = base[i % base.length];
    out[i] = { ...b, mpn: `${b.mpn}-${(i / base.length) | 0}`, hay: `${b.hay} ${i}` };
  }
  return out;
}

export const countsByCat = computed(() => {
  const c = new Array(CATEGORIES.length).fill(0);
  for (const m of models.value) if (m.ci >= 0) c[m.ci]++;
  return c as number[];
});

// ---------- filters ----------
export const CHIPS = ['All', 'LTspice', 'PSpice', 'TI', 'ADI', 'HSPICE', 'Verified only'] as const;
export const chips = signal<string[]>(['All']);

export function toggleChip(c: string) {
  if (c === 'All') { chips.value = ['All']; return; }
  const cur = chips.value.filter(x => x !== 'All');
  const next = cur.includes(c) ? cur.filter(x => x !== c) : [...cur, c];
  chips.value = next.length ? next : ['All'];
}

const VENDOR_CHIPS: Record<string, string[]> = { TI: ['ti', 'texas instruments'], ADI: ['adi', 'analog devices', 'linear technology', 'maxim'] };

export function passesChips(m: Model, active: string[]): boolean {
  if (active.includes('All')) return true;
  if (active.includes('Verified only') && m.status !== 'ok') return false;
  const src = active.filter(a => a !== 'Verified only');
  if (!src.length) return true;
  const d = m.dialect.toLowerCase(), f = m.mfr.toLowerCase();
  return src.some(a => VENDOR_CHIPS[a] ? VENDOR_CHIPS[a].some(v => f === v || f.startsWith(v) || d === a.toLowerCase()) : d === a.toLowerCase());
}

export function filterModels(q: string, ci: number | null, active: string[]): Model[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out: Model[] = [];
  for (const m of models.value) {
    if (ci !== null && m.ci !== ci) continue;
    if (!passesChips(m, active)) continue;
    let ok = true;
    for (const t of terms) if (!m.hay.includes(t)) { ok = false; break; }
    if (ok) out.push(m);
  }
  if (terms.length) {
    const t0 = terms[0];
    out.sort((a, b) => Number(!a.mpn.toLowerCase().startsWith(t0)) - Number(!b.mpn.toLowerCase().startsWith(t0)));
  }
  return out;
}
