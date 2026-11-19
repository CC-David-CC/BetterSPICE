// Hand-layout helper for the EX1 round 2 examples: parts at explicit positions, wires between named pins.
// A reference is [x, y] or 'ID.pin' ('R1.0' = pin 0 of a two-pin part, 'U1.out' = pin by name).
//   H.w(a, b, ...)  wire with an elbow, horizontal first;  H.wv(...)  elbow vertical first
//   H.lab(name, ref) net label (rail flag) on a point;   H.gnd(ref) ground symbol on a point
//   H.pr(label, ref) voltage probe;  H.tp(label, ref) label and probe on one net
export function hand(c) {
  const pt = (r) => {
    if (Array.isArray(r)) return r;
    const [id, n] = r.split('.');
    return c.pin(id, /^\d+$/.test(n) ? +n : n);
  };
  const route = (refs, vFirst) => {
    const pts = refs.map(pt), out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = out[out.length - 1], b = pts[i];
      if (a[0] !== b[0] && a[1] !== b[1]) out.push(vFirst ? [a[0], b[1]] : [b[0], a[1]]);
      out.push(b);
    }
    c.wire(...out);
  };
  const H = {
    c, pt,
    w: (...r) => (route(r, false), H),
    wv: (...r) => (route(r, true), H),
    lab: (n, r) => (c.label(n, pt(r)), H),
    gnd: (r) => (c.gnd(pt(r)), H),
    pr: (l, r) => (c.v(l, pt(r)), H),
    tp: (n, r) => (c.label(n, pt(r)), c.v(n, pt(r)), H),
    i: (l, id, pin) => (c.i(l, id, pin), H),
    // vertical source at (x, y): + at the top; net label on the top pin, ground at the bottom
    vsrc: (id, type, x, y, p, net, variant) => { c.two(id, type, [x, y], 'd', 4, p, variant); if (net) H.lab(net, [x, y]); H.gnd([x, y + 4]); return H; },
  };
  return H;
}
