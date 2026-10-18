// Layout helpers shared by the example sources.

/** Vertical two-pin part centred between y1 (top) and y2 (bottom) at column x, with leads to y1 and y2.
 *  opts: {len=4, flip=false (pin 0 at the bottom), variant, lead=true}. Returns the part. */
export function vert(c, id, type, x, y1, y2, p, opts = {}) {
  const len = opts.len ?? 4;
  const top = Math.round((y1 + y2 - len) / 2);
  const a = [x, top], b = [x, top + len];
  const part = c.add(id, type, opts.flip ? [b, a] : [a, b], p, opts.variant);
  if (opts.lead !== false) { c.wire([x, y1], a); c.wire(b, [x, y2]); }
  return part;
}

/** Horizontal two-pin part centred between x1 (left) and x2 (right) on row y, leads to x1 and x2.
 *  opts: {len=4, flip=false (pin 0 on the right), variant}. */
export function horz(c, id, type, y, x1, x2, p, opts = {}) {
  const len = opts.len ?? 4;
  const left = Math.round((x1 + x2 - len) / 2);
  const a = [left, y], b = [left + len, y];
  const part = c.add(id, type, opts.flip ? [b, a] : [a, b], p, opts.variant);
  if (opts.lead !== false) { c.wire([x1, y], a); c.wire(b, [x2, y]); }
  return part;
}

/** Split supply: V+ source on top of V- source, middle grounded, at column x from yTop (6 units per source pair = 8 tall).
 *  Labels VCC / VEE on the outer ends. Returns {top, mid, bot}. */
export function splitSupply(c, x, yTop, v = 12, ids = ['VP', 'VN']) {
  c.add(ids[0], 'vdc', [[x, yTop], [x, yTop + 4]], { v });
  c.add(ids[1], 'vdc', [[x, yTop + 4], [x, yTop + 8]], { v });
  c.wire([x, yTop + 4], [x + 2, yTop + 4]);
  c.gnd([x + 2, yTop + 4]);
  c.label('VCC', [x, yTop]);
  c.label('VEE', [x, yTop + 8]);
  return { top: [x, yTop], mid: [x, yTop + 4], bot: [x, yTop + 8] };
}

/** Op-amp supply stubs: short wires from v+ / v- pins with VCC / VEE labels at their ends. */
export function opampRails(c, id, len = 1) {
  const vp = c.pin(id, 'v+'), vn = c.pin(id, 'v-');
  const dir = (p, q) => [Math.sign(p[0] - q[0]), Math.sign(p[1] - q[1])];
  // stub away from the body: direction from the other rail pin through this one
  const d1 = dir(vp, vn), d2 = dir(vn, vp);
  const e1 = [vp[0] + d1[0] * len, vp[1] + d1[1] * len], e2 = [vn[0] + d2[0] * len, vn[1] + d2[1] * len];
  c.wire(vp, e1); c.label('VCC', e1);
  c.wire(vn, e2); c.label('VEE', e2);
}
