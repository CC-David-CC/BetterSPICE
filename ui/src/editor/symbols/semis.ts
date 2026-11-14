// Semiconductors: diode (variants), led, npn/pnp (darlington), nmos/pmos (enh, dep, 4pin, power, gan, sic), njf/pjf, igbt.
import type { Pen, Style } from './pen';
import { grad, type SymDef, type SymState } from './types';

const LED_RGB: Record<string, string> = {
  red: '239, 68, 68', green: '34, 197, 94', blue: '59, 130, 246', yellow: '250, 204, 21', white: '240, 240, 240',
  orange: '255, 136, 0', amber: '255, 170, 0', ir: '150, 40, 40', uv: '139, 92, 246',
};
export const ledRgb = (c?: string) => LED_RGB[String(c || 'red').toLowerCase()] || LED_RGB.red;

function triangle(pen: Pen, x0: number, x1: number, h = 8) { pen.begin(); pen.M(x0, -h); pen.L(x1, 0); pen.L(x0, h); pen.Z(); }

export const semis: Record<string, SymDef> = {
  diode: {
    body: 16, half: 10,
    box: s => (s.variant === 'zener' || s.variant === 'tvs' || s.variant === 'tvs_bi' ? [s.variant === 'zener' ? -8 : -12, -12, 12, 12] : s.variant === 'schottky' || s.variant === 'varactor' ? [-8, -9, 13, 9] : [-8, -9, 9, 9]),
    draw(pen, s) {
      const g = grad(0, 1, -8, 0, 8, 0);
      const v = s.variant || 'rectifier';
      if (v === 'tvs' || v === 'tvs_bi') {
        triangle(pen, -12, 0); pen.stroke(g);
        pen.begin(); pen.M(12, -8); pen.L(0, 0); pen.L(12, 8); pen.Z(); pen.stroke(g);
        pen.begin(); pen.M(-4, -11); pen.L(0, -8); pen.L(0, 8); pen.L(4, 11); pen.stroke(g);
        return;
      }
      triangle(pen, -8, 8); pen.stroke(g);
      pen.begin();
      if (v === 'zener') { pen.M(4, -11); pen.L(8, -8); pen.L(8, 8); pen.L(12, 11); }
      else if (v === 'schottky') { pen.M(12, -5); pen.L(12, -8); pen.L(8, -8); pen.L(8, 8); pen.L(4, 8); pen.L(4, 5); }
      else { pen.M(8, -8); pen.L(8, 8); }
      pen.stroke(1);
      if (v === 'varactor') { pen.begin(); pen.M(12, -8); pen.L(12, 8); pen.stroke(1); }
      if (v === 'signal') { pen.begin(); triangle(pen, -8, 8); pen.fill(grad(0, 1, -8, 0, 8, 0)); }
    },
  },
  led: {
    body: 16, half: 22,
    box: s => [-8, -22, s.variant === 'laser' ? 11.5 : 9.5, 22],
    draw(pen, s: SymState) {
      const i = s.live?.i ?? 0;
      // the eye sees light roughly as its square root: a dim LED (1 mA) still shows, full current (15 mA or more) is a solid
      // body with a strong halo; the halo is stacked discs, so it is brightest at the LED and fades outwards
      const lin = Math.max(0, Math.min(1, i / (s.rated ?? 0.015))), k = Math.sqrt(lin);
      if (lin > 0.003) {
        for (let j = 10; j >= 1; j--) { pen.begin(); pen.circle(0, 0, 9 + j * 2.2 * (0.5 + 0.5 * k)); pen.fill({ glow: 0.065 * k, color: s.p.color }); }
        triangle(pen, -8, 8);
        pen.fill({ glow: 0.45 + 0.55 * k, color: s.p.color });
        // a lit LED's die looks white-hot in the middle: a pale core that grows towards full current
        if (k > 0.5) { triangle(pen, -5.5, 2.5, 4); pen.fill({ glow: 0.6 * (k - 0.5) / 0.5, color: 'white' }); }
      }
      triangle(pen, -8, 8); pen.stroke(grad(0, 1, -8, 0, 8, 0));
      pen.begin(); pen.M(8, -8); pen.L(8, 8); pen.stroke(1);
      if (s.variant === 'laser') { pen.begin(); pen.M(11, -8); pen.L(11, 8); pen.stroke(1, 1.5); }
      pen.begin();
      for (const o of [0, 6]) {
        pen.M(-2 + o, -11); pen.L(4 + o, -17); pen.M(4 + o, -17); pen.L(0.5 + o, -16.5); pen.M(4 + o, -17); pen.L(3.5 + o, -13.5);
      }
      pen.stroke('body', 1.5);
    },
  },
};

/* ------------------------------------------------------------ BJT */
function bjt(pnp: boolean): SymDef {
  return {
    leads: s => [
      { pin: 0, pts: [s.pins[0], [20, -24], [-8, -8]] },
      { pin: 1, pts: [s.pins[1], [-10, 0]] },
      { pin: 2, pts: [s.pins[2], [20, 24], [-8, 8]] },
    ],
    bbox: s => [s.variant === 'darlington' ? -17 : s.variant === 'prebias' ? -36 : -12, -26, 22, 26],
    draw(pen, s) {
      pen.begin(); pen.M(-10, -16); pen.L(-10, 16); pen.stroke(1, 3);
      if (s.variant === 'darlington') { pen.begin(); pen.M(-15, -12); pen.L(-15, 12); pen.stroke(1, 1.6); }
      if (s.variant === 'prebias') { pen.begin(); pen.rect(-34, -3.5, 14, 7); pen.stroke('body', 1.4); }
      // emitter arrow on the e lead: (-8, 8) -> (20, 24)
      const ex = 20, ey = 24, bx = -8, by = 8;
      const t = pnp ? 0.3 : 0.8;
      const px = bx + (ex - bx) * t, py = by + (ey - by) * t;
      const ux = (ex - bx), uy = (ey - by), L = Math.hypot(ux, uy), dx = ux / L, dy = uy / L;
      const dir = pnp ? -1 : 1;
      const tipx = px + dir * dx * 5, tipy = py + dir * dy * 5;
      const bxx = px - dir * dx * 4, byy = py - dir * dy * 4;
      pen.begin(); pen.M(tipx, tipy); pen.L(bxx - dy * 4.5, byy + dx * 4.5); pen.L(bxx + dy * 4.5, byy - dx * 4.5); pen.Z(); pen.fill(2);
    },
  };
}
semis.npn = bjt(false);
semis.pnp = bjt(true);

/* ------------------------------------------------------------ MOSFET */
function mos(pch: boolean): SymDef {
  return {
    leads: s => {
      const l = [
        { pin: 0, pts: [s.pins[0], [20, -15], [-6, -15]] as [number, number][] },
        { pin: 1, pts: [s.pins[1], [-14, 0]] as [number, number][] },
        { pin: 2, pts: [s.pins[2], [20, 15], [-6, 15]] as [number, number][] },
      ];
      if (s.pins.length > 3) l.push({ pin: 3, pts: [s.pins[3], [-6, 0]] });
      return l;
    },
    bbox: s => [s.variant === 'gan' || s.variant === 'sic' ? -34 : -16, -22, s.variant === 'power' ? 42 : 22, 22],
    draw(pen, s) {
      const v = s.variant || 'enh';
      const four = s.pins.length > 3;
      pen.begin(); pen.M(-14, -14); pen.L(-14, 14); pen.stroke(1);
      pen.begin();
      if (v === 'dep' || v === 'gan') { pen.M(-6, -20); pen.L(-6, 20); }
      else { pen.M(-6, -20); pen.L(-6, -10); pen.M(-6, -5); pen.L(-6, 5); pen.M(-6, 10); pen.L(-6, 20); }
      pen.stroke(grad(0, 2, 0, -20, 0, 20));
      // body connection (3-pin: tied to source)
      const bodyStyle: Style = four ? 3 : 2;
      if (!four) { pen.begin(); pen.M(-6, 0); pen.L(20, 0); pen.L(20, 15); pen.stroke(2); }
      // arrow on the body line: N points in (towards channel), P points out
      pen.begin();
      if (!pch) { pen.M(-5, 0); pen.L(3, -4.5); pen.L(3, 4.5); }
      else { pen.M(5, 0); pen.L(-3, -4.5); pen.L(-3, 4.5); }
      pen.Z(); pen.fill(bodyStyle);
      if (v === 'power') {
        pen.begin(); pen.M(20, -15); pen.L(34, -15); pen.L(34, 15); pen.L(20, 15); pen.stroke(grad(0, 2, 0, -15, 0, 15), 2);
        pen.begin();
        if (!pch) { pen.M(28, 6); pen.L(40, 6); pen.L(34, -4); pen.Z(); }
        else { pen.M(28, -6); pen.L(40, -6); pen.L(34, 4); pen.Z(); }
        pen.stroke(grad(0, 2, 0, -15, 0, 15), 2);
        pen.begin(); pen.M(28, pch ? 4 : -4); pen.L(40, pch ? 4 : -4); pen.stroke(grad(0, 2, 0, -15, 0, 15), 2);
      }
      if (v === 'gan' || v === 'sic') pen.text(v === 'gan' ? 'GaN' : 'SiC', -26, 16, { size: 8, weight: 600, style: 'label' });
    },
  };
}
semis.nmos = mos(false);
semis.pmos = mos(true);

/* ------------------------------------------------------------ JFET, IGBT */
function jfet(pch: boolean): SymDef {
  return {
    leads: s => [
      { pin: 0, pts: [s.pins[0], [20, -14], [-6, -14]] },
      { pin: 1, pts: [s.pins[1], [-6, 0]] },
      { pin: 2, pts: [s.pins[2], [20, 14], [-6, 14]] },
    ],
    bbox: () => [-26, -22, 22, 22],
    draw(pen) {
      pen.begin(); pen.M(-6, -20); pen.L(-6, 20); pen.stroke(grad(0, 2, 0, -20, 0, 20), 3);
      pen.begin();
      if (!pch) { pen.M(-7, 0); pen.L(-15, -4.5); pen.L(-15, 4.5); }
      else { pen.M(-25, 0); pen.L(-17, -4.5); pen.L(-17, 4.5); }
      pen.Z(); pen.fill(1);
    },
  };
}
semis.njf = jfet(false);
semis.pjf = jfet(true);

semis.igbt = {
  leads: s => [
    { pin: 0, pts: [s.pins[0], [20, -24], [-6, -8]] },
    { pin: 1, pts: [s.pins[1], [-14, 0]] },
    { pin: 2, pts: [s.pins[2], [20, 24], [-6, 8]] },
  ],
  bbox: () => [-16, -26, 22, 26],
  draw(pen) {
    pen.begin(); pen.M(-14, -12); pen.L(-14, 12); pen.stroke(1);
    pen.begin(); pen.M(-6, -16); pen.L(-6, 16); pen.stroke(grad(0, 2, 0, -16, 0, 16), 3);
    const px = -6 + 26 * 0.8, py = 8 + 16 * 0.8, L = Math.hypot(26, 16), dx = 26 / L, dy = 16 / L;
    pen.begin(); pen.M(px + dx * 5, py + dy * 5); pen.L(px - dx * 4 - dy * 4.5, py - dy * 4 + dx * 4.5); pen.L(px - dx * 4 + dy * 4.5, py - dy * 4 - dx * 4.5); pen.Z(); pen.fill(2);
  },
};
