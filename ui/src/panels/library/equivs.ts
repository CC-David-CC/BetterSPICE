// Live-view equivalents of vendor subcircuits (ui/public/catalog/model-equiv/<kind>[-n].json, written by
// `bspice models equiv`, see docs/MODELS.md). A vendor `.subckt` with no model-params fit is a generic IC box whose pins the
// live view leaves open; with an equivalent, the engine runs one of its own parts in its place (a capacitor with ESR / ESL,
// an inductor with DCR / Cp / Rp, a resistor, a diode) fitted to the vendor model's impedance or I-V curve. The equivalent is
// stored on the placed part as `p.equiv` ({type, variant?, p, pins?, approx, err, how}); Simulate keeps running the vendor
// model (the engine's accurate path ignores `equiv`). Placing a model from the library attaches it, and a circuit that is
// opened (or a part an agent adds) with a `modelId` and no `equiv` gets it from the catalog (watchEquivs.ts).
//
// The loaders touch fetch / import.meta only when called, and the file imports nothing, so
// `node --test ui/tests/equiv.test.mjs` runs the helpers.
/** One engine part of a `multi` equivalent (a package of several flip-flops or latches): its own pin map into the subcircuit's pins. */
export interface EquivUnit { type: string; variant?: string; p: Record<string, number | string>; pins: number[] }

/** One record of model-equiv/<kind>.json. `equiv.pins[k]` = the subcircuit pin that feeds pin k of the engine part. */
export interface EquivRec {
  equiv: { type: string; variant?: string; p: Record<string, number>; pins?: number[]; units?: EquivUnit[] };
  /** fit error: RMS of |ln(Zmodel / Zvendor)| over `band` for passives, worst relative current error for diodes */
  err?: number; max?: number; band?: [number, number];
  /** the sentence the live view shows ("capacitor 100 nF, ESR 30 mΩ, ..., impedance fit within 3 % (100 Hz to 5 MHz)") */
  how?: string;
}

/** What is stored on the part as `p.equiv`: the engine's equivalent plus the marks the live view reports it by. */
export interface PartEquiv {
  type: string; variant?: string; p: Record<string, number>; pins?: number[]; units?: EquivUnit[];
  approx: true; err?: number; how?: string;
}

export function partEquiv(rec: EquivRec): PartEquiv {
  const e = rec.equiv;
  const out: PartEquiv = { type: e.type, p: { ...e.p }, approx: true };
  if (e.variant) out.variant = e.variant;
  if (e.pins) out.pins = [...e.pins];
  if (e.units) out.units = e.units.map((u) => ({ ...u, p: { ...u.p }, pins: [...u.pins] }));
  if (typeof rec.err === 'number') out.err = rec.err;
  if (rec.how) out.how = rec.how;
  return out;
}

/** The parameters that make a placed `subckt` box run as its equivalent: the box's own pins in the vendor header order
 *  (the order `equiv.pins` indexes; `pinout` = icPinout(m.pins)), the part number as title, and `p.equiv`. */
export function equivPlacement(m: { mpn: string }, pinout: string, rec: EquivRec): Record<string, unknown> {
  return { pinout, title: m.mpn, equiv: partEquiv(rec) };
}

export interface EquivPart { id: string; type: string; p?: Record<string, unknown> }

/** A vendor subcircuit part (catalog `modelId`) that has no `equiv` yet. */
export function needsEquiv(p: EquivPart): boolean {
  const id = p.p?.modelId;
  return p.type === 'subckt' && typeof id === 'string' && id !== '' && p.p?.equiv === undefined;
}

/** `set` ops that attach the catalog's equivalent to every part that needs one and has one (`lookup(modelId)`). */
export function equivOps(parts: EquivPart[], lookup: (modelId: string) => EquivRec | undefined): { op: 'set'; id: string; key: 'equiv'; value: PartEquiv }[] {
  const ops: { op: 'set'; id: string; key: 'equiv'; value: PartEquiv }[] = [];
  for (const p of parts) {
    if (!needsEquiv(p)) continue;
    const rec = lookup(String(p.p!.modelId));
    if (rec?.equiv?.type) ops.push({ op: 'set', id: p.id, key: 'equiv', value: partEquiv(rec) });
  }
  return ops;
}

/** The record of catalog id `id`; an old id (a duplicate the model audit dropped) is looked up again as its keeper
 *  (`keeper` = aliases.ts resolveAlias bound to aliases.json). Own properties only. */
export function lookupIn(all: Record<string, EquivRec>, id: string, keeper: (id: string) => string = x => x): EquivRec | undefined {
  const own = (k: string) => (Object.prototype.hasOwnProperty.call(all, k) ? all[k] : undefined);
  return own(id) ?? own(keeper(id));
}

/* ------------------------------------------------------------ loading */
const base = () => (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
const byKind = new Map<string, Record<string, EquivRec>>();
const loading = new Map<string, Promise<Record<string, EquivRec>>>();
let everything: Promise<Record<string, EquivRec>> | null = null;
let listeners: (() => void)[] = [];
/** Called when another kind's equivalents have arrived (the model dialog redraws its "Live view" row). */
export function onEquivsLoaded(f: () => void): () => void { listeners.push(f); return () => { listeners = listeners.filter(x => x !== f); }; }

async function fetchJson(name: string): Promise<any | null> {
  try {
    const r = await fetch(base() + 'catalog/model-equiv/' + name);
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
    return await r.json();
  } catch { return null; }
}

/** Load the equivalents of a catalog kind (one file, or shards <kind>-1..n.json). {} when there are none. */
export function ensureEquivs(kind: string): Promise<Record<string, EquivRec>> {
  const have = byKind.get(kind);
  if (have) return Promise.resolve(have);
  let p = loading.get(kind);
  if (!p) {
    p = (async () => {
      const out: Record<string, EquivRec> = {};
      const first = (await fetchJson(`${kind}.json`)) ?? (await fetchJson(`${kind}-1.json`));
      if (first?.models) Object.assign(out, first.models);
      const parts = typeof first?.parts === 'number' ? first.parts : 1;
      for (let i = 2; i <= parts; i++) { const j = await fetchJson(`${kind}-${i}.json`); if (j?.models) Object.assign(out, j.models); }
      byKind.set(kind, out);
      listeners.forEach(f => f());
      return out;
    })();
    loading.set(kind, p);
  }
  return p;
}

/** True once the equivalents of a kind are loaded (so a missing one really means "none"). */
export const equivsReady = (kind: string) => byKind.has(kind);

/** The stored equivalent of a catalog model, if its kind is loaded. */
export function equivOf(m: { kind: string; id?: string }): EquivRec | undefined {
  const all = m.id ? byKind.get(m.kind) : undefined;
  return all && m.id && Object.prototype.hasOwnProperty.call(all, m.id) ? all[m.id] : undefined;
}

/** Load the model's kind first, then equivOf. */
export async function loadEquiv(m: { kind: string; id?: string }): Promise<EquivRec | undefined> {
  if (!m.id) return undefined;
  await ensureEquivs(m.kind);
  return equivOf(m);
}

/** Every kind's equivalents in one map (model-equiv/index.json lists the kinds), for a part that stores only its
 *  `modelId`. Fetched once; {} when the catalog has no model-equiv folder. */
export function ensureAllEquivs(): Promise<Record<string, EquivRec>> {
  return (everything ??= (async () => {
    const idx = await fetchJson('index.json');
    const out: Record<string, EquivRec> = {};
    for (const k of Object.keys(idx?.kinds ?? {})) Object.assign(out, await ensureEquivs(k));
    return out;
  })());
}
