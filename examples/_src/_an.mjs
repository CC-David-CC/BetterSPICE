// Helpers for agent AN's generators (47-*.mjs ...): sch() with a text note under the circuit, shared device sets.
import { sch as sch0 } from './_n.mjs';
export * from './_k.mjs';

/** sch(c, opts) plus S.note(line, ...): lines of text placed under the finished schematic ("what to look at"). */
export function sch(c, o = {}) {
  // Every net with `autoLabel` or more pins is drawn as net labels instead of long wires (cleaner sheets); build-subset.mjs retries a circuit
  // without it (globalThis.__AN_AUTO = false) when the router finds no room for a label.
  const auto = globalThis.__AN_AUTO === false ? 0 : (o.autoLabel ?? 4);
  const counts = {};
  const labels = auto ? { includes: (n) => (o.labels || []).includes(n) || (counts[String(n)] || 0) >= auto } : o.labels;
  const S = sch0(c, { ...o, labels, gap: o.gap ?? (auto ? 8 : undefined) });
  const p0 = S.p;
  S.p = (id, type, col, row, ori, nets, ...rest) => { for (const n of nets) if (n !== undefined && n !== null && n !== '~') counts[String(n)] = (counts[String(n)] || 0) + 1; return p0(id, type, col, row, ori, nets, ...rest); };
  const notes = [];
  S.note = (...lines) => { notes.push(...lines); return S; };
  (c.finalizers ||= []).push(() => {
    if (!notes.length) return;
    let x0 = Infinity, y1 = -Infinity;
    for (const p of c.parts) for (const q of p.pins) { x0 = Math.min(x0, q[0]); y1 = Math.max(y1, q[1] + (p.type === 'gnd' ? 3 : 0)); }
    c.text([x0 - 2, y1 + 4], notes, 0.5);
  });
  return S;
}
