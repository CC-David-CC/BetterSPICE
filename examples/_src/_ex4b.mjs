// Shared bits for the EX4b examples (generator prefix 92): sim blocks and a switch driven from a pwl source.
export { hand } from './_ex1.mjs';
export * from './_models.mjs';
export const sim = (stop, dt, vRange, extra = {}) => ({ dt, speed: stop / 10, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
export const zen = (vz, rz = 5) => ({ is: 1e-14, n: 1.5, rs: rz, bv: vz, ibv: 5e-3 });
/** vswitch 'md' at (x, y) closing when a vpwl at (x+6, y-1) is high: wires and grounds included. */
export function swPwl(H, c, id, x, y, points, o = {}) {
  c.sym(id, 'vswitch', [x, y], 'md', { von: 2.5, voff: 2.5, ron: o.ron ?? 0.05, roff: 1e9 });
  c.two(id + 'V', 'vpwl', [x + 6, y - 1], 'd', 4, { points });
  H.w(id + '.c+', id + 'V.0'); H.w(id + '.c-', [x + 4, y + 1]); H.gnd([x + 4, y + 1]); H.gnd(id + 'V.1');
}

// ---- active filter stages, hand-placed. A stage starts at its input point (x, y0) and its output wire ends at (x + 17, y0).
const E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
export const e24 = (v) => { const d = Math.floor(Math.log10(v)); const m = v / 10 ** d; let b = E24[0], bd = 9; for (const e of [...E24, 10]) { const q = Math.abs(Math.log(m / e)); if (q < bd) { bd = q; b = e; } } return +(b * 10 ** d).toPrecision(3); };
export const e96 = (v) => { const d = Math.floor(Math.log10(v)); const m = v / 10 ** d; const k = Math.round(Math.log10(m) * 96); return +(10 ** (k / 96 + d)).toPrecision(3); };
/** unity-gain Sallen-Key low-pass for corner f and Q: standard capacitors (E24), the two resistors solved and rounded to E96 */
export const skLPvals = (f, q, R = 10e3) => {
  const w = 2 * Math.PI * f, k = 1 / (w * R);
  const C2 = e24(k / (2 * q) * 1e9) * 1e-9; let C1 = e24(4 * q * q * C2 * 1e9) * 1e-9; if (C1 < 4 * q * q * C2) C1 = e24(4 * q * q * C2 * 1.06 * 1e9) * 1e-9;
  const S = 1 / (w * q * C2), P = 1 / (w * w * C1 * C2), D = Math.sqrt(Math.max(S * S - 4 * P, 0));
  const r1 = e96((S + D) / 2), r2 = e96((S - D) / 2);
  return { R1: r1, R2: r2, C1: +C1.toPrecision(3), C2: +C2.toPrecision(3) };
};
/** unity-gain Sallen-Key high-pass: equal capacitors C, feedback resistor Rf and ground resistor Rp */
export const skHPvals = (f, q, C = 100e-9) => { const k = 1 / (2 * Math.PI * f * C); return { C, Rf: e96(k / (2 * q)), Rp: e96(2 * q * k) }; };
/** corner and Q that a low-pass section really has with its rounded parts */
export const skLPreal = (v) => { const P = v.R1 * v.R2 * v.C1 * v.C2; return { f: 1 / (2 * Math.PI * Math.sqrt(P)), q: Math.sqrt(P) / (v.C2 * (v.R1 + v.R2)) }; };
export function skStage(H, c, id, x, y0, kind, v, opamp) {
  const lp = kind === 'lp';
  if (lp) {
    c.two(id + 'R1', 'res', [x, y0], 'r', 4, { r: v.R1 }); c.two(id + 'R2', 'res', [x + 4, y0], 'r', 4, { r: v.R2 });
    c.two(id + 'C2', 'cap', [x + 8, y0], 'd', 4, { c: v.C2 }); c.two(id + 'C1', 'cap', [x + 4, y0], 'u', 4, { c: v.C1 });
    H.gnd(id + 'C2.1');
  } else {
    c.two(id + 'C1', 'cap', [x, y0], 'r', 4, { c: v.C }); c.two(id + 'C2', 'cap', [x + 4, y0], 'r', 4, { c: v.C });
    c.two(id + 'R2', 'res', [x + 8, y0], 'd', 4, { r: v.Rp }); c.two(id + 'R1', 'res', [x + 4, y0], 'u', 4, { r: v.Rf });
    H.gnd(id + 'R2.1');
  }
  c.sym(id + 'U', 'opamp', [x + 11, y0 - 1], 'r', opamp, '3pin');
  H.w(id + 'U.in-', [x + 8, y0 - 4], [x + 17, y0 - 4], [x + 17, y0 - 1], id + 'U.out');
  H.w([x + 4, y0 - 4], [x + 8, y0 - 4]);
  H.w([x + 17, y0 - 1], [x + 17, y0]);
  return [x + 17, y0];
}

// ---- start from an existing hand-drawn sheet (parts, wires, labels, probes; its notes are left out) and change some parts
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export function cloneSheet(c, rel, mutate = () => {}) {
  const d = JSON.parse(readFileSync(join(REPO, 'examples', rel), 'utf8'));
  mutate(d);
  for (const p of d.parts) c.add(p.id, p.type, p.pins, p.p, p.variant);
  for (const w of d.wires) c.wires.push([...w]);
  for (const l of d.labels || []) c.labels.push({ ...l });
  for (const pr of d.probes || []) c.probes.push({ ...pr });
  return d;
}
