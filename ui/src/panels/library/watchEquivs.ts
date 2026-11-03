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
import { ensureAllEquivs, equivOps, lookupIn, needsEquiv, type EquivRec } from './equivs';
import { loadAliases, resolveAlias } from './aliases';

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const subDocs = (d: BscDoc): BscDoc[] => (d.sheets ?? []).flatMap(sh => (sh.doc && typeof sh.doc === 'object' ? [sh.doc as BscDoc] : []));
const needs = (d: BscDoc): boolean => d.parts.some(needsEquiv) || subDocs(d).some(needs);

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
        const [all, aliases] = await Promise.all([ensureAllEquivs(), loadAliases()]);
        if (mine !== seq) return;
        const cur = root.peek();
        updateRootQuietly(withEquivs(cur, id => lookupIn(all, id, k => resolveAlias(k, aliases))));
      } catch { /* no equivalents available: the part stays a generic box, as before */ }
    }, 150);
  });
}
