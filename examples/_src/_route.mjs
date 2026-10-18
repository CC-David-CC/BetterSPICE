// Wire router for the net-driven layouts (_lay.mjs). Every net is drawn as real orthogonal wires between its pins:
//  - GND pins get a short stub and a ground symbol; rail nets (VCC, V12 ...) and nets forced with L.label() get a stub
//    ending in a net label, so supplies can be read as rails;
//  - every other net is routed as a tree (Dijkstra on the grid, bends and crossings cost extra, wires never run
//    through part bodies, foreign pins or along foreign wires); a pin whose route would be very long, or fails, gets
//    a label stub instead (long runs read better as labels).
import { bodyOf } from '../../tools/validate-examples/lib/check.mjs';
import { arrange } from './_place.mjs';
import { DEVICES } from '../../tools/validate-examples/lib/devices.mjs';

const K = (x, y) => x + ',' + y;
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const dirIdx = (d) => (d[0] === 1 ? 0 : d[1] === 1 ? 1 : d[0] === -1 ? 2 : 3);
const GND = new Set(['GND', '0']);
export const isRail = (n) => /^(VCC\w*|VDD\w*|VSS|VEE|VBAT|V\d+\w*|VPP)$/.test(n);

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(c, v) { const a = this.a; a.push([c, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
}

export function routeLayout(L, opts = {}) {
  const c = L.c;
  const LIMIT = opts.limit ?? 70;
  arrange(L, opts);
  const bodies = c.parts.map(p => ({ p, b: bodyOf(p) })).filter(x => x.b);
  // ---- outward direction of every pin
  for (const q of L.pins) {
    const g = DEVICES[q.part.type];
    const body = bodies.find(x => x.p === q.part)?.b;
    let dir;
    if (body?.seg) {
      const o = q.part.pins[1 - q.j];
      dir = [Math.sign(q.pt[0] - o[0]), Math.sign(q.pt[1] - o[1])];
      if (dir[0] && dir[1]) dir = [dir[0], 0];
    } else if (body?.rect) {
      const r = body.rect, [x, y] = q.pt;
      if (x <= r[0]) dir = [-1, 0]; else if (x >= r[2]) dir = [1, 0];
      else if (y <= r[1]) dir = [0, -1]; else if (y >= r[3]) dir = [0, 1];
      else dir = [1, 0];
    } else dir = [0, 1];
    q.dir = dir; q.ext = !!g?.ext;
  }
  L.checkOverlap(bodies);

  // ---- nets
  const nets = new Map();
  for (const q of L.pins) {
    if (q.net === null) continue;
    if (q.net === undefined) { if (!q.ext) q.net = `NC_${q.part.id}_${q.name}`.replace(/[^A-Za-z0-9_]/g, ''); else continue; }
    const key = GND.has(q.net) ? 'GND' : q.net;
    if (!nets.has(key)) nets.set(key, []);
    nets.get(key).push(q);
  }
  c.netPins = {};
  for (const [n, qs] of nets) c.netPins[n] = qs.map(q => q.pt);

  // ---- grid: bounds, blocked cells (part bodies), pin cells
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const p of c.parts) for (const q of p.pins) { minx = Math.min(minx, q[0]); maxx = Math.max(maxx, q[0]); miny = Math.min(miny, q[1]); maxy = Math.max(maxy, q[1]); }
  const PAD = 10; minx -= PAD; miny -= PAD; maxx += PAD; maxy += PAD;
  const W = maxx - minx + 1, H = maxy - miny + 1;
  const inb = (x, y) => x >= minx && x <= maxx && y >= miny && y <= maxy;
  const blocked = new Set();
  for (const { b } of bodies) {
    if (b.rect) { const [x0, y0, x1, y1] = b.rect; for (let x = Math.ceil(x0 - 0.3); x <= Math.floor(x1 + 0.3); x++) for (let y = Math.ceil(y0 - 0.3); y <= Math.floor(y1 + 0.3); y++) blocked.add(K(x, y)); }
    else if (b.seg) { const [a, e] = b.seg; const n = Math.abs(e[0] - a[0]) + Math.abs(e[1] - a[1]); const sx = Math.sign(e[0] - a[0]), sy = Math.sign(e[1] - a[1]); for (let t = 0; t <= n; t++) blocked.add(K(a[0] + sx * t, a[1] + sy * t)); }
  }
  const pinAt = new Map(); // cell -> net id
  for (const q of L.pins) {
    const id = q.net === null ? `<${K(...q.pt)}>` : q.net === undefined ? `<${q.part.id}.${q.name}>` : GND.has(q.net) ? 'GND' : q.net;
    const k = K(...q.pt); const prev = pinAt.get(k);
    if (prev === undefined || prev.startsWith('<')) pinAt.set(k, id);
  }
  // occupancy of drawn wires: cell -> { net, h, v, node }
  const occ = new Map();
  const mark = (net, x, y, h, v, node) => { const k = K(x, y), o = occ.get(k); if (o) { o.h ||= h; o.v ||= v; o.node ||= node; } else occ.set(k, { net, h, v, node }); };
  const markPolyline = (net, cells) => {
    for (let i = 0; i < cells.length; i++) {
      const [x, y] = cells[i]; const pr = cells[i - 1], nx = cells[i + 1];
      const h = (pr && pr[1] === y) || (nx && nx[1] === y), v = (pr && pr[0] === x) || (nx && nx[0] === x);
      const bend = pr && nx && (pr[0] !== nx[0] && pr[1] !== nx[1]);
      mark(net, x, y, !!h, !!v, !pr || !nx || !!bend);
    }
  };
  const polyline = (cells) => { // collapse collinear runs into wire corners
    const out = [cells[0]];
    for (let i = 1; i + 1 < cells.length; i++) { const a = cells[i - 1], b = cells[i], d = cells[i + 1]; if ((b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]) !== 0) out.push(b); }
    out.push(cells[cells.length - 1]);
    return out;
  };

  const labelPt = new Map();
  const forced = (n) => n !== 'GND' && (isRail(n) || L.noRoute.has(n));

  // ---- 1. ground stubs
  for (const [n, qs] of nets) {
    if (n !== 'GND') continue;
    for (const q of qs) {
      const end = [q.pt[0] + q.dir[0], q.pt[1] + q.dir[1]];
      if (q.dir[1] === 0) { const low = [end[0], end[1] + 1]; c.wire(q.pt, end, low); c.gnd(low); markPolyline('GND', [q.pt, end, low]); }
      else { c.wire(q.pt, end); c.gnd(end); markPolyline('GND', [q.pt, end]); }
    }
  }
  // ---- 2. rails and forced-label nets: stub + label
  const stub = (q, len) => {
    const end = [q.pt[0] + q.dir[0] * len, q.pt[1] + q.dir[1] * len];
    const cells = []; for (let k = 0; k <= len; k++) cells.push([q.pt[0] + q.dir[0] * k, q.pt[1] + q.dir[1] * k]);
    c.wire(q.pt, end); markPolyline(q.net, cells);
    return end;
  };
  for (const [n, qs] of nets) {
    if (!forced(n)) continue;
    for (const q of qs) { const end = stub(q, L.stubLen); c.label(n, end); if (!labelPt.has(n)) labelPt.set(n, end); }
  }
  // soft reservation: the cell in front of every pin belongs to the pin's net
  const front = new Map();
  for (const q of L.pins) if (q.net !== null && q.net !== undefined) front.set(K(q.pt[0] + q.dir[0], q.pt[1] + q.dir[1]), GND.has(q.net) ? 'GND' : q.net);

  // ---- 3. routed nets
  const todo = [...nets].filter(([n]) => n !== 'GND' && !forced(n) && !(nets.get(n).length > 9));
  const span = (qs) => { const xs = qs.map(q => q.pt[0]), ys = qs.map(q => q.pt[1]); return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys); };
  todo.sort((a, b) => a[1].length - b[1].length || span(a[1]) - span(b[1]));
  const stats = { routed: 0, labelled: 0 };
  for (const [n, qs] of nets) if (!forced(n) && n !== 'GND' && qs.length > 9) { for (const q of qs) { const end = stub(q, L.stubLen); c.label(n, end); if (!labelPt.has(n)) labelPt.set(n, end); } stats.labelled += qs.length; }

  for (const [net, qs] of todo) {
    if (qs.length < 2) { const q = qs[0]; const end = stub(q, L.stubLen); c.label(net, end); labelPt.set(net, end); continue; }
    const tree = new Map(); // cell -> pin | null
    const root = qs[0]; tree.set(K(...root.pt), root);
    const rest = qs.slice(1).filter(q => { const k = K(...q.pt); if (tree.has(k)) return false; return true; });
    const labelPins = [];
    const dist = (q) => { let d = Infinity; for (const k of tree.keys()) { const [x, y] = k.split(',').map(Number); d = Math.min(d, Math.abs(x - q.pt[0]) + Math.abs(y - q.pt[1])); } return d; };
    while (rest.length) {
      rest.sort((a, b) => dist(a) - dist(b));
      const t = rest.shift();
      if (tree.has(K(...t.pt))) continue;
      const path = search(t, net, tree);
      if (!path) { labelPins.push(t); continue; }
      c.wire(...polyline(path));
      markPolyline(net, path);
      for (const [x, y] of path) if (!tree.has(K(x, y))) tree.set(K(x, y), null);
      tree.set(K(...t.pt), t);
    }
    stats.routed += qs.length - labelPins.length;
    stats.labelled += labelPins.length;
    if (labelPins.length) {
      // far pins: a label stub of length 1 at each, and the same label on the tree's root so the names join
      for (const q of labelPins) { const end = stub(q, 1); c.label(net, end); }
      c.label(net, root.pt);
      labelPt.set(net, root.pt);
    } else if (L.probeReq.some(p => p.net === net)) { c.label(net, root.pt); labelPt.set(net, root.pt); } else labelPt.set(net, root.pt);
  }

  // reverse search from pin `t` (leaving along its outward direction) to the nearest cell of `tree`
  function search(t, net, tree) {
    const sx = t.pt[0], sy = t.pt[1], dir0 = dirIdx(t.dir);
    const id = (x, y, d) => ((x - minx) * H + (y - miny)) * 5 + d;
    const best = new Map(), prev = new Map(), heap = new Heap();
    const s = id(sx, sy, 4); best.set(s, 0); heap.push(0, [sx, sy, 4, s]);
    while (heap.size) {
      const [cost, [x, y, d, sid]] = heap.pop();
      if (cost > best.get(sid)) continue;
      if (cost > LIMIT) return null;
      const here = occ.get(K(x, y));
      const crossing = d !== 4 && here && here.net !== net;
      for (let nd = 0; nd < 4; nd++) {
        if (d === 4 && nd !== dir0) continue;           // leave the pin outwards
        if (d !== 4 && (nd + 2) % 4 === d) continue;     // no U-turn
        if (crossing && nd !== d) continue;              // straight through a crossing
        const nx = x + DX[nd], ny = y + DY[nd];
        if (!inb(nx, ny)) continue;
        const k = K(nx, ny);
        let add = 1 + (d !== 4 && nd !== d ? 3 : 0);
        const tp = tree.get(k);
        if (tp !== undefined) {
          if (tp && !(DX[nd] === -tp.dir[0] && DY[nd] === -tp.dir[1])) continue; // a tree pin is entered from its outward side only
          // goal
          const cells = [[nx, ny]]; let cur = sid; let cx = x, cy = y;
          cells.push([x, y]);
          while (prev.has(cur)) { const p = prev.get(cur); cur = p[0]; cells.push([p[1], p[2]]); }
          return cells; // from the tree cell back to the pin; the direction does not matter for wires
        }
        if (pinAt.has(k)) continue;
        if (blocked.has(k)) continue;
        const fr = front.get(k); if (fr !== undefined && fr !== net) continue;
        const o = occ.get(k);
        if (o) {
          if (o.net === net) continue;
          if (o.node || d === 4) continue;
          const horiz = nd === 0 || nd === 2;
          if (d !== nd) continue;                                  // enter a crossing straight
          if (horiz ? !(o.v && !o.h) : !(o.h && !o.v)) continue;
          add += 8;
        }
        const nid = id(nx, ny, nd), nc = cost + add;
        if (best.has(nid) && best.get(nid) <= nc) continue;
        best.set(nid, nc); prev.set(nid, [sid, x, y]); heap.push(nc, [nx, ny, nd, nid]);
      }
    }
    return null;
  }

  // ---- probes
  for (const pr of L.probeReq) {
    const at = labelPt.get(pr.net);
    if (!at) throw new Error(`${c.meta.slug}: probe "${pr.label}": net ${pr.net} has no pins`);
    c.v(pr.label, at);
  }
  c.routeStats = stats;
}
