// Where the numbers of the Key figures section come from at run time: the stored bench results of the catalog
// (ui/public/catalog/model-figures/<kind>.json, written by tools/model-index/figures.py from model-status), the live-view fit
// (model-params, for the model-card rows) and, in the desktop app, a bench run now for a model with no stored result
// (`model_measure` command, `bspice models measure`). Everything is cached per model id: a model is measured once.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { isDesktop, tauriInvoke } from '@/agent/desktop';
import { models, kindsForType, type Model } from './catalog';
import { loadFit } from './fits';
import { resolveModelId } from './aliases';
import { ensureChecks, checkOfId, checkForAgent } from './dsCheckStore';
import { buildFigures, hasFigures, type FigureInput, type KeyFigureSet } from './keyfigures';

type Stored = Record<string, Record<string, number | string>>;
const base = () => (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
const files = new Map<string, Promise<Stored | null>>();

/** The stored bench results of a catalog kind, or null when the catalog has no such file (a plain checkout, an old catalog). */
export function loadStored(kind: string): Promise<Stored | null> {
  let p = files.get(kind);
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch(`${base()}catalog/model-figures/${kind}.json`);
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
        const j = await r.json();
        return (j && typeof j === 'object' && j.models ? j.models : null) as Stored | null;
      } catch { return null; }
    })();
    files.set(kind, p);
    // a failed read is tried again later, not kept
    void p.then(v => { if (v === null) setTimeout(() => files.delete(kind), 10_000); });
  }
  return p;
}

/** Results of benches run in this session, by catalog id. */
const measured = new Map<string, Record<string, number | string>>();
export const measuring = signal<ReadonlySet<string>>(new Set());
export const measureFailed = signal<Readonly<Record<string, string>>>({});
/** Bumped when a measurement arrives, so open sections redraw. */
export const measureTick = signal(0);

/** What a figure set is asked for: a catalog model, or a placed part's model. */
export interface Desc { id?: string; kind: string; mpn: string; pins?: string[]; status?: Model['status']; pspice?: boolean }

export const descOfModel = (m: Model): Desc | null => (hasFigures(m.kind) ? { id: m.id, kind: m.kind, mpn: m.mpn, pins: m.pins, status: m.status, pspice: m.pspice } : null);

const GUESS: Record<string, string> = { nmos: 'nmos', pmos: 'pmos', npn: 'npn', pnp: 'pnp', njf: 'jfet', pjf: 'jfet', led: 'led', opamp: 'opamp', comparator: 'comparator', reg: 'regulator', vref: 'reference', timer555: 'timer' };
const IC_KINDS = ['opamp', 'comparator', 'regulator', 'reference', 'timer', 'logic'];

/** The model of a placed part: by its catalog id (any kind a generic IC box can be), else by the model name and the part's type. */
export async function descOfPart(part: { type: string; variant?: string; p?: Record<string, unknown> }): Promise<Desc | null> {
  const q = part.p ?? {};
  const mpn = typeof q.model === 'string' ? q.model : '';
  const raw = typeof q.modelId === 'string' ? q.modelId : '';
  if (!mpn && !raw) return null;
  const id = raw ? await resolveModelId(raw) : '';
  const known = id ? models.peek().find(m => m.id === id) : undefined;
  if (known) return descOfModel(known);
  const guess = part.type === 'diode' ? (part.variant === 'zener' ? 'zener' : part.variant === 'schottky' ? 'schottky' : 'diode') : GUESS[part.type];
  const tryKinds = part.type === 'subckt' ? IC_KINDS : guess ? [guess, ...kindsForType(part.type).filter(k => k !== guess)] : kindsForType(part.type);
  if (id) {
    for (const k of tryKinds) {
      const s = await loadStored(k);
      if (s && s[id]) return { id, kind: k, mpn: mpn || id };
    }
  }
  const k0 = tryKinds[0];
  return k0 && hasFigures(k0) ? { id: id || undefined, kind: k0, mpn: mpn || id } : null;
}

export interface FigureState {
  phase: 'loading' | 'ready' | 'none';
  set?: KeyFigureSet;
  /** the model has no stored result: it can be measured in the desktop app */
  canMeasure: boolean;
  /** measurement in progress / failed with this sentence */
  measuring: boolean; failure?: string;
  encrypted: boolean;
  stored: boolean;
}

/** The figure set of a model (async: loads the kind's stored results and its fit). */
export async function figuresFor(d: Desc): Promise<FigureState> {
  const stored = await loadStored(d.kind);
  const m = (d.id ? measured.get(d.id) : undefined) ?? (d.id ? stored?.[d.id] : undefined);
  const wasStored = !!(d.id && stored?.[d.id]);
  const fit = d.id ? await loadFit({ kind: d.kind, id: d.id }) : undefined;
  const input: FigureInput = { kind: d.kind, mpn: d.mpn, m, params: fit?.params, cls: fit?.class, pins: d.pins, measured: !wasStored && !!m };
  const set = buildFigures(input);
  // the datasheet-check record rides on the figure set, so the agent's model_info (bridge.ts keyFigures) carries it too
  if (set && d.id) { await ensureChecks(); const dc = checkForAgent(checkOfId(d.id)); if (dc) (set as KeyFigureSet & { datasheetCheck?: unknown }).datasheetCheck = dc; }
  const encrypted = d.status === 'enc' && !d.pspice;
  const isMeasuring = !!d.id && measuring.peek().has(d.id);
  return {
    phase: set && set.figures.length ? 'ready' : 'none', set,
    canMeasure: !!d.id && !m && !encrypted && d.status !== 'bad' && isDesktop(),
    measuring: isMeasuring, failure: d.id ? measureFailed.peek()[d.id] : undefined, encrypted, stored: wasStored,
  };
}

/** Run the bench on one model now (desktop app). Never blocks the UI: the command runs on a worker thread. */
export async function measureNow(d: Desc): Promise<void> {
  if (!d.id || measuring.peek().has(d.id) || measured.has(d.id)) return;
  const id = d.id;
  measuring.value = new Set([...measuring.peek(), id]);
  measureFailed.value = Object.fromEntries(Object.entries(measureFailed.peek()).filter(([k]) => k !== id));
  try {
    const r = await tauriInvoke<{ m?: Record<string, number | string>; status?: string; reason?: string }>('model_measure', { id });
    if (r?.m && Object.keys(r.m).length) measured.set(id, r.m);
    else measureFailed.value = { ...measureFailed.peek(), [id]: r?.reason || 'The bench found nothing to measure on this model (a switching regulator, a controller or a gate-level block, for example).' };
  } catch (e) {
    measureFailed.value = { ...measureFailed.peek(), [id]: e instanceof Error ? e.message : typeof e === 'string' ? e : 'The bench failed.' };
  } finally {
    const s = new Set(measuring.peek()); s.delete(id); measuring.value = s;
    measureTick.value++;
  }
}

/** Hook: the state for a model descriptor (null: none). Redraws when a measurement arrives. */
export function useFigures(d: Desc | null | undefined): FigureState {
  const [st, setSt] = useState<FigureState>({ phase: 'loading', canMeasure: false, measuring: false, encrypted: false, stored: false });
  const tick = measureTick.value, busy = measuring.value;
  const key = d ? `${d.kind}|${d.id ?? ''}|${d.mpn}|${tick}|${d.id ? busy.has(d.id) : ''}` : '';
  useEffect(() => {
    if (!d) { setSt({ phase: 'none', canMeasure: false, measuring: false, encrypted: false, stored: false }); return; }
    let live = true;
    void figuresFor(d).then(s => { if (live) setSt(s); });
    return () => { live = false; };
  }, [key]);
  return st;
}
