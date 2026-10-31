// Attach the catalog's live-view equivalent to vendor subcircuit parts that name a catalog model (`p.modelId`) and carry
// none: circuits saved before the equivalents existed, circuits opened from elsewhere, parts an agent adds. Placing a model
// from the library attaches it directly (ModelDialog placementOf); this covers everything else. The step is bookkeeping, not
// an edit: no undo entry, no activity line, the circuit is not marked changed (the equivalent is saved with the next save).
// Simulate is not affected: it runs the vendor model whatever `p.equiv` says.
import { effect } from '@preact/signals';
import { doc, applyOps } from '@/state/circuit';
import { ensureAllEquivs, equivOps, lookupIn, needsEquiv } from './equivs';
import { loadAliases, resolveAlias } from './aliases';

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Keep the open sheet's vendor subcircuits supplied with their equivalent (call once at start-up). */
export function watchEquivs(): () => void {
  return effect(() => {
    const parts = doc.value.parts;
    const mine = ++seq;
    clearTimeout(timer);
    if (!parts.some(needsEquiv)) return;
    // an edit burst (a drag, a paste) settles first
    timer = setTimeout(async () => {
      try {
        const [all, aliases] = await Promise.all([ensureAllEquivs(), loadAliases()]);
        if (mine !== seq) return;
        const ops = equivOps(doc.peek().parts, id => lookupIn(all, id, k => resolveAlias(k, aliases)));
        if (ops.length) applyOps(ops, 'user', { history: false, silent: true });
      } catch { /* no equivalents available: the part stays a generic box, as before */ }
    }, 150);
  });
}
