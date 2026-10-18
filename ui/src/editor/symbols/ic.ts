// Generic IC box symbol: draws any type that has an `ic` pin table in the catalog (power blocks, 555, ctrl,
// controllers, drivers, mixed-signal blocks). New IC types only need a pin table.
import { CATALOG } from './catalog';
import { icLayout, IC_LABEL_SIZE, type IcLayout } from './iclayout';
import type { SymDef, SymState } from './types';
import type { Pen } from './pen';

export function layoutFor(s: SymState): IcLayout | null {
  const info = CATALOG[s.type];
  if (!info || !info.ic) return null;
  return icLayout(info.ic(s.variant, { ...info.params, ...s.p }));
}

function codeGlyph(pen: Pen, x: number, y: number) {
  // "</>" glyph
  pen.begin(); pen.M(x - 4, y - 4); pen.L(x - 8, y); pen.L(x - 4, y + 4); pen.M(x + 4, y - 4); pen.L(x + 8, y); pen.L(x + 4, y + 4); pen.M(x + 1.5, y - 5); pen.L(x - 1.5, y + 5);
  pen.stroke('accent', 1.4);
}

/** Types that report a live duty per output (extra.<pin>_duty). */
export const DUTY_TYPES = new Set(['ctrl', 'pwmgen']);

export const icSymbol: SymDef = {
  leads: s => {
    const L = layoutFor(s);
    if (!L) return [];
    return L.pins.map((_, k) => ({ pin: k, pts: [s.pins[k], L.ends[k]] }));
  },
  bbox: s => {
    const L = layoutFor(s);
    if (!L) return [-20, -20, 20, 20];
    // blocks with PWM outputs print a live duty readout over their right-side leads: the box covers it
    if (DUTY_TYPES.has(s.type)) return [L.box[0], L.box[1], L.box[2] + 22, L.box[3]];
    return L.box;
  },
  draw(pen, s) {
    const L = layoutFor(s);
    if (!L) return;
    const [x0, y0, x1, y1] = L.box;
    pen.begin(); pen.rect(x0, y0, x1 - x0, y1 - y0); pen.stroke('body', 2);
    L.spec.pins.forEach((p, k) => {
      const lb = L.labels[k];
      pen.text(lb.text ?? p.name, lb.x, lb.y, { size: IC_LABEL_SIZE, weight: 500, align: lb.align, style: 'label' });
    });
    pen.text(L.spec.title, L.title.x, L.title.y, { size: L.title.size, weight: 700, style: 'value' });
    if (L.spec.glyph === 'code') codeGlyph(pen, x1 - 14, y0 + 10);
    // live duty readout next to PWM outputs (ctrl / pwmgen engines report extra.out<k>_duty)
    const ex = s.live?.extra;
    if (ex) {
      L.spec.pins.forEach((p, k) => {
        const d = ex[p.name + '_duty'];
        if (typeof d === 'number' && isFinite(d)) {
          const at = s.pins[k];
          const e = L.ends[k], dir = Math.sign(at[0] - e[0]) || 1;
          pen.text(Math.round(d * 100) + '%', e[0] + dir * 3, at[1] - 9, { size: 9, weight: 600, style: 'accent', align: dir > 0 ? 'left' : 'right' });
        }
      });
    }
  },
};
