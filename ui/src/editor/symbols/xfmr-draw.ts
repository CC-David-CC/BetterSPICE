// Symbol of xfmr_wdg: coils down the left and right edge with a lead at every tap, the core between them (broken by the
// air gap when there is one), a dot at the dotted end of every winding and the turns of every section beside its coil.
// Everything is generated from the winding definition (editor/xfmr.ts), so the drawing and the pins always agree.
import type { Pt } from '../../engine/types';
import { grad, G, type SymDef, type SymState } from './types';
import { layoutOf, windingsOf, type Terminal } from '../xfmr';

const XC = 24; // coil centre line from the middle, px
const XT = 42; // turns label

function geom(s: SymState) {
  const ws = windingsOf(s.p);
  const lay = layoutOf(ws);
  const byName = new Map(lay.map(t => [t.name, t]));
  const tops = lay.map(t => t.y * G);
  const y0 = Math.min(...tops, 0) - 12, y1 = Math.max(...tops, 0) + 12;
  return { ws, lay, byName, y0, y1 };
}

export const xfmrWdg: SymDef = {
  leads: s => {
    const { lay } = geom(s);
    return lay.map((t: Terminal, k) => ({ pin: k, pts: [s.pins[k] ?? [t.x * G, t.y * G], [(t.side === 'l' ? -1 : 1) * XC, t.y * G] as Pt] }));
  },
  bbox: s => { const g = geom(s); return [-50, g.y0, 50, g.y1]; },
  draw(pen, s) {
    const { ws, lay, byName, y0, y1 } = geom(s);
    const idx = new Map(lay.map((t, k) => [t.name, k]));
    const gapped = Number(s.p?.lg) > 0, ym = (y0 + y1) / 2;
    // core: two lines, broken in the middle by the gap
    pen.begin();
    for (const x of [-3, 3]) {
      if (gapped) { pen.M(x, y0); pen.L(x, ym - 4); pen.M(x, ym + 4); pen.L(x, y1); } else { pen.M(x, y0); pen.L(x, y1); }
    }
    pen.stroke('body', 1.5);
    ws.forEach((w, j) => {
      const ts = w.pins.map(n => byName.get(n)!);
      if (ts.some(t => !t)) return;
      const left = ts[0].side === 'l', xc = (left ? -1 : 1) * XC;
      const first = idx.get(w.pins[0])!, last = idx.get(w.pins[w.pins.length - 1])!;
      const ya = ts[0].y * G, yb = ts[ts.length - 1].y * G;
      pen.begin();
      pen.M(xc, ya);
      for (let k = 0; k < w.turns.length; k++) {
        const a = ts[k].y * G, b = ts[k + 1].y * G, n = Math.max(1, Math.round(Math.abs(b - a) / 20)), r = Math.abs(b - a) / n / 2;
        for (let q = 0; q < n; q++) pen.A(xc, a + (q + 0.5) * (b - a) / n, r, -Math.PI / 2, Math.PI / 2, !left);
      }
      pen.stroke(grad(first, last, 0, Math.min(ya, yb), 0, Math.max(ya, yb)));
      // dots: the dotted end of the winding, and the dotted end of every section wound the other way round
      pen.begin();
      const dot = (y: number, up: boolean) => pen.circle(xc + (left ? -9 : 9), y + (up ? 6 : -6), 2.2);
      const flip = !!w.flip;
      const dotY = flip ? yb : ya;
      dot(dotY, !flip);
      w.turns.forEach((_, k) => {
        if (!w.rev?.[k]) return;
        const a = ts[k].y * G, b = ts[k + 1].y * G;
        // this section's dot is at the end the winding's dot is not
        if (flip) dot(a, true); else dot(b, false);
      });
      pen.fill('body');
      // turns beside each section
      w.turns.forEach((t, k) => {
        const ym = (ts[k].y + ts[k + 1].y) * G / 2;
        pen.text(String(Number.isInteger(t) ? t : Math.round(t * 100) / 100), (left ? -1 : 1) * XT, ym, { size: 9, weight: 600, style: 'value' });
      });
      void j;
    });
  },
};
