// Helpers for agent AN's generators (47-*.mjs ...): sch() with a text note under the circuit, shared device sets.
import { sch as sch0 } from './_n.mjs';
export * from './_k.mjs';

// sheets whose sources read better as one row below the circuit than as a column on the left (checked by screenshot, agent AP)
const SRCROW = new Set(['sigma-delta-adc-counter-decimator', 'single-slope-adc-integrator-ramp-counter', 'full-adder-nine-nand-gates', 'charge-balance-voltage-to-frequency-converter', 'barrel-shifter-4bit-multiplexers', 'cmos-mux-2to1-transmission-gates', 'pseudo-nmos-nor3-gate', 'diode-logic-and-or-gates', 'pipeline-adc-three-1p5bit-stages']);

/** sch(c, opts) plus S.note(line, ...): lines of text placed under the finished schematic ("what to look at"). */
export function sch(c, o = {}) {
  // Every net with `autoLabel` or more pins is drawn as net labels instead of long wires (cleaner sheets); build-subset.mjs retries a circuit
  // without it (globalThis.__AN_AUTO = false) when the router finds no room for a label.
  const auto = o.autoLabel ?? (globalThis.__AP_AUTO !== undefined ? globalThis.__AP_AUTO : Number(process.env.AP_AUTO ?? 7));
  const counts = {};
  const labels = auto ? { includes: (n) => (o.labels || []).includes(n) || (counts[String(n)] || 0) >= auto } : o.labels;
  const gap = Math.max(globalThis.__AP_GAP ?? (process.env.AP_GAP ? Number(process.env.AP_GAP) : 4), o.minGap ?? 0); // o.minGap: a sheet whose probe net labels need more room between neighbouring parts
  const S = sch0(c, { srcRow: SRCROW.has(c.meta.slug), ...o, labels, gap, gapY: o.gapY ?? (globalThis.__AP_GAPY ?? (process.env.AP_GAPY ? Number(process.env.AP_GAPY) : gap - 1)) });
  const p0 = S.p;
  S.p = (id, type, col, row, ori, nets, ...rest) => { for (const n of nets) if (n !== undefined && n !== null && n !== '~') counts[String(n)] = (counts[String(n)] || 0) + 1; return p0(id, type, col, row, ori, nets, ...rest); };
  const notes = [];
  S.note = (...lines) => { notes.push(...lines); return S; };
  (c.finalizers ||= []).push(() => {
    if (!notes.length) return;
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of c.parts) for (const q of p.pins) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1] + (p.type === 'gnd' ? 3 : 0)); }
    // wrap the note to the circuit's width (size 0.5 text is about 0.2 grid squares per character)
    const maxc = Math.max(48, Math.floor((x1 - x0 + 4) / 0.21));
    const lines = [];
    for (const ln of notes) { let cur = ''; for (const w of String(ln).split(' ')) { if (cur && (cur + ' ' + w).length > maxc) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; } lines.push(cur); }
    c.text([x0 - 2, y1 + 4], lines, 0.5);
  });
  return S;
}
