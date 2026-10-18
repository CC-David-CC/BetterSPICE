// Placement post-pass for the net-driven layouts: sources that sit in a row above the circuit are docked in a column
// on the left (signal flows left to right, ground at the bottom), then empty channels between parts are collapsed so the
// schematic is compact. Runs before routing; it only translates whole parts, so connectivity is untouched.
import { bodyOf } from '../../tools/validate-examples/lib/check.mjs';

const SRC = new Set(['vdc', 'vsquare', 'vsin', 'vpwl', 'vpulse', 'vfunc', 'isin', 'idc', 'ifunc', 'battery']);

function bbox(p) {
  const b = bodyOf(p);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of p.pins) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  if (b?.rect) { x0 = Math.min(x0, b.rect[0]); y0 = Math.min(y0, b.rect[1]); x1 = Math.max(x1, b.rect[2]); y1 = Math.max(y1, b.rect[3]); }
  return [Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1)];
}

function shiftPart(L, p, dx, dy) {
  p.pins = p.pins.map(q => [q[0] + dx, q[1] + dy]);
  for (const q of L.pins) if (q.part === p) q.pt = [p.pins[q.j][0], p.pins[q.j][1]];
}

export function arrange(L, o = {}) {
  const c = L.c;
  const real = c.parts.filter(p => p.type !== 'gnd');
  // ---- 1. dock the source row on the left
  const srcs = real.filter(p => SRC.has(p.type) && p.pins.length === 2 && p.pins[0][0] === p.pins[1][0]);
  const others = real.filter(p => !srcs.includes(p));
  if (srcs.length && others.length && o.dock !== false) {
    const top = Math.min(...others.map(p => bbox(p)[1]));
    const row = srcs.filter(p => Math.min(p.pins[0][1], p.pins[1][1]) <= top + 1);
    if (row.length) {
      const left = Math.min(...others.map(p => bbox(p)[0]));
      row.sort((a, b) => a.pins[0][0] - b.pins[0][0] || a.pins[0][1] - b.pins[0][1]);
      const per = 6; // sources per column
      row.forEach((p, k) => {
        const col = Math.floor(k / per), idx = k % per;
        const x = left - 10 - col * 8, y = top + idx * 9;
        const cur = [Math.min(p.pins[0][0], p.pins[1][0]), Math.min(p.pins[0][1], p.pins[1][1])];
        shiftPart(L, p, x - cur[0], y - cur[1]);
      });
    }
  }
  // ---- 2. collapse empty channels
  const ex = 3, ey = 3;
  const boxes = c.parts.filter(p => p.type !== 'gnd').map(p => { const b = bbox(p); return [b[0] - ex, b[1] - ey, b[2] + ex, b[3] + ey]; });
  const axis = (i) => {
    const iv = boxes.map(b => [b[i], b[i + 2]]).sort((a, b) => a[0] - b[0]);
    const cuts = []; let reach = iv[0][1], removed = 0; // (position, amount removed after position)
    for (let k = 1; k < iv.length; k++) { if (iv[k][0] > reach) { const gap = iv[k][0] - reach; cuts.push([reach, gap]); } reach = Math.max(reach, iv[k][1]); }
    return (v) => { let s = 0; for (const [at, g] of cuts) if (v > at) s += Math.min(g, v - at); return v - s; };
  };
  const fx = axis(0), fy = axis(1);
  const mp = (q) => [fx(q[0]), fy(q[1])];
  for (const p of c.parts) p.pins = p.pins.map(mp);
  for (const q of L.pins) q.pt = [q.part.pins[q.j][0], q.part.pins[q.j][1]];
  c.wires = c.wires.map(w => { const a = mp([w[0], w[1]]), b = mp([w[2], w[3]]); return [a[0], a[1], b[0], b[1]]; });
  c.labels = c.labels.map(l => ({ ...l, at: mp(l.at) }));
}
