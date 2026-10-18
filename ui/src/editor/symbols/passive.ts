// Passive symbols: res, cap, ind, pot, xfmr, switch, vswitch, fuse.
import type { Pen } from './pen';
import { grad, type SymDef, type SymState } from './types';

function zigzag(pen: Pen, x0: number, x1: number, amp = 6) {
  const n = 8, w = (x1 - x0) / n;
  pen.M(x0, 0);
  for (let k = 1; k < n; k++) pen.L(x0 + k * w, k % 2 ? -amp : amp);
  pen.L(x1, 0);
}

export const passive: Record<string, SymDef> = {
  res: {
    body: 32, half: 10,
    draw(pen) { pen.begin(); zigzag(pen, -16, 16); pen.stroke(grad(0, 1, -16, 0, 16, 0)); },
  },
  cap: {
    body: 8, half: 13,
    dotSkip: () => [-4, 4],
    draw(pen) {
      pen.begin(); pen.M(-4, -12); pen.L(-4, 12); pen.stroke(0);
      pen.begin(); pen.M(4, -12); pen.L(4, 12); pen.stroke(1);
    },
  },
  ind: {
    body: 36, half: 6,
    draw(pen) {
      pen.begin(); pen.M(-18, 0);
      for (let k = 0; k < 4; k++) pen.A(-13.5 + k * 9, 0, 4.5, Math.PI, 0, false);
      pen.stroke(grad(0, 1, -18, 0, 18, 0));
    },
  },
  fuse: {
    body: 30, half: 7,
    draw(pen) {
      pen.begin(); pen.rect(-15, -6, 30, 12); pen.stroke('body', 2);
      pen.begin(); pen.M(-15, 0); pen.L(15, 0); pen.stroke(grad(0, 1, -15, 0, 15, 0), 2);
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
    draw(pen) {
      pen.begin(); zigzag(pen, -16, 16); pen.stroke(grad(0, 1, -16, 0, 16, 0));
      pen.begin(); pen.M(-4, -14); pen.L(0, -7); pen.L(4, -14); pen.Z(); pen.fill(2);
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
