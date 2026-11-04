// Wired-schematic helper. Parts are dropped on a coarse grid of cells (col, row) that only fixes their *relative*
// arrangement (left to right = signal flow, rows = branches); at the end of the circuit definition the layout is
//   1. compacted (rows and columns pushed together until the parts are `gap` units apart),
//   2. wired: every net is routed with orthogonal wires (A* with bend and crossing penalties, never through a part body
//      or over a foreign pin, crossing other nets only at right angles),
//   3. ground pins get a ground symbol; supply rails (VCC, VEE, VDD ...) and nets that cannot be routed get a short stub
//      ending in a net label.
//
//   const S = sch(c, { W: 14, H: 12 });
//   S.R('R1', 'IN', 'OUT', 1e3, 1, 0);                                  // id, nets (a, b), value, col, row, [h|H|v|V]
//   S.p('U1', 'opamp', 3, 0, 'r', ['INP', 'INN', 'OUT'], OPA, '3pin');   // generic: nets in device pin order
//   S.v('V out', 'OUT'); S.i('I L1', 'L1'); S.vd('V diff', 'A', 'B');
import { DEVICES, geometry, ORIENT, tf } from '../../tools/validate-examples/lib/devices.mjs';

const ONAMES = { r: 0, d: 1, l: 2, u: 3, ml: 4, md: 5, mx: 6, mu: 7 };
const TWO = { h: [[-2, 0], [2, 0]], H: [[2, 0], [-2, 0]], v: [[0, -2], [0, 2]], V: [[0, 2], [0, -2]] };
const isGnd = (n) => n === 0 || n === '0' || n === 'GND';
const RAIL = /^V(CC|EE|DD|SS)$/;
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

class Heap {
  constructor() { this.a = []; }
  push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a; const t = a[0]; const l = a.pop(); if (a.length) { a[0] = l; let i = 0; for (;;) { let m = i; const L = 2 * i + 1, R = L + 1; if (L < a.length && a[L][0] < a[m][0]) m = L; if (R < a.length && a[R][0] < a[m][0]) m = R; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return t; }
  get size() { return this.a.length; }
}

export function sch(c, o = {}) {
  const W = o.abs ? 1 : (o.W ?? 14), H = o.abs ? 1 : (o.H ?? 12), X0 = o.abs ? 0 : (o.X0 ?? 8), Y0 = o.abs ? 0 : (o.Y0 ?? 8);
  const GAP = o.gap ?? 4, GAPY = o.gapY ?? GAP;
  const parts = [], probes = [], units = [];
  let curBlock = null;
  const S = {
    c,
    /** S.block(col, row): until S.end(), parts are placed at grid offsets (col, row) from the block's anchor and move as one rigid
     *  unit in the compaction (a tidy sub-circuit such as a control strip keeps its shape). */
    block(col, row) { curBlock = { cx: Math.round(X0 + col * W), cy: Math.round(Y0 + row * H), members: [], body: null }; units.push(curBlock); return S; },
    end() { curBlock = null; return S; },
    p(id, type, col, row, ori, nets, params, variant) {
      const dev = DEVICES[type];
      if (!dev) throw new Error(`${c.meta.slug}: unknown type ${type}`);
      let rel, body;
      // a vertical two-pin part whose first pin is ground would hang its ground symbol over its own body: flip it (agent AP)
      if (dev.two && ori === 'v' && isGnd(nets[0]) && !isGnd(nets[1])) ori = 'V';
      if (dev.two) {
        rel = TWO[ori || 'h'];
        body = [Math.min(rel[0][0], rel[1][0]), Math.min(rel[0][1], rel[1][1]), Math.max(rel[0][0], rel[1][0]), Math.max(rel[0][1], rel[1][1])];
      } else {
        const g = geometry({ type, variant, p: params || {} });
        const m = ORIENT[typeof ori === 'number' ? ori : ONAMES[ori ?? 'r']];
        rel = g.pins.map(q => tf(m, q));
        const cs = [[g.body[0], g.body[1]], [g.body[2], g.body[3]]].map(q => tf(m, q));
        const bx0 = Math.min(cs[0][0], cs[1][0]), bx1 = Math.max(cs[0][0], cs[1][0]), by0 = Math.min(cs[0][1], cs[1][1]), by1 = Math.max(cs[0][1], cs[1][1]);
        body = [Math.min(bx0, ...rel.map(q => q[0])), Math.min(by0, ...rel.map(q => q[1])), Math.max(bx1, ...rel.map(q => q[0])), Math.max(by1, ...rel.map(q => q[1]))];
        body.core = [Math.floor(bx0 + 0.2) + (bx0 % 1 ? 1 : 0), Math.floor(by0 + 0.2) + (by0 % 1 ? 1 : 0), Math.ceil(bx1 - 0.2), Math.ceil(by1 - 0.2)];
      }
      if (parts.some(q => q.id === id)) throw new Error(`${c.meta.slug}: duplicate id ${id}`);
      const part = { id, type, ori: ori || 'r', two: !!dev.two, params, variant, nets, rel, body, cx: Math.round(X0 + col * W), cy: Math.round(Y0 + row * H) };
      if (curBlock) { part.off = [Math.round(col), Math.round(row)]; part.cx = curBlock.cx + part.off[0]; part.cy = curBlock.cy + part.off[1]; part.unit = curBlock; curBlock.members.push(part); }
      parts.push(part);
      return part;
    },
    R(id, a, b, r, col, row, ori = 'h', extra) { return S.p(id, 'res', col, row, ori, [a, b], { r, ...(extra || {}) }); },
    C(id, a, b, v, col, row, ori = 'h', extra) { return S.p(id, 'cap', col, row, ori, [a, b], { c: v, ...(extra || {}) }); },
    L(id, a, b, v, col, row, ori = 'h', extra) { return S.p(id, 'ind', col, row, ori, [a, b], { l: v, ...(extra || {}) }); },
    D(id, a, k, params, col, row, ori = 'h', variant) { return S.p(id, 'diode', col, row, ori, [a, k], params, variant); },
    V(id, type, plus, minus, params, col, row, ori = 'v') { return S.p(id, type, col, row, ori, [plus, minus], params); },
    DC(id, plus, v, col, row, minus = 0) { return S.V(id, 'vdc', plus, minus, { v }, col, row); },
    v(label, net) { probes.push({ kind: 'v', label, net }); return S; },
    vd(label, net, ref) { probes.push({ kind: 'vd', label, net, ref }); return S; },
    i(label, part, pin) { probes.push({ kind: 'i', label, part, pin }); return S; },
  };
  (c.finalizers ||= []).push(() => layout());
  return S;

  // ------------------------------------------------------------------------------------------------------------
  function compact() {
    const ext = (p) => ({ x0: Math.floor(p.body[0]), x1: Math.ceil(p.body[2]), y0: Math.floor(p.body[1]) - 1, y1: Math.ceil(p.body[3]) + 1 }); // +-1 for ids / values drawn above and below
    // srcRow: voltage / current sources that sit in the first column go to one row below the circuit (a tall column of sources made portrait sheets)
    if (o.srcRow) {
      const SRCT = new Set(['vdc', 'vsquare', 'vsin', 'vpwl', 'vpulse', 'vfunc', 'idc', 'ifunc', 'isin']);
      const srcs = parts.filter(p => p.two && SRCT.has(p.type) && !p.unit && p.cx === Math.min(...parts.filter(q => !q.unit).map(q => q.cx)));
      const rest = parts.filter(p => !srcs.includes(p));
      if (srcs.length > 2 && rest.length) { const my = Math.max(...rest.map(p => p.cy)); srcs.forEach((p, k) => { p.cy = my + 16; p.cx = Math.round(X0 + 3 + k * 9); }); }
    }
    for (const u of units) {
      const bs = u.members.map(p => [p.off[0] + p.body[0], p.off[1] + p.body[1], p.off[0] + p.body[2], p.off[1] + p.body[3]]);
      u.body = [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))];
    }
    const items = [...parts.filter(p => !p.unit), ...units.filter(u => u.members.length)];
    const pass = (axis) => {
      const GP = axis ? GAPY : GAP, GO = axis ? GAP : GAPY;
      const lo = axis ? 'y0' : 'x0', hi = axis ? 'y1' : 'x1', olo = axis ? 'x0' : 'y0', ohi = axis ? 'x1' : 'y1';
      const pos = axis ? 'cy' : 'cx', opos = axis ? 'cx' : 'cy';
      const order = items.slice().sort((a, b) => a[pos] - b[pos] || a[opos] - b[opos]);
      const orig = new Map(items.map(p => [p, p[pos]]));
      const placed = [];
      for (let gi = 0; gi < order.length;) {
        let gj = gi + 1;
        while (gj < order.length && Math.abs(orig.get(order[gj]) - orig.get(order[gi])) <= 1) gj++;
        const group = order.slice(gi, gj);
        let v = placed.length ? placed[placed.length - 1][pos] : 0; // never left of / above the previous group
        for (const p of group) {
          const e = ext(p);
          for (const q of placed) {
            const f = ext(q);
            if (!(p[opos] + e[olo] < q[opos] + f[ohi] + GO && q[opos] + f[olo] < p[opos] + e[ohi] + GO)) continue;
            v = Math.max(v, q[pos] + f[hi] + GP - e[lo]);
          }
        }
        for (const p of group) p[pos] = v;
        placed.push(...group);
        gi = gj;
      }
      // normalise: the left-most / top-most part goes to the margin
      let m = Infinity; for (const p of items) m = Math.min(m, p[pos] + ext(p)[lo]);
      for (const p of items) p[pos] += 8 - m;
    };
    // first pass: ordering constraints use the original arrangement only for overlapping bands, so widen the band
    pass(0); pass(1); pass(0); pass(1);
    for (const u of units) for (const p of u.members) { p.cx = u.cx + p.off[0]; p.cy = u.cy + p.off[1]; }
  }

  function layout() {
    if (!o.abs) compact(); // abs: parts at absolute grid coordinates (W = H = 1, X0 = Y0 = 0), no compaction
    // ---- create parts
    const abs = new Map();
    for (const p of parts) {
      const pts = p.rel.map(q => [p.cx + q[0], p.cy + q[1]]);
      if (p.two) c.add(p.id, p.type, pts, p.params, p.variant);
      else c.sym(p.id, p.type, [p.cx, p.cy], p.ori, p.params, p.variant);
      abs.set(p.id, pts);
    }
    // ---- grid state
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of parts) { minX = Math.min(minX, p.cx + p.body[0]); maxX = Math.max(maxX, p.cx + p.body[2]); minY = Math.min(minY, p.cy + p.body[1]); maxY = Math.max(maxY, p.cy + p.body[3]); }
    minX = Math.floor(minX); minY = Math.floor(minY); maxX = Math.ceil(maxX); maxY = Math.ceil(maxY);
    const x0 = minX - 10, y0 = minY - 10, w = maxX - minX + 21, h = maxY - minY + 21;
    const id = (x, y) => (x - x0) * h + (y - y0);
    const inb = (x, y) => x >= x0 && y >= y0 && x < x0 + w && y < y0 + h;
    const cell = new Map(); // id -> {block, pin, nets:Set, h, v, node}
    const get = (x, y) => { const k = id(x, y); let e = cell.get(k); if (!e) { e = { block: false, pin: null, nets: new Set(), hm: new Set(), vm: new Set(), node: false }; cell.set(k, e); } return e; };
    const netOf = new Map(); // net -> [{part, j, pt}]
    for (const p of parts) p.nets.forEach((n, j) => {
      if (n === undefined || n === null || n === '~') return;
      const key = isGnd(n) ? '0' : String(n);
      if (!netOf.has(key)) netOf.set(key, []);
      netOf.get(key).push({ part: p, j, pt: abs.get(p.id)[j] });
    });
    // blocks: bodies, pin columns, pins
    for (const p of parts) {
      const pts = abs.get(p.id);
      if (p.two) {
        const [a, b] = pts; const dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]);
        const n = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
        for (let t = 1; t < n; t++) for (let s = -1; s <= 1; s++) get(a[0] + dx * t + (dy ? s : 0), a[1] + dy * t + (dx ? s : 0)).block = true;
      } else {
        const bx0 = Math.min(p.cx + p.body[0], ...pts.map(q => q[0])), bx1 = Math.max(p.cx + p.body[2], ...pts.map(q => q[0]));
        const by0 = Math.min(p.cy + p.body[1], ...pts.map(q => q[1])), by1 = Math.max(p.cy + p.body[3], ...pts.map(q => q[1]));
        for (let x = Math.ceil(bx0); x <= Math.floor(bx1); x++) for (let y = Math.ceil(by0); y <= Math.floor(by1); y++) get(x, y).block = true;
      }
    }
    for (const [net, list] of netOf) for (const m of list) { const e = get(m.pt[0], m.pt[1]); e.block = false; e.pin = net; e.nets.add(net); e.node = true; }
    // ground symbols hang below the pin
    for (const m of netOf.get('0') || []) {
      c.gnd(m.pt);
      for (let t = 1; t <= 2; t++) { const e = get(m.pt[0], m.pt[1] + t); if (!e.pin) e.block = true; }
    }
    const pinPt = new Map(); // net -> point for probes
    for (const [net, list] of netOf) if (net !== '0') pinPt.set(net, list[0].pt); else pinPt.set('0', list[0].pt);

    // ---- label stubs
    const outward = (p, q) => {
      const dx = q[0] - p.cx, dy = q[1] - p.cy;
      if (p.two) { const pts = abs.get(p.id); const o = pts[0] === q ? pts[1] : pts[0]; return [Math.sign(q[0] - o[0]), Math.sign(q[1] - o[1])]; }
      return Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : Math.abs(dy) > Math.abs(dx) ? [0, Math.sign(dy)] : [Math.sign(dx) || 1, 0];
    };
    for (const [net, list] of netOf) if (net !== '0') for (const m of list) {
      const d = outward(m.part, m.pt); const e = get(m.pt[0] + d[0], m.pt[1] + d[1]);
      if (!e.block && !e.pin && !e.reserve) e.reserve = net;
    }
    const free = (x, y, net) => inb(x, y) && !(cell.get(id(x, y))?.block) && !(cell.get(id(x, y))?.nets.size) && (!cell.get(id(x, y))?.reserve || cell.get(id(x, y)).reserve === net);
    const stub = (m, net) => {
      const d0 = outward(m.part, m.pt);
      const order = [d0, ...DIRS.filter(d => d[0] !== d0[0] || d[1] !== d0[1])];
      for (const d of order) for (const len of [1, 2, 3, 4, 5]) {
        const cells = [];
        for (let t = 1; t <= len; t++) cells.push([m.pt[0] + d[0] * t, m.pt[1] + d[1] * t]);
        const end = cells[cells.length - 1];
        // label text runs to the right of the end point (or to the left for a left stub)
        const text = []; for (let t = 1; t <= 4; t++) text.push([end[0] + (d[0] < 0 ? -t : t), end[1]]);
        if (![...cells, ...text.slice(0, 1)].every(q => free(q[0], q[1], net))) continue;
        for (const q of cells) { const e = get(q[0], q[1]); e.nets.add(net); e.node = true; if (d[0]) e.hm.add(net); else e.vm.add(net); }
        for (const q of text) if (inb(q[0], q[1])) { const e = get(q[0], q[1]); if (!e.pin && !e.reserve && !e.nets.size) e.block = true; }
        c.wire(m.pt, end); c.label(net, end);
        return true;
      }
      return false;
    };

    // ---- routing
    const routeNet = (net, list) => {
      const tree = new Set([id(list[0].pt[0], list[0].pt[1])]);
      const pending = list.slice(1).filter((q, i, a) => !(q.pt[0] === list[0].pt[0] && q.pt[1] === list[0].pt[1]) && a.findIndex(r => r.pt[0] === q.pt[0] && r.pt[1] === q.pt[1]) === i); // pins sharing a grid point are already joined
      const cells = (x, y) => cell.get(id(x, y));
      while (pending.length) {
        // nearest pending pin to the tree
        let best = -1, bd = Infinity;
        pending.forEach((m, i) => { for (const k of tree) { const tx = Math.floor(k / h) + x0, ty = (k % h) + y0; const d = Math.abs(tx - m.pt[0]) + Math.abs(ty - m.pt[1]); if (d < bd) { bd = d; best = i; } } });
        const m = pending[best];
        const path = astar(net, m.pt, tree);
        if (!path) return false;
        pending.splice(best, 1);
        // mark
        for (let i = 0; i < path.length; i++) {
          const [x, y] = path[i];
          const e = get(x, y); e.nets.add(net);
          const prev = path[i - 1], next = path[i + 1];
          for (const nb of [prev, next]) if (nb) { if (nb[1] === y) e.hm.add(net); else e.vm.add(net); }
          if (!prev || !next || (prev[0] !== next[0] && prev[1] !== next[1])) e.node = true;
          tree.add(id(x, y));
        }
        // emit polyline
        const pts = [path[0]];
        for (let i = 1; i < path.length - 1; i++) { const a = path[i - 1], b = path[i], d = path[i + 1]; if ((b[0] - a[0] !== d[0] - b[0]) || (b[1] - a[1] !== d[1] - b[1])) pts.push(b); }
        pts.push(path[path.length - 1]);
        c.wire(...pts);
      }
      return true;
    };
    const astar = (net, start, tree) => {
      const sx = start[0], sy = start[1];
      const heur = (x, y) => { let d = Infinity; for (const k of tree) { const tx = Math.floor(k / h) + x0, ty = (k % h) + y0; d = Math.min(d, Math.abs(tx - x) + Math.abs(ty - y)); } return d; };
      const treePts = [...tree].map(k => [Math.floor(k / h) + x0, (k % h) + y0]);
      const hh = (x, y) => { let d = Infinity; for (const q of treePts) d = Math.min(d, Math.abs(q[0] - x) + Math.abs(q[1] - y)); return d; };
      const pq = new Heap(); const gs = new Map(); const from = new Map();
      const key = (x, y, d) => id(x, y) * 5 + d;
      gs.set(key(sx, sy, 4), 0); pq.push(hh(sx, sy), [sx, sy, 4]);
      let n = 0;
      while (pq.size && n++ < 120000) {
        const [, [x, y, d]] = pq.pop();
        const g = gs.get(key(x, y, d));
        const e0 = cell.get(id(x, y));
        const crossing = e0 && e0.nets.size && !e0.nets.has(net) && !(x === sx && y === sy);
        if (!(x === sx && y === sy) && tree.has(id(x, y)) && e0 && e0.nets.size === 1 && e0.nets.has(net)) {
          const out = []; let k = key(x, y, d);
          for (;;) { const kk = k; const cx = Math.floor(Math.floor(kk / 5) / h) + x0, cy = (Math.floor(kk / 5) % h) + y0; out.push([cx, cy]); if (!from.has(kk)) break; k = from.get(kk); }
          return out.reverse().reverse();
        }
        for (let nd = 0; nd < 4; nd++) {
          if (crossing && nd !== d) continue;
          if (d < 4 && (nd + 2) % 4 === d) continue;
          const nx = x + DIRS[nd][0], ny = y + DIRS[nd][1];
          if (!inb(nx, ny)) continue;
          const e = cell.get(id(nx, ny));
          let cost = 1 + (d !== 4 && nd !== d ? 3 : 0);
          if (e) {
            if (e.block) continue;
            if (e.pin && e.pin !== net) continue;
            if (e.reserve && e.reserve !== net) continue;
            if (e.pin === net && !tree.has(id(nx, ny))) continue;
            if (e.nets.size) {
              if (e.nets.has(net)) { if (!tree.has(id(nx, ny))) continue; if (e.nets.size > 1) continue; }
              else {
                if (e.nets.size > 1 || e.node || e.pin) continue;
                const horiz = nd === 0 || nd === 2;
                if (horiz ? e.hm.size : e.vm.size) continue; // collinear with a foreign wire
                cost += 30;
              }
            }
          }
          const k2 = key(nx, ny, nd), g2 = g + cost;
          if (gs.has(k2) && gs.get(k2) <= g2) continue;
          gs.set(k2, g2); from.set(k2, key(x, y, d));
          pq.push(g2 + hh(nx, ny), [nx, ny, nd]);
        }
      }
      if (process.env.WIRE_LOG) { const dump = []; for (const [dx, dy] of DIRS) { const e = cell.get(id(sx + dx, sy + dy)); dump.push(e ? JSON.stringify({ b: e.block, p: e.pin, r: e.reserve, n: [...e.nets] }) : 'free'); } if (process.env.WIRE_DUMP) { for (let yy = sy - 10; yy <= sy + 6; yy++) { let row = ''; for (let xx = sx - 12; xx <= sx + 8; xx++) { const e = cell.get(id(xx, yy)); row += !inb(xx, yy) ? '#' : !e ? '.' : e.block ? 'X' : e.pin ? 'P' : e.nets.size ? 'w' : e.reserve ? 'r' : '.'; } console.log(row); } } console.log('  astar fail', net, start, 'n', n, 'tree', treePts.slice(0, 3), dump.join(' ')); }
      return null;
    };

    const labelNets = [], routeList = [];
    for (const [net, list] of netOf) {
      if (net === '0') continue;
      if (list.length < 2 || RAIL.test(net) || list.length >= (o.maxPins ?? 7) || (o.labels || []).includes(net)) labelNets.push([net, list]); else routeList.push([net, list]);
    }
    for (const [net, list] of labelNets) for (const m of list.filter((q, i) => list.findIndex(r => r.pt[0] === q.pt[0] && r.pt[1] === q.pt[1]) === i)) if (!stub(m, net)) throw new Error(`${c.meta.slug}: no room for a label stub on ${net} at ${m.pt}`);
    const hp = (list) => { const xs = list.map(m => m.pt[0]), ys = list.map(m => m.pt[1]); return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys); };
    routeList.sort((a, b) => hp(a[1]) - hp(b[1]));
    const failed = [];
    for (const [net, list] of routeList) if (!routeNet(net, list)) failed.push([net, list]);
    for (const [net, list] of failed) {
      // a failed net may be half drawn: finish it with label stubs on every pin (labels join the pieces)
      for (const m of list) if (!stub(m, net)) throw new Error(`${c.meta.slug}: cannot route or label net ${net}`);
      if (process.env.WIRE_LOG) console.log(`${c.meta.slug}: net ${net} labelled (routing failed) pins ${list.map(m => m.part.id + "@" + m.pt).join(" ")}`);
    }

    // nets that must keep their name (a check reads the trace by name): one name flag on the first pin
    for (const nm of o.names || []) { const l = netOf.get(String(nm)); if (l && !stub(l[0], String(nm))) console.log(`${c.meta.slug}: no room for the name flag of ${nm}`); }

    // ---- probes
    for (const pr of probes) {
      if (pr.kind === 'v') { const pt = pinPt.get(isGnd(pr.net) ? '0' : String(pr.net)); if (!pt) throw new Error(`${c.meta.slug}: probe ${pr.label}: no net ${pr.net}`); c.v(pr.label, pt); }
      else if (pr.kind === 'vd') { c.vd(pr.label, pinPt.get(String(pr.net)), pinPt.get(isGnd(pr.ref) ? '0' : String(pr.ref))); }
      else c.i(pr.label, pr.part, pr.pin);
    }
  }
}
