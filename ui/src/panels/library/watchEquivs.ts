// Attach the catalog's live-view equivalent to vendor subcircuit parts that name a catalog model (`p.modelId`) and carry
// none: circuits saved before the equivalents existed, circuits opened from elsewhere, parts an agent adds. Placing a model
// from the library attaches it directly (ModelDialog placementOf); this covers everything else. The step is bookkeeping, not
// an edit: no undo entry, no activity line, the circuit is not marked changed (the equivalent is saved with the next save).
// Simulate is not affected: it runs the vendor model whatever `p.equiv` says.
// The whole hierarchy is covered: the live view runs every sheet, so a vendor part in a sheet that was never opened ran
// as a generic box until the user went into that sheet.
import { effect } from '@preact/signals';
import { root, updateRootQuietly } from '@/state/circuit';
import type { BscDoc } from '@/engine/types';
import { applyOp } from '@/editor/docops';
import { ensureAllEquivs, equivOps, lookupIn, needsEquiv, type EquivRec } from './equivs';
import { loadAliases, resolveAlias } from './aliases';

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const subDocs = (d: BscDoc): BscDoc[] => (d.sheets ?? []).flatMap(sh => (sh.doc && typeof sh.doc === 'object' ? [sh.doc as BscDoc] : []));
/** A vendor subcircuit box without its own pins (a hand-written or agent file): the default 4-pin "1 2 3 4" X. */
const needsPinout = (p: BscDoc['parts'][number]) => p.type === 'subckt' && typeof p.p?.modelId === 'string' && p.p.modelId !== '' && p.p.pinout === undefined;
const anyPinout = (d: BscDoc): boolean => d.parts.some(needsPinout) || subDocs(d).some(anyPinout);
const needs = (d: BscDoc): boolean => d.parts.some(needsEquiv) || anyPinout(d) || subDocs(d).some(needs);

/** `d` with the catalog pinout and part number on every such box (as the library places it; the same object when
 *  nothing changes). The pins follow through the editor's own `set pinout` op. */
function withPinouts(d: BscDoc, pinsOf: (id: string) => { pinout: string; title: string } | undefined): BscDoc {
  let out = d;
  for (const p of d.parts) {
    if (!needsPinout(p)) continue;
    const want = pinsOf(String(p.p!.modelId));
    if (!want) continue;
    try {
      out = applyOp(out, { op: 'set', id: p.id, key: 'pinout', value: want.pinout }).doc;
      if (p.p?.title === undefined) out = applyOp(out, { op: 'set', id: p.id, key: 'title', value: want.title }).doc;
    } catch { /* a pinout the box cannot take: it stays as it is */ }
  }
  if (out.sheets?.length) {
    let changed = false;
    const sheets = out.sheets.map(sh => {
      if (!sh.doc || typeof sh.doc !== 'object') return sh;
      const nd = withPinouts(sh.doc as BscDoc, pinsOf);
      if (nd === sh.doc) return sh;
      changed = true;
      return { ...sh, doc: nd };
    });
    if (changed) out = { ...out, sheets };
  }
  return out;
}

let byIdCache: { of: unknown; map: Map<string, { mpn: string; pins?: string[] }> } | null = null;

/** Catalog pinout and part number of a vendor subcircuit id (an old id resolves to its keeper); loads every shard. */
async function pinoutLookup(): Promise<(id: string) => { pinout: string; title: string } | undefined> {
  const [{ loadCatalog, ensureAll, models }, { icPinout }, aliases] = await Promise.all([import('./catalog'), import('./pinroles'), loadAliases()]);
  await loadCatalog();
  await ensureAll();
  // built once per catalog state: a part whose id is not in the catalog keeps asking on every edit
  const all = models.peek();
  if (!byIdCache || byIdCache.of !== all) byIdCache = { of: all, map: new Map(all.filter(m => m.id && m.card === 'subckt' && m.pins?.length).map(m => [m.id!, m])) };
  const byId = byIdCache.map;
  return id => { const m = byId.get(id) ?? byId.get(resolveAlias(id, aliases)); return m ? { pinout: icPinout(m.pins!), title: m.mpn } : undefined; };
}

/** `d` with the equivalents attached at every level (the same object when nothing changes). */
function withEquivs(d: BscDoc, lookup: (id: string) => EquivRec | undefined): BscDoc {
  const ops = equivOps(d.parts, lookup);
  let out = d;
  if (ops.length) {
    const by = new Map(ops.map(o => [o.id, o.value]));
    out = { ...d, parts: d.parts.map(p => (by.has(p.id) ? { ...p, p: { ...(p.p || {}), equiv: by.get(p.id) } } : p)) };
  }
  if (d.sheets?.length) {
    let changed = false;
    const sheets = d.sheets.map(sh => {
      if (!sh.doc || typeof sh.doc !== 'object') return sh;
      const nd = withEquivs(sh.doc as BscDoc, lookup);
      if (nd === sh.doc) return sh;
      changed = true;
      return { ...sh, doc: nd };
    });
    if (changed) out = { ...out, sheets };
  }
  return out;
}

/** Keep the circuit's vendor subcircuits (on every sheet) supplied with their equivalent (call once at start-up). */
export function watchEquivs(): () => void {
  return effect(() => {
    const r = root.value;
    const mine = ++seq;
    clearTimeout(timer);
    if (!needs(r)) return;
    // an edit burst (a drag, a paste) settles first
    timer = setTimeout(async () => {
      try {
        const [all, aliases, pinsOf] = await Promise.all([ensureAllEquivs(), loadAliases(), anyPinout(r) ? pinoutLookup() : null]);
        if (mine !== seq) return;
        const cur = root.peek();
        // the box's own pins first (the equivalent's pins index them)
        const pinned = pinsOf ? withPinouts(cur, pinsOf) : cur;
        updateRootQuietly(withEquivs(pinned, id => lookupIn(all, id, k => resolveAlias(k, aliases))));
      } catch { /* no equivalents available: the part stays a generic box, as before */ }
    }, 150);
  });
}
