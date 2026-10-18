// Logic gates: not, and, or, nand, nor, xor (dff, counter4 and pwmgen use the generic IC box).
import type { Pen } from './pen';
import type { SymDef, SymState } from './types';

function andShape(pen: Pen) { pen.begin(); pen.M(-24, -26); pen.L(0, -26); pen.A(0, 0, 26, -Math.PI / 2, Math.PI / 2, false); pen.L(-24, 26); pen.Z(); }
function orShape(pen: Pen) { pen.begin(); pen.M(-28, -26); pen.L(-10, -26); pen.Q(16, -24, 30, 0); pen.Q(16, 24, -10, 26); pen.L(-28, 26); pen.Q(-14, 0, -28, -26); pen.Z(); }

function gate(kind: string): SymDef {
  const bubble = kind === 'nand' || kind === 'nor';
  const isOr = kind === 'or' || kind === 'nor' || kind === 'xor';
  const right = isOr ? 30 : 26;
  const outEnd = bubble ? right + 8 : right;
  return {
    leads: (s: SymState) => [
      { pin: 0, pts: [s.pins[0], [isOr ? -22 : -24, -20]] },
      { pin: 1, pts: [s.pins[1], [isOr ? -22 : -24, 20]] },
      { pin: 2, pts: [s.pins[2], [outEnd, 0]] },
    ],
    bbox: () => [kind === 'xor' ? -36 : -28, -27, outEnd, 27],
    draw(pen) {
      if (isOr) orShape(pen); else andShape(pen);
      pen.stroke('body', 2.2);
      if (kind === 'xor') { pen.begin(); pen.M(-35, -26); pen.Q(-21, 0, -35, 26); pen.stroke('body', 2.2); }
      if (bubble) { pen.begin(); pen.circle(right + 4, 0, 4); pen.stroke('body', 2); }
    },
  };
}

export const digital: Record<string, SymDef> = {
  not: {
    leads: s => [{ pin: 0, pts: [s.pins[0], [-22, 0]] }, { pin: 1, pts: [s.pins[1], [26, 0]] }],
    bbox: () => [-22, -17, 26, 17],
    draw(pen) {
      pen.begin(); pen.M(-22, -16); pen.L(14, 0); pen.L(-22, 16); pen.Z(); pen.stroke('body', 2.2);
      pen.begin(); pen.circle(18, 0, 4); pen.stroke('body', 2);
    },
  },
  and: gate('and'), or: gate('or'), nand: gate('nand'), nor: gate('nor'), xor: gate('xor'),
};
