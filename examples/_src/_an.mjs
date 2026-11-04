// Helpers for agent AN's generators (47-*.mjs ...): sch() with a text note under the circuit, shared device sets.
import { sch as sch0 } from './_n.mjs';
export * from './_k.mjs';

/** sch(c, opts) plus S.note(line, ...): lines of text placed under the finished schematic ("what to look at"). */
export function sch(c, o = {}) {
  const S = sch0(c, o);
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
