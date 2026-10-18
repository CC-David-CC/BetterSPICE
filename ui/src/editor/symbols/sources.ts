// Sources: vdc, vsin, vpulse, vpwl, idc, isin, battery, vcvs, vccs, gnd.
import type { Pen } from './pen';
import { grad, type SymDef } from './types';

const circleBody = (glyph: (pen: Pen) => void, plusMark = true, upright = plusMark): SymDef => ({
  body: 32, half: 17,
  box: plusMark ? () => [-26, -17, 16, 17] : undefined,
  draw(pen) {
    pen.begin(); pen.circle(0, 0, 16); pen.stroke('body', 2.5);
    if (upright) pen.upright(0, 0, () => glyph(pen)); else glyph(pen);
    if (plusMark) { pen.begin(); pen.M(-25, -10); pen.L(-19, -10); pen.M(-22, -13); pen.L(-22, -7); pen.stroke(0, 1.6); }
  },
});

export const sources: Record<string, SymDef> = {
  vdc: circleBody(pen => {
    pen.begin(); pen.M(-10, -4); pen.L(-10, 4); pen.M(-14, 0); pen.L(-6, 0); pen.stroke(0, 2);
    pen.begin(); pen.M(6, 0); pen.L(14, 0); pen.stroke(1, 2);
  }, false),
  vsin: circleBody(pen => {
    pen.begin();
    for (let k = 0; k <= 20; k++) { const x = -9 + k * 0.9, y = -6 * Math.sin((k / 20) * 2 * Math.PI); k ? pen.L(x, y) : pen.M(x, y); }
    pen.stroke('body', 2);
  }),
  vpulse: circleBody(pen => {
    pen.begin(); pen.M(-10, 5); pen.L(-5, 5); pen.L(-5, -5); pen.L(3, -5); pen.L(3, 5); pen.L(10, 5); pen.stroke('body', 2);
  }),
  vpwl: circleBody(pen => {
    pen.begin(); pen.M(-10, 6); pen.L(-4, -5); pen.L(2, 1); pen.L(10, -6); pen.stroke('body', 2);
  }),
  idc: circleBody(pen => {
    // current leaves the + pin (pin 1, -x side): arrow points towards -x
    pen.begin(); pen.M(9, 0); pen.L(-8, 0); pen.stroke('body', 2);
    pen.begin(); pen.M(-10, 0); pen.L(-3, -5); pen.L(-3, 5); pen.Z(); pen.fill('body');
  }, false),
  isin: circleBody(pen => {
    pen.begin(); pen.M(9, 0); pen.L(-6, 0); pen.stroke('body', 2);
    pen.begin(); pen.M(-9, 0); pen.L(-2, -5); pen.L(-2, 5); pen.Z(); pen.fill('body');
    pen.begin(); pen.M(0, 9); pen.Q(3, 6, 6, 9); pen.Q(9, 12, 12, 9); pen.stroke('body', 1.5);
  }, false),
  battery: {
    body: 16, half: 13,
    box: () => [-15, -15, 10, 13],
    dotSkip: () => [-4, 4],
    draw(pen) {
      pen.begin(); pen.M(-6, -12); pen.L(-6, 12); pen.stroke(0, 2.5);
      pen.begin(); pen.M(-1, -6); pen.L(-1, 6); pen.stroke(0, 4);
      pen.begin(); pen.M(3, -12); pen.L(3, 12); pen.stroke(1, 2.5);
      pen.begin(); pen.M(8, -6); pen.L(8, 6); pen.stroke(1, 4);
      pen.begin(); pen.M(-14, -12); pen.L(-10, -12); pen.M(-12, -14); pen.L(-12, -10); pen.stroke(0, 1.5);
    },
  },
  gnd: {
    leads: s => [{ pin: 0, pts: [s.pins[0], [0, 12]] }],
    bbox: () => [-12, 0, 12, 24],
    draw(pen) {
      pen.begin(); pen.M(-11, 12); pen.L(11, 12); pen.M(-6, 17); pen.L(6, 17); pen.M(-2, 22); pen.L(2, 22); pen.stroke(0);
    },
  },
};

const controlled = (glyph: (pen: Pen) => void): SymDef => ({
  leads: s => [
    { pin: 0, pts: [s.pins[0], [0, -16]] }, { pin: 1, pts: [s.pins[1], [0, 16]] },
    { pin: 2, pts: [s.pins[2], [-26, -20]] }, { pin: 3, pts: [s.pins[3], [-26, 20]] },
  ],
  bbox: () => [-26, -17, 17, 26],
  draw(pen) {
    pen.begin(); pen.M(0, -16); pen.L(16, 0); pen.L(0, 16); pen.L(-16, 0); pen.Z(); pen.stroke(grad(0, 1, 0, -16, 0, 16), 2.5);
    glyph(pen);
    pen.text('+', -22, -11, { size: 10, weight: 600 });
    pen.text('−', -22, 11, { size: 10, weight: 600 });
  },
});
sources.vcvs = controlled(pen => {
  pen.begin(); pen.M(-3, -7); pen.L(3, -7); pen.M(0, -10); pen.L(0, -4); pen.M(-3, 7); pen.L(3, 7); pen.stroke('body', 1.6);
});
sources.vccs = controlled(pen => {
  pen.begin(); pen.M(0, -8); pen.L(0, 6); pen.stroke('body', 1.8);
  pen.begin(); pen.M(0, 9); pen.L(-4, 2); pen.L(4, 2); pen.Z(); pen.fill('body');
});
