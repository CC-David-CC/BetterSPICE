// Passive symbols: res, cap, ind, pot, xfmr, switch, vswitch, fuse.
import type { Pen } from './pen';
import { grad, type SymDef, type SymState } from './types';

function zigzag(pen: Pen, x0: number, x1: number, amp = 6) {
  const n = 8, w = (x1 - x0) / n;
  pen.M(x0, 0);
  for (let k = 1; k < n; k++) pen.L(x0 + k * w, k % 2 ? -amp : amp);
  pen.L(x1, 0);
}

/** The mark of an open fuse / breaker / PPTC (s.pop, editor/fuseState.ts): the body outlined in the accent colour
 *  (dashed when only a Simulate run saw it blow) and a burst of sparks for the short flash after it went. The word
 *  (BLOWN / TRIPPED / OPEN) goes under the part's value, where it always reads upright. `hw` / `hh`: the body's half
 *  width and half height. */
export function popMark(pen: Pen, pop: NonNullable<SymState['pop']>, hw: number, hh: number) {
  if (pop.flash > 0) {
    const k = pop.flash;
    pen.begin(); pen.circle(0, 0, 4 + 10 * (1 - k)); pen.fill({ glow: 0.55 * k, color: 'orange' });
    pen.begin();
    for (let j = 0; j < 8; j++) {
      const a = (j * Math.PI) / 4 + Math.PI / 8, r0 = 4, r1 = 7 + 9 * k;
      pen.M(r0 * Math.cos(a), r0 * Math.sin(a)); pen.L(r1 * Math.cos(a), r1 * Math.sin(a));
    }
    pen.stroke('accent', 1.6);
  }
  pen.begin(); pen.rect(-hw, -hh, 2 * hw, 2 * hh); pen.stroke('accent', pop.open ? 1.6 : 1.2, pop.open ? undefined : [3, 2]);
}
export const passive: Record<string, SymDef> = {
  res: {
    body: 32, half: 10,
    draw(pen) { pen.begin(); zigzag(pen, -16, 16); pen.stroke(grad(0, 1, -16, 0, 16, 0)); },
  },
  cap: {
    body: 8, half: 13,
    dotSkip: () => [-4, 4],
    box: s => (s.variant === 'polarized' || s.variant === 'tantalum' || s.variant === 'supercap' || s.variant === 'polymer' ? [-13, -14, 8, 13] : s.variant === 'trimmer' ? [-12, -16, 12, 16] : [-4, -13, 4, 13]),
    draw(pen, s) {
      const v = s.variant || 'ideal';
      pen.begin(); pen.M(-4, -12); pen.L(-4, 12); pen.stroke(0);
      if (v === 'polarized' || v === 'tantalum' || v === 'polymer') {
        // curved negative plate + plus mark on the positive side
        pen.begin(); pen.M(8, -12); pen.Q(2, 0, 8, 12); pen.stroke(1);
        pen.begin(); pen.M(-12, -10); pen.L(-7, -10); pen.M(-9.5, -12.5); pen.L(-9.5, -7.5); pen.stroke(0, 1.5);
      } else if (v === 'supercap') {
        pen.begin(); pen.M(4, -12); pen.L(4, 12); pen.stroke(1);
        pen.begin(); pen.M(-0.5, -8); pen.L(-0.5, 8); pen.stroke('body', 1.2);
        pen.begin(); pen.M(-12, -10); pen.L(-7, -10); pen.M(-9.5, -12.5); pen.L(-9.5, -7.5); pen.stroke(0, 1.5);
      } else {
        pen.begin(); pen.M(4, -12); pen.L(4, 12); pen.stroke(1);
      }
      if (v === 'trimmer') { pen.begin(); pen.M(-10, 12); pen.L(10, -12); pen.M(6, -14); pen.L(12, -10); pen.stroke('body', 1.5); }
    },
  },
  ind: {
    body: 36, half: 6,
    box: s => (s.variant === 'adjustable' ? [-18, -14, 18, 10] : s.variant === 'power' ? [-18, -10, 18, 6] : [-18, -6, 18, 6]),
    draw(pen, s) {
      pen.begin(); pen.M(-18, 0);
      for (let k = 0; k < 4; k++) pen.A(-13.5 + k * 9, 0, 4.5, Math.PI, 0, false);
      pen.stroke(grad(0, 1, -18, 0, 18, 0));
      if (s.variant === 'power') { pen.begin(); pen.M(-16, -8); pen.L(16, -8); pen.stroke('body', 1.5); }
      if (s.variant === 'adjustable') { pen.begin(); pen.M(-12, 8); pen.L(12, -12); pen.M(12, -12); pen.L(6, -11); pen.M(12, -12); pen.L(11, -6); pen.stroke('body', 1.5); }
    },
  },
  wireseg: {
    // a thick conductor with an insulation sleeve: a real length of wire (R and L), not an ideal connection
    body: 32, half: 6,
    draw(pen) {
      pen.begin(); pen.rect(-14, -4.5, 28, 9); pen.stroke('body', 1.4);
      pen.begin(); pen.M(-16, 0); pen.L(16, 0); pen.stroke(grad(0, 1, -16, 0, 16, 0), 3.5);
      pen.begin(); pen.M(-4, 6); pen.L(4, -6); pen.stroke('body', 1.2);
    },
  },
  fuse: {
    body: 30, half: 7,
    // open (blown / tripped): no current runs through it
    dotSkip: s => (s.pop?.open ? 'all' : null),
    draw(pen, s) {
      pen.begin(); pen.rect(-15, -6, 30, 12); pen.stroke('body', 2);
      if (!s.pop) { pen.begin(); pen.M(-15, 0); pen.L(15, 0); pen.stroke(grad(0, 1, -15, 0, 15, 0), 2); return; }
      // the element broken in the middle, its ends curled back (a melted link), each end in its pin's colour
      pen.begin(); pen.M(-15, 0); pen.L(-5, 0); pen.L(-3, -3); pen.stroke(0, 2);
      pen.begin(); pen.M(15, 0); pen.L(5, 0); pen.L(3, 3); pen.stroke(1, 2);
      popMark(pen, s.pop, 15, 6);
    },
  },
  switch: {
    body: 40, half: 12,
    dotSkip: s => (s.p.closed ? null : 'all'),
    draw(pen, s) {
      const ang = s.p.closed ? 0 : -0.45;
      pen.begin(); pen.M(-20, 0); pen.L(-20 + Math.cos(ang) * 40, Math.sin(ang) * 40); pen.stroke(0);
      pen.begin(); pen.circle(-20, 0, 2.6); pen.circle(20, 0, 2.6); pen.fill('body');
    },
  },
  pot: {
    leads: s => [{ pin: 0, pts: [s.pins[0], [-16, 0]] }, { pin: 1, pts: [s.pins[1], [16, 0]] }, { pin: 2, pts: [s.pins[2], [0, -12]] }],
    bbox: () => [-18, -14, 18, 8],
    draw(pen, s) {
      pen.begin(); zigzag(pen, -16, 16); pen.stroke(grad(0, 1, -16, 0, 16, 0));
      if (s.variant === 'trimmer') { pen.begin(); pen.M(-5, -9); pen.L(5, -9); pen.stroke(2, 2); }
      else {
        // the wiper sits where the position puts it on the track (A = left end, B = right end)
        const wx = -14 + 28 * Math.min(1, Math.max(0, Number(s.p?.pos ?? 0.5)));
        pen.begin(); pen.M(0, -12); pen.L(wx, -12); pen.stroke(2);
        pen.begin(); pen.M(wx - 4, -12); pen.L(wx, -6); pen.L(wx + 4, -12); pen.Z(); pen.fill(2);
      }
      if (s.variant === 'rheostat') { pen.begin(); pen.M(0, -12); pen.L(16, -12); pen.L(16, 0); pen.stroke('body', 1.2, [3, 2]); }
    },
  },
  xfmr: {
    leads: s => [
      { pin: 0, pts: [s.pins[0], [-12, -40], [-12, -30]] }, { pin: 1, pts: [s.pins[1], [-12, 40], [-12, 30]] },
      { pin: 2, pts: [s.pins[2], [12, -40], [12, -30]] }, { pin: 3, pts: [s.pins[3], [12, 40], [12, 30]] },
    ],
    bbox: () => [-22, -32, 22, 32],
    draw(pen) {
      pen.begin(); pen.M(-12, -30);
      for (let k = 0; k < 4; k++) pen.A(-12, -22.5 + k * 15, 7.5, -Math.PI / 2, Math.PI / 2, false);
      pen.stroke(grad(0, 1, 0, -30, 0, 30));
      pen.begin(); pen.M(12, -30);
      for (let k = 0; k < 4; k++) pen.A(12, -22.5 + k * 15, 7.5, -Math.PI / 2, Math.PI / 2, true);
      pen.stroke(grad(2, 3, 0, -30, 0, 30));
      pen.begin(); pen.M(-2.5, -32); pen.L(-2.5, 32); pen.M(2.5, -32); pen.L(2.5, 32); pen.stroke('body', 1.5);
      pen.begin(); pen.circle(-22, -30, 2.2); pen.circle(22, -30, 2.2); pen.fill('body');
    },
  },
  vswitch: {
    leads: s => [
      { pin: 0, pts: [s.pins[0], [-20, 0]] }, { pin: 1, pts: [s.pins[1], [20, 0]] },
      { pin: 2, pts: [s.pins[2], [-20, 32]] }, { pin: 3, pts: [s.pins[3], [20, 32]] },
    ],
    bbox: () => [-26, -20, 26, 32],
    draw(pen, s: SymState) {
      const on = s.live?.pinI ? Math.abs(s.live.pinI[0]) > 1e-6 : false;
      const ang = on ? 0 : -0.45;
      pen.begin(); pen.M(-20, 0); pen.L(-20 + Math.cos(ang) * 40, Math.sin(ang) * 40); pen.stroke(0);
      pen.begin(); pen.circle(-20, 0, 2.6); pen.circle(20, 0, 2.6); pen.fill('body');
      pen.begin(); pen.rect(-24, 22, 48, 10); pen.stroke('body', 1.5);
      pen.begin(); pen.M(0, 22); pen.L(0, -6); pen.stroke('body', 1.5, [3, 3]);
      pen.text('+', -14, 27, { size: 9, weight: 600 });
      pen.text('−', 14, 27, { size: 9, weight: 600 });
    },
  },
};
