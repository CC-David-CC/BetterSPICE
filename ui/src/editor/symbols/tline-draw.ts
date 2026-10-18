// Transmission-line symbols (tline, tline_diff; DEVICES_EXT.md B16). The variant is the cross section and picks the
// drawing: a coax-style cylinder for the ideal line and coax, a trace over a ground plane for PCB microstrip / CPWG,
// a trace between two planes for stripline, a wire over a plane, a wire pair and a twisted pair.
// Pins (local grid): A+ (-3,-1), A− (-3,1), B+ (3,-1), B− (3,1); the pair adds refA (-2,2), refB (2,2) and uses
// A1/A2/B1/B2 in the corners. Local px, rotation 0, y down.
import type { Pen, Style } from './pen';
import { grad, type Lead, type SymDef, type SymState } from './types';

type Pt = [number, number];
const L = (pin: number, ...pts: Pt[]): Lead => ({ pin, pts });
const line = (pen: Pen, st: Style, w: number, ...pts: Pt[]) => { pen.begin(); pen.M(pts[0][0], pts[0][1]); for (let k = 1; k < pts.length; k++) pen.L(pts[k][0], pts[k][1]); pen.stroke(st, w); };
const X0 = -36, X1 = 36;

/** Cylinder from X0 to X1, radius r, centred on y = 0 (left end a full ellipse, right end the visible half). */
function cylinder(pen: Pen, r: number, braid: boolean) {
  pen.begin(); pen.M(X0, -r); pen.Q(X0 - 10, 0, X0, r); pen.Q(X0 + 10, 0, X0, -r); pen.stroke('body', 1.6);
  line(pen, 'body', 1.6, [X0, -r], [X1, -r]); line(pen, 'body', 1.6, [X0, r], [X1, r]);
  pen.begin(); pen.M(X1, -r); pen.Q(X1 + 10, 0, X1, r); pen.stroke('body', 1.6);
  if (braid) for (let x = X0 + 8; x < X1; x += 8) line(pen, 'body', 0.8, [x, -r], [x + 5, r]);
}
/** Ground plane at y with hatching below (x from a to b). */
function plane(pen: Pen, y: number, a = -42, b = 42, below = true) {
  line(pen, 'body', 2.4, [a, y], [b, y]);
  const d = below ? 5 : -5;
  for (let x = a + 4; x <= b; x += 8) line(pen, 'body', 0.8, [x, y], [x - 4, y + d]);
}
const trace = (pen: Pen, y: number, st: Style, h = 5) => { pen.begin(); pen.rect(X0, y - h / 2, X1 - X0, h); pen.fill(st); };
/** Two wires twisting from x = X0 to X1 around y = c with amplitude a. */
function twist(pen: Pen, c: number, a: number, s1: Style, s2: Style) {
  for (const [sgn, st] of [[1, s1], [-1, s2]] as [number, Style][]) {
    pen.begin();
    for (let k = 0; k <= 36; k++) {
      const x = X0 + (X1 - X0) * k / 36, y = c - sgn * a * Math.cos(Math.PI * 3 * k / 36);
      if (k === 0) pen.M(x, y); else pen.L(x, y);
    }
    pen.stroke(st, 2);
  }
}

const SINGLE: SymDef = {
  leads: (s: SymState) => {
    const [ap, am, bp, bm] = s.pins;
    const v = s.variant || 'ideal';
    if (v === 'stripline') return [L(0, ap, [-46, -20], [-46, 0], [X0, 0]), L(1, am, [-42, 20], [-42, 12]), L(2, bp, [46, -20], [46, 0], [X1, 0]), L(3, bm, [42, 20], [42, 12])];
    if (v === 'microstrip' || v === 'cpwg') return [L(0, ap, [X0, -20], [X0, -8]), L(1, am, [-42, 20], [-42, 10]), L(2, bp, [X1, -20], [X1, -8]), L(3, bm, [42, 20], [42, 10])];
    if (v === 'wire') return [L(0, ap, [X0, -20], [X0, -6]), L(1, am, [-42, 20], [-42, 10]), L(2, bp, [X1, -20], [X1, -6]), L(3, bm, [42, 20], [42, 10])];
    if (v === 'pair' || v === 'twisted') return [L(0, ap, [-44, -20], [-44, -7], [X0, -7]), L(1, am, [-44, 20], [-44, 7], [X0, 7]), L(2, bp, [44, -20], [44, -7], [X1, -7]), L(3, bm, [44, 20], [44, 7], [X1, 7])];
    // ideal / coax: centre conductor into the axis, shield to the bottom pins
    return [L(0, ap, [-48, -20], [-48, 0], [X0 - 4, 0]), L(1, am, [-28, 20], [-28, 12]), L(2, bp, [48, -20], [48, 0], [X1 + 4, 0]), L(3, bm, [28, 20], [28, 12])];
  },
  bbox: () => [-50, -24, 50, 24],
  draw(pen, s) {
    const v = s.variant || 'ideal';
    const sig = grad(0, 2, X0, 0, X1, 0), ret = grad(1, 3, X0, 0, X1, 0);
    if (v === 'ideal' || v === 'coax') {
      line(pen, sig, 2, [X0 - 4, 0], [X1 + 4, 0]);
      cylinder(pen, 12, v === 'coax');
      pen.text(v === 'coax' ? 'COAX' : 'Z₀', 0, -16, { size: 8, weight: 600, style: 'label' });
    } else if (v === 'microstrip' || v === 'cpwg') {
      trace(pen, -6, sig);
      if (v === 'cpwg') { line(pen, ret, 2, [X0, -6], [X0 - 4, -6]); line(pen, ret, 2, [X1, -6], [X1 + 4, -6]); line(pen, 'body', 1, [-42, -6], [-42, 10]); line(pen, 'body', 1, [42, -6], [42, 10]); }
      plane(pen, 10);
      pen.text(v === 'cpwg' ? 'CPWG' : 'PCB', 0, -14, { size: 8, weight: 600, style: 'label' });
    } else if (v === 'stripline') {
      trace(pen, 0, sig, 4);
      line(pen, 'body', 2.4, [-42, -12], [42, -12]); line(pen, 'body', 2.4, [-42, 12], [42, 12]);
      line(pen, 'body', 1, [-42, -12], [-42, 12]); line(pen, 'body', 1, [42, -12], [42, 12]);
      pen.text('STRIP', 0, -16, { size: 8, weight: 600, style: 'label' });
    } else if (v === 'wire') {
      line(pen, sig, 2.6, [X0, -6], [X1, -6]);
      plane(pen, 10);
      pen.text('WIRE', 0, -14, { size: 8, weight: 600, style: 'label' });
    } else if (v === 'pair') {
      line(pen, sig, 2.2, [X0, -7], [X1, -7]); line(pen, ret, 2.2, [X0, 7], [X1, 7]);
    } else {
      twist(pen, 0, 7, sig, ret);
    }
  },
};

const DIFF: SymDef = {
  leads: (s: SymState) => {
    const [a1, a2, b1, b2, ra, rb] = s.pins;
    const v = s.variant || 'microstrip';
    const y = v === 'twisted' || v === 'wires' ? 7 : 8;
    return [L(0, a1, [-44, -20], [-44, -y], [X0, -y]), L(1, a2, [-44, 20], [-44, y], [X0, y]), L(2, b1, [44, -20], [44, -y], [X1, -y]), L(3, b2, [44, 20], [44, y], [X1, y]),
      L(4, ra, [ra[0], 28]), L(5, rb, [rb[0], 28])];
  },
  bbox: () => [-50, -24, 50, 34],
  draw(pen, s) {
    const v = s.variant || 'microstrip';
    const s1 = grad(0, 2, X0, 0, X1, 0), s2 = grad(1, 3, X0, 0, X1, 0);
    if (v === 'twisted') twist(pen, 0, 7, s1, s2);
    else if (v === 'wires') { line(pen, s1, 2.4, [X0, -7], [X1, -7]); line(pen, s2, 2.4, [X0, 7], [X1, 7]); }
    else { trace(pen, -8, s1); trace(pen, 8, s2); }
    if (v === 'stripline') { line(pen, 'body', 2.4, [-42, -16], [42, -16]); line(pen, 'body', 1, [-42, -16], [-42, 28]); line(pen, 'body', 1, [42, -16], [42, 28]); }
    plane(pen, 28, -46, 46);
    pen.text('DIFF', 0, 22, { size: 8, weight: 600, style: 'label' });
  },
};

export const TLINE_DRAW: Record<string, SymDef> = { tline: SINGLE, tline_diff: DIFF };
