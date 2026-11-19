import { hand } from './_ex1.mjs';
// EX1 round 3a helpers on top of the hand-layout helper.
export const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
export { hand };
// vertical resistor + LED to ground, top point (x, y): R from (x,y) down 4, LED down 4 more, ground at the bottom
export function ledLoad(H, id, x, y, color, r = 470) {
  const c = H.c;
  c.two('R' + id, 'res', [x, y], 'd', 4, { r });
  c.two('D' + id, 'led', [x, y + 4], 'd', 4, { color });
  H.gnd([x, y + 8]);
  return [x, y];
}

// window detector: two comparators watch one signal P against a high and a low reference, each reference from its own
// divider (high one above the signal corridor, low one below it), so no wire crosses. `from` is the signal's start point
// on the corridor row (from[1] === oy); the stack column is x = ox. Returns the two output points and the tap points.
//   high comparator: in+ = P, in- = HI, out high when P > HI.   low comparator: in+ = LO, in- = P, out high when P < LO.
export function windowCmp(H, o) {
  const c = H.c, { ox, oy, from, hi, lo, ids } = o, vcc = o.vcc || 'VCC';
  c.two(ids.rh1, 'res', [ox, oy - 12], 'd', 4, { r: hi[0] }); H.lab(vcc, [ox, oy - 12]);
  c.two(ids.rh2, 'res', [ox, oy - 8], 'd', 4, { r: hi[1] }); H.gnd([ox, oy - 4]);
  c.two(ids.rl1, 'res', [ox, oy + 4], 'd', 4, { r: lo[0] }); H.lab(vcc, [ox, oy + 4]);
  c.two(ids.rl2, 'res', [ox, oy + 8], 'd', 4, { r: lo[1] }); H.gnd([ox, oy + 12]);
  c.sym(ids.uh, 'comparator', [ox + 12, oy - 4], 'r', {}); H.lab(vcc, ids.uh + '.v+'); H.gnd(ids.uh + '.v-');
  c.sym(ids.ul, 'comparator', [ox + 12, oy + 5], 'r', {}); H.lab(vcc, ids.ul + '.v+'); H.gnd(ids.ul + '.v-');
  H.w(from, [ox + 6, oy]);
  H.w([ox + 6, oy], [ox + 6, oy - 3], ids.uh + '.in+');
  H.w([ox + 6, oy], [ox + 6, oy + 4], ids.ul + '.in-');
  H.w([ox, oy - 8], [ox + 9, oy - 8], ids.uh + '.in-');
  H.w([ox, oy + 8], [ox + 4, oy + 8], [ox + 4, oy + 6], ids.ul + '.in+');
  return { hiOut: [ox + 15, oy - 4], loOut: [ox + 15, oy + 5], hiTap: [ox, oy - 8], loTap: [ox, oy + 8] };
}
