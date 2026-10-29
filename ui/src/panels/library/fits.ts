// Live-view parameters fitted or mapped per catalog model (ui/public/catalog/model-params/<kind>[-n].json, written by
// `bspice models validate`, see docs/MODELS.md). Loaded lazily per catalog kind and cached; placing or assigning a
// catalog model merges them into the part so the live engine runs the vendor model's behaviour, not the generic defaults.
import { CATALOG } from '@/editor/symbols/index';
import type { Model } from './catalog';

export interface Fit {
  /** engine device type ('' for accurate-only) and symbol variant */
  type: string; variant?: string;
  /** numeric engine parameters */
  params: Record<string, number>;
  class: 'exact' | 'approx' | 'accurate-only';
  /** pinmap[k] = subcircuit pin for our pin k (Simulate wires the vendor subcircuit with it) */
  pinmap?: number[];
  note?: string;
}

const fits = new Map<string, Record<string, Fit>>();
const loading = new Map<string, Promise<Record<string, Fit>>>();
const base = () => (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

async function fetchJson(name: string): Promise<any | null> {
  try {
    const r = await fetch(base() + 'catalog/model-params/' + name);
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
    return await r.json();
  } catch { return null; }
}

/** Load the fits of a catalog kind (one file, or shards <kind>-1..n.json). Resolves to {} when there are none. */
export function ensureFits(kind: string): Promise<Record<string, Fit>> {
  const have = fits.get(kind);
  if (have) return Promise.resolve(have);
  let p = loading.get(kind);
  if (!p) {
    p = (async () => {
      const out: Record<string, Fit> = {};
      const first = (await fetchJson(`${kind}.json`)) ?? (await fetchJson(`${kind}-1.json`));
      if (first?.models) Object.assign(out, first.models);
      const parts = typeof first?.parts === 'number' ? first.parts : 1;
      for (let i = 2; i <= parts; i++) { const j = await fetchJson(`${kind}-${i}.json`); if (j?.models) Object.assign(out, j.models); }
      for (const f of Object.values(out)) {
        // a 2-pin shunt reference (LM4040: cathode, anode) fitted as the 3-pin TL431 symbol would leave our ref pin
        // floating; the 2-pin series symbol (out, gnd) on the same pins clamps the same way in the live view
        if (f.type === 'vref' && f.variant === 'shunt' && f.pinmap?.length === 2) f.variant = 'default';
      }
      fits.set(kind, out);
      return out;
    })();
    loading.set(kind, p);
  }
  return p;
}

/** True once the fits of a catalog kind are loaded (so a missing fit really means "none"). */
export const fitsReady = (kind: string) => fits.has(kind);

/** The usable fit of a catalog model, if its kind is loaded (accurate-only records carry no live parameters). */
export function fitOf(m: Pick<Model, 'kind'> & { id?: string }): Fit | undefined {
  const f = m.id ? fits.get(m.kind)?.[m.id] : undefined;
  return f && f.class !== 'accurate-only' && f.type && f.params ? f : undefined;
}

/** Load the model's kind first, then fitOf. */
export async function loadFit(m: Pick<Model, 'kind'> & { id?: string }): Promise<Fit | undefined> {
  if (!m.id) return undefined;
  await ensureFits(m.kind);
  return fitOf(m);
}

/** Device type and symbol variant to place a catalog model as: the fit's (a p-channel JFET listed under jfet, a power
 *  MOSFET) when the editor knows them, else the catalog's. */
export function placeAs(m: Model, f = fitOf(m)): { type: string; variant?: string } {
  const type = f && CATALOG[f.type] ? f.type : m.type;
  const variants = CATALOG[type]?.variants;
  const ok = (v?: string) => !!v && (!variants?.length || variants.some(x => x.id === v));
  // a VDMOS card is drawn as the power MOSFET (body diode); modelParams sets the engine's `vdmos` flag
  const fv = f?.variant === 'vdmos' && ok('power') ? 'power' : f?.variant;
  const variant = f?.type === type && ok(fv) ? fv : type === m.type ? m.variant : undefined;
  return { type, variant };
}
