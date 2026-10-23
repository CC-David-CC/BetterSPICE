// Model catalog: loaded from ui/public/catalog/models.json (AG5) with a bundled sample as fallback.
import { signal, computed } from '@preact/signals';
import sample from '@/shell/samples/models.json';
import { CATEGORIES } from './categories';
import { ensureFits, fitOf, loadFit, type Fit } from './fits';

export interface Model {
  mpn: string; desc: string; mfr: string; dialect: string;
  /** ok = verified, enc = encrypted / vendor-only, cv = converted dialect */
  status: 'ok' | 'enc' | 'cv';
  cat: string; type: string; variant?: string; file?: string;
  /** lower-case haystack for search */
  hay: string;
  /** index of the library category */
  ci: number;
  /** catalog kind (nmos, diode, zener, regulator, …) used by the taxonomy */
  kind: string;
  /** catalog id (model-params / model-status key, Simulate's modelId) and source root of `file` */
  id?: string; source?: string;
}

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

const catIndex = new Map<string, number>();
CATEGORIES.forEach((c, i) => c.modelCats.forEach(m => catIndex.set(m, i)));
const typeToCat: Record<string, string> = { nmos: 'mosfet', pmos: 'mosfet', npn: 'bjt', pnp: 'bjt', njf: 'jfet', pjf: 'jfet', led: 'diode', reg: 'regulator', vref: 'reference', timer555: 'timer', opamp: 'opamp', comparator: 'comparator', cap: 'capacitor', ind: 'inductor', res: 'resistor', xfmr: 'transformer' };

const TYPE_KIND: Record<string, string> = {
  nmos: 'nmos', pmos: 'pmos', npn: 'npn', pnp: 'pnp', njf: 'jfet', pjf: 'jfet', led: 'led', diode: 'diode', 'diode|zener': 'zener', 'diode|schottky': 'schottky',
  'diode|tvs': 'tvs', reg: 'regulator', vref: 'reference', timer555: 'timer', opamp: 'opamp', comparator: 'comparator', cap: 'capacitor', ind: 'inductor',
  res: 'resistor', xfmr: 'transformer', igbt: 'igbt', vswitch: 'relay', relay: 'relay', battery: 'battery',
};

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
  const kind = str(r.kind) || TYPE_KIND[`${type}|${str(r.variant)}`] || TYPE_KIND[type] || cat;
  return { mpn, desc, mfr, dialect, status, cat, type, kind, variant: str(r.variant) || undefined, file: str(r.file) || undefined, id: str(r.id) || undefined, source: str(r.source) || undefined, ci, hay: `${mpn} ${desc} ${mfr} ${dialect} ${cat}`.toLowerCase() };
}

export const models = signal<Model[]>((sample as Raw[]).map(normalise));
export const catalogSource = signal<'sample' | 'catalog'>('sample');

/** BetterSPICE parts from parts/library/*.bspart (AG5) appear as verified models with dialect "BSPART". */
const partFiles = import.meta.glob('../../../../parts/library/*.bspart', { query: '?raw', import: 'default' });
const KIND_MAP: Record<string, [string, string, string?]> = {
  'analog.comparator': ['comparator', 'comparator'], 'analog.opamp': ['opamp', 'opamp', '5pin'], 'analog.reference': ['reference', 'vref'],
  'analog.timer555': ['timer', 'timer555'], 'diode.led': ['diode', 'led'], 'diode.rectifier': ['diode', 'diode', 'rectifier'],
  'diode.schottky': ['diode', 'diode', 'schottky'], 'diode.tvs': ['diode', 'diode', 'tvs'], 'diode.zener': ['diode', 'diode', 'zener'],
  'diode.signal': ['diode', 'diode', 'signal'], 'passive.capacitor': ['capacitor', 'cap'], 'passive.inductor': ['inductor', 'ind'],
  'passive.resistor': ['resistor', 'res'], 'regulator.buck': ['regulator', 'reg', 'buck'], 'regulator.boost': ['regulator', 'reg', 'boost'],
  'regulator.ldo': ['regulator', 'reg', 'ldo'], 'transistor.nmos': ['mosfet', 'nmos', 'enh'], 'transistor.pmos': ['mosfet', 'pmos', 'enh'],
  'transistor.npn': ['bjt', 'npn'], 'transistor.pnp': ['bjt', 'pnp'], 'transistor.njf': ['jfet', 'njf'], 'transistor.igbt': ['igbt', 'igbt'],
};
/** Parsed .bspart documents by MPN (model dialog previews and assignment). */
export const partDocs = new Map<string, any>();
async function loadParts(): Promise<Model[]> {
  const out: Model[] = [];
  // all part files at once (one request each, ~30): awaited one by one they took ~250 ms of serial round trips
  const texts = await Promise.all(Object.keys(partFiles).map(k => partFiles[k]().then(t => [k, t as string] as const, () => [k, ''] as const)));
  for (const [k, text] of texts) {
    try {
      const j = JSON.parse(text);
      const m = KIND_MAP[j.kind as string];
      if (!m) continue;
      if (j.identity?.mpn) partDocs.set(j.identity.mpn, j);
      out.push(normalise({ mpn: j.identity?.mpn, desc: j.identity?.description ?? j.kind, mfr: j.identity?.manufacturer, dialect: 'BSPART', status: 'ok', cat: m[0], type: m[1], variant: m[2], file: k.split('/').pop() }));
    } catch { /* skip unreadable part */ }
  }
  return out;
}

// ---------- sharded catalog (ui/public/catalog: categories.json + models-<kind>[-n].json, AG5 indexer) ----------
interface CatalogIndex { total: number; kinds: Record<string, number>; files: Record<string, string[]>; dialects?: Record<string, number>; manufacturers?: Record<string, number> }
export const catalogIndex = signal<CatalogIndex | null>(null);
/** Kinds whose shard files are loaded, and a progress counter for "loading all" (search). */
const loadedKinds = new Set<string>();
const loadingKinds = new Map<string, Promise<void>>();
export const catalogLoading = signal<{ done: number; total: number } | null>(null);

/** catalog kind -> [library model category, device type, variant] */
const KIND_TO: Record<string, [string, string, string?]> = {
  nmos: ['mosfet', 'nmos', 'enh'], pmos: ['mosfet', 'pmos', 'enh'], diode: ['diode', 'diode', 'rectifier'], zener: ['diode', 'diode', 'zener'],
  schottky: ['diode', 'diode', 'schottky'], led: ['diode', 'led'], npn: ['bjt', 'npn'], pnp: ['bjt', 'pnp'], jfet: ['jfet', 'njf'],
  opamp: ['opamp', 'opamp', '5pin'], comparator: ['comparator', 'comparator'], regulator: ['regulator', 'reg', 'ldo'], reference: ['reference', 'vref'],
  timer: ['timer', 'timer555'], logic: ['logic', 'subckt'], other: ['other', 'subckt'],
};
const DIALECT: Record<string, string> = { ltspice: 'LTspice', pspice: 'PSpice', hspice: 'HSPICE', generic: 'SPICE' };
const base = () => (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

function fromCatalog(r: Raw, kind: string): Model {
  const k = KIND_TO[kind] ?? ['other', 'subckt'];
  const d = str(r.dialect).toLowerCase();
  const pins = Array.isArray(r.pins) && r.pins.length ? ` · ${r.pins.length} pins` : '';
  let d0 = str(r.description).replace(/SYM=\S+/g, '').replace(/[|*=_#~]{2,}/g, ' ').trim();
  if (!/[a-z]{3}/i.test(d0)) d0 = '';
  return normalise({ kind, mpn: r.mpn, desc: (d0 || (str(r.type).startsWith('model:') ? `${str(r.type).slice(6)} model` : 'Subcircuit')) + pins, mfr: r.manufacturer ?? '',
    dialect: DIALECT[d] ?? (d || 'SPICE'), status: r.encrypted ? 'enc' : d === 'generic' ? 'ok' : 'cv', cat: k[0], type: k[1], variant: k[2], file: r.file, id: r.id, source: r.source });
}

/** Load the shard files of these catalog kinds (no-op when already loaded or no catalog), and start loading their
 *  live-view fits so placing a listed model does not wait (search-everything skips that: ~35 MB of fits). */
export function ensureKinds(kinds: string[], prefetchFits = true): Promise<void> {
  const idx = catalogIndex.peek();
  if (!idx) return Promise.resolve();
  // the fits (several MB per kind) are only needed once a model is placed: fetch them when the browser is idle, not
  // in the same burst as the shards and the WASM engine at startup
  if (prefetchFits) whenIdle(() => { for (const k of kinds) if (idx.files[k]) void ensureFits(k); }, 4000);
  return Promise.all(kinds.filter(k => idx.files[k] && !loadedKinds.has(k)).map(k => {
    let p = loadingKinds.get(k);
    if (!p) {
      p = (async () => {
        const out: Model[] = [];
        for (const f of idx.files[k]) {
          const r = await fetch(base() + 'catalog/' + f);
          if (!r.ok) continue;
          const arr = (await r.json()) as Raw[];
          for (const x of arr) out.push(fromCatalog(x, k));
        }
        loadedKinds.add(k);
        models.value = [...models.value, ...out];
      })();
      loadingKinds.set(k, p);
    }
    return p;
  })).then(() => {});
}

/** Run `fn` when the browser is idle (at the latest after `timeout` ms). Returns a cancel function. */
export function whenIdle(fn: () => void, timeout = 2000): () => void {
  const w = globalThis as any;
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(fn, { timeout });
    return () => w.cancelIdleCallback(id);
  }
  const id = setTimeout(fn, Math.min(timeout, 300));
  return () => clearTimeout(id);
}

/** Load every shard (search across everything), reporting progress. */
export async function ensureAll() {
  const idx = catalogIndex.peek();
  if (!idx) return;
  const kinds = Object.keys(idx.files).filter(k => !loadedKinds.has(k));
  if (!kinds.length) return;
  catalogLoading.value = { done: 0, total: kinds.length };
  for (const k of kinds) { await ensureKinds([k], false); catalogLoading.value = { done: (catalogLoading.peek()?.done ?? 0) + 1, total: kinds.length }; }
  catalogLoading.value = null;
}

/** Catalog kinds that feed a library category id. */
export const CATEGORY_KINDS: Record<string, string[]> = {
  diodes: ['diode', 'zener', 'schottky', 'led'], bjt: ['npn', 'pnp'], mosfet: ['nmos', 'pmos'], jfet: ['jfet'], opamp: ['opamp', 'comparator'],
  regs: ['regulator', 'reference'], logic: ['timer', 'logic'], other: ['other'],
};
/** Catalog kinds compatible with a device type (model dialog). */
export function kindsForType(type: string): string[] {
  return Object.entries(KIND_TO).filter(([, v]) => v[1] === type).map(([k]) => k);
}

let catalogPromise: Promise<void> | null = null;
export function loadCatalog(): Promise<void> { return (catalogPromise ??= loadCatalogOnce()); }
async function loadCatalogOnce() {
  loadParts().then(ps => { if (ps.length) models.value = [...ps, ...models.value.filter(m => m.dialect !== 'BSPART')]; });
  const big = new URLSearchParams(location.search).get('bigcatalog');
  if (big) { models.value = synthBig(Number(big) || 50000); return; }
  try {
    const r = await fetch(base() + 'catalog/categories.json');
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return;
    const j = (await r.json()) as CatalogIndex;
    if (!j.files || !j.kinds) return;
    catalogIndex.value = j;
    catalogSource.value = 'catalog';
    models.value = models.value.filter(m => m.dialect === 'BSPART'); // drop the bundled sample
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
  const idx = catalogIndex.value;
  for (const m of models.value) if (m.ci >= 0 && (!idx || m.dialect === 'BSPART')) c[m.ci]++;
  if (idx) for (const [k, n] of Object.entries(idx.kinds)) { const ci = catIndex.get(KIND_TO[k]?.[0] ?? ''); if (ci !== undefined) c[ci] += n; }
  return c as number[];
});
/** Total models for the search placeholder. */
/** Number of models for a set of catalog kinds (index counts + .bspart parts) without loading shards. */
export function countForKinds(kinds: string[]): number {
  const idx = catalogIndex.value, ks = new Set(kinds);
  let n = 0;
  if (idx) for (const k of kinds) n += idx.kinds[k] ?? 0;
  for (const m of models.value) if (ks.has(m.kind) && (!idx || m.dialect === 'BSPART')) n++;
  return n;
}
export const totalModels = computed(() => (catalogIndex.value?.total ?? 0) + (catalogIndex.value ? models.value.filter(m => m.dialect === 'BSPART').length : models.value.length));

// ---------- filters ----------
export const CHIPS = ['All', 'BSPART', 'LTspice', 'PSpice', 'TI', 'ADI', 'HSPICE', 'Verified only'] as const;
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

/** Models matching a query, optionally limited to a library category index or a set of catalog kinds. */
export function filterModels(q: string, scope: number | string[] | null, active: string[]): Model[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out: Model[] = [];
  const kinds = Array.isArray(scope) ? new Set(scope) : null;
  for (const m of models.value) {
    if (typeof scope === 'number' && m.ci !== scope) continue;
    if (kinds && !kinds.has(m.kind)) continue;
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

// ---------- live-view fits for parts that name a catalog model without being placed from the library ----------
/** The fit of catalog id `id` for a part of device type `type` (agent add_part with p.modelId). Loads only fit files. */
export async function fitById(type: string, id: string): Promise<Fit | undefined> {
  for (const k of kindsForType(type)) {
    await ensureFits(k);
    const f = fitOf({ kind: k, id });
    if (f) return f.type === type ? f : undefined;
  }
  return undefined;
}

/** The fit of the best-ranked catalog model named `mpn` for device type `type` (imported parts that carry a model
 *  name and the project's own model file). Loads the type's catalog shards. */
export async function fitByMpn(type: string, mpn: string): Promise<{ model: Model; fit: Fit } | undefined> {
  await loadCatalog();
  const kinds = kindsForType(type);
  if (!kinds.length || !mpn) return undefined;
  await ensureKinds(kinds, false);
  const want = mpn.toLowerCase();
  for (const m of models.peek()) {
    if (m.mpn.toLowerCase() !== want || !kinds.includes(m.kind)) continue;
    const fit = await loadFit(m);
    if (fit && fit.type === type) return { model: m, fit };
  }
  return undefined;
}
