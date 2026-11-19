// Hand-layout helper for the EX2 examples (logic half): the EX1 hand() helper plus horizontal sources, lamps and rail stubs.
//   H.sq / H.pw / H.dc (id, x, y, ...)  horizontal source: + pin at (x, y), body to the left, ground at (x-4, y)
//   H.lamp(id, ref, color, dy, r)       resistor + LED to ground: wire from ref, 2 right, dy up/down, then R and LED to ground
//   H.vcc(ref, len) / H.low(ref, len)   stub of len to the left of a pin: rail label VCC / ground symbol
//   H.up(ref, len, kind)                stub above a pin (kind 'gnd' or 'VCC'), H.down for below
import { hand } from './_ex1.mjs';
export function h2(c) {
  const H = hand(c);
  const P = (r) => H.pt(r);
  H.hsrc = (id, type, x, y, p, net) => { c.two(id, type, [x, y], 'l', 4, p); if (net) H.lab(net, [x, y]); H.gnd([x - 4, y]); return H; };
  H.sq = (id, x, y, net, freq, o = {}) => H.hsrc(id, 'vsquare', x, y, { vlo: 0, vhi: 5, freq, ...o }, net);
  H.pw = (id, x, y, net, points) => H.hsrc(id, 'vpwl', x, y, { points }, net);
  H.dc = (id, x, y, net, v) => H.hsrc(id, 'vdc', x, y, { v }, net);
  H.lamp = (id, ref, color = 'red', dy = 0, r = 330, gap = 2) => {
    const p = P(ref), y = p[1] + dy, x = p[0] + gap;
    c.two('R' + id, 'res', [x, y], 'r', 3, { r }); c.two(id, 'led', [x + 3, y], 'r', 4, { color });
    H.gnd([x + 7, y]);
    if (dy) c.wire(p, [x, p[1]], [x, y]); else c.wire(p, [x, y]);
    return H;
  };
  H.stub = (ref, name, len = 2) => { const p = P(ref); c.wire([p[0] - len, p[1]], p); c.label(name, [p[0] - len, p[1]]); return H; };
  H.stubR = (ref, name, len = 2) => { const p = P(ref); c.wire(p, [p[0] + len, p[1]]); c.label(name, [p[0] + len, p[1]]); return H; };
  // lamp to the left of a pin: wire 2 left, dy aside, then R and LED going left to ground at their end
  H.lampL = (id, ref, color = 'red', dy = 0, r = 330, gap = 2) => {
    const p = P(ref), y = p[1] + dy, x = p[0] - gap;
    c.two('R' + id, 'res', [x, y], 'l', 3, { r }); c.two(id, 'led', [x - 3, y], 'l', 4, { color });
    H.gnd([x - 7, y]);
    if (dy) c.wire(p, [x, p[1]], [x, y]); else c.wire(p, [x, y]);
    return H;
  };
  H.vcc = (ref, len = 2) => H.stub(ref, 'VCC', len);
  H.low = (ref, len = 2) => { const p = P(ref); c.wire([p[0] - len, p[1]], p); c.label('GND', [p[0] - len, p[1]]); return H; };
  H.up = (ref, len = 2, kind = 'gnd') => { const p = P(ref); c.wire([p[0], p[1] - len], p); if (kind === 'gnd') H.gnd([p[0], p[1] - len]); else c.label(kind, [p[0], p[1] - len]); return H; };
  H.down = (ref, len = 2, kind = 'gnd') => { const p = P(ref); c.wire(p, [p[0], p[1] + len]); if (kind === 'gnd') H.gnd([p[0], p[1] + len]); else c.label(kind, [p[0], p[1] + len]); return H; };
  // ground for a pin whose body sits below it (a ground symbol hangs down from its pin): hook the wire up, aside and down
  H.gtop = (ref, dx = -3) => { const p = P(ref); c.wire(p, [p[0], p[1] - 2], [p[0] + dx, p[1] - 2], [p[0] + dx, p[1]]); H.gnd([p[0] + dx, p[1]]); return H; };
  // Stubs with net labels on the named pins of a placed multi-pin part ('GND' / 0 = ground symbol at the end of the stub)
  H.stubs = (id, nets, len = 2) => {
    const part = c.byId.get(id), xs = part.pins.map(q => q[0]), ys = part.pins.map(q => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (const [pin, net] of Object.entries(nets)) {
      const q = c.pin(id, pin);
      const d = q[0] === x0 ? [-1, 0] : q[0] === x1 ? [1, 0] : q[1] === y0 ? [0, -1] : [0, 1];
      const e = [q[0] + d[0] * len, q[1] + d[1] * len];
      c.wire(q, e);
      if (net === 0) H.gnd(e); else c.label(net, e);
    }
    return H;
  };
  H.rail = (id, x, y, v = 5, net = 'VCC') => { c.two(id, 'vdc', [x, y], 'd', 4, { v }); H.lab(net, [x, y]); H.gnd([x, y + 4]); return H; };
  return H;
}
