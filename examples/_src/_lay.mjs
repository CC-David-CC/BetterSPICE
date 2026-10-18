// Net-driven layout helper for the example sources.
//
// A schematic is described as parts placed on the grid plus the NET each pin belongs to:
//   L.sym('U1', 'gate', [12, 8], 'r', {}, 'nand2', ['A', 'B', 'Y'])      // multi-pin symbol, nets by pin order (or {pin: net})
//   L.two('R1', 'res', [4, 2], 'd', 4, { r: 1000 }, undefined, ['A', 'GND']) // two-pin part from [4,2] going down
// At L.done() every net is drawn: nets of exactly two pins are wired directly when a short, clear orthogonal route
// exists (straight, L or Z shaped, never through a part body, another pin or another wire); every other pin gets a
// short stub ending in a net label (join-by-name, as in KiCad style hierarchical sheets). Net 'GND' puts a
// ground symbol at the end of the stub. A net value of null / '-' leaves the pin alone (pins sharing a grid point
// are already joined). Probes are placed by net name.
import { bodyOf } from '../../tools/validate-examples/lib/check.mjs';
import { pinNames, DEVICES } from '../../tools/validate-examples/lib/devices.mjs';

const K = (p) => p[0] + ',' + p[1];
const DIRS = { r: [1, 0], l: [-1, 0], u: [0, -1], d: [0, 1] };
const GND = new Set(['GND', '0']);

export class Lay {
  constructor(c) {
    this.c = c;
    this.pins = []; // {part, j, pt, dir, net}
    this.probeReq = [];
    this.stubLen = 2;
    this.maxRoute = 16;
    this.noRoute = new Set();
  }

  /** Multi-pin symbol with origin at `o`, orientation `ori`; nets: array by pin order or {pinName: net}. */
  sym(id, type, origin, ori, p, variant, nets = []) {
    const part = this.c.sym(id, type, origin, ori, p, variant);
    this.reg(part, nets);
    return part;
  }
  /** Two-pin part from `a` in direction dir ('r','l','u','d'), length len; nets [net of pin 0, net of pin 1]. */
  two(id, type, a, dir, len, p, variant, nets = []) {
    const part = this.c.two(id, type, a, dir, len, p, variant);
    this.reg(part, nets);
    return part;
  }
  reg(part, nets) {
    const names0 = pinNames(part), seen = {};
    // duplicate pin names (4511 has b/c/d/a on both sides): the later one gets "_2"
    const names = names0.map(n => { seen[n] = (seen[n] || 0) + 1; return seen[n] > 1 ? n + '_' + seen[n] : n; });
    if (Array.isArray(nets) && nets.length && nets.length !== part.pins.length) throw new Error(`${this.c.meta.slug}: ${part.id}: ${nets.length} nets for ${part.pins.length} pins (${names.join(',')})`);
    part.pins.forEach((pt, j) => {
      let net;
      if (Array.isArray(nets)) net = nets[j];
      else {
        net = nets[names[j]];
        if (net === undefined) net = nets[j];
      }
      this.pins.push({ part, j, pt: [pt[0], pt[1]], net: net === '-' ? null : net, name: names[j] });
    });
  }

  // ---- convenience sources / outputs (all vertical, length 4)
  vdc(id, x, y, v, net) { return this.two(id, 'vdc', [x, y], 'd', 4, { v }, undefined, [net, 'GND']); }
  vsq(id, x, y, net, freq, o = {}) { return this.two(id, 'vsquare', [x, y], 'd', 4, { vlo: 0, vhi: 5, freq, ...o }, undefined, [net, 'GND']); }
  vpl(id, x, y, net, points) { return this.two(id, 'vpwl', [x, y], 'd', 4, { points }, undefined, [net, 'GND']); }
  vpu(id, x, y, net, p) { return this.two(id, 'vpulse', [x, y], 'd', 4, p, undefined, [net, 'GND']); }
  vsn(id, x, y, net, p) { return this.two(id, 'vsin', [x, y], 'd', 4, p, undefined, [net, 'GND']); }
  /** Resistor + LED to ground below `net` at x (top of the resistor at y). Occupies y .. y+7. */
  led(id, x, y, net, color = 'red', r = 330) {
    this.two('R' + id, 'res', [x, y], 'd', 3, { r }, undefined, [net, '-']);
    this.two(id, 'led', [x, y + 3], 'd', 4, { color }, undefined, ['-', 'GND']);
  }
  /** Horizontal resistor + LED to ground, starting at (x, y) going right (net on the resistor's left end). */
  ledh(id, x, y, net, color = 'red', r = 330) {
    this.two('R' + id, 'res', [x, y], 'r', 3, { r }, undefined, [net, '-']);
    this.two(id, 'led', [x + 3, y], 'r', 4, { color }, undefined, ['-', 'GND']);
  }
  /** Active-low indicator: VCC -> resistor -> LED -> `net`; lights when the net is low. Occupies x .. x+7. */
  ledl(id, x, y, net, color = 'red', r = 330) {
    this.two('R' + id, 'res', [x, y], 'r', 3, { r }, undefined, ['VCC', '-']);
    this.two(id, 'led', [x + 3, y], 'r', 4, { color }, undefined, ['-', net]);
  }
  gate(id, kind, origin, nets, p = {}, ori = 'r') { return this.sym(id, 'gate', origin, ori, p, kind, nets); }
  /** 74xx / 4000 package (type logic): nets by pin name (lower case) or array in package order. */
  logic(id, variant, origin, nets, p = {}, ori = 'r') { return this.sym(id, 'logic', origin, ori, p, variant, nets); }
  /** Supply source `net` (default VCC) with its ground, at x,y (vertical, 4 long). */
  supply(x, y, net = 'VCC', v = 5, id = 'VS') { return this.vdc(id, x, y, v, net); }

  probe(label, net) { this.probeReq.push({ label, net, kind: 'v' }); return this; }
  probeI(label, part, pin) { this.c.i(label, part, pin); return this; }
  /** Keep the net out of the router (always stub + label), e.g. for nets that must show a name. */
  label(net) { this.noRoute.add(net); return this; }

  done() {
    const c = this.c;
    // outward direction of every pin
    const bodies = c.parts.map(p => ({ p, b: bodyOf(p) })).filter(x => x.b);
    const rects = [], segsBody = [];
    for (const { p, b } of bodies) { if (b.rect) rects.push(b.rect); else if (b.seg) segsBody.push({ seg: b.seg, part: p }); }
    for (const q of this.pins) {
      const g = DEVICES[q.part.type];
      const body = bodies.find(x => x.p === q.part)?.b;
      let dir;
      if (body?.seg) { // two-pin: away from the other pin
        const o = q.part.pins[1 - q.j];
        dir = [Math.sign(q.pt[0] - o[0]), Math.sign(q.pt[1] - o[1])];
        if (dir[0] && dir[1]) dir = [dir[0], 0];
      } else if (body?.rect) {
        const r = body.rect, [x, y] = q.pt;
        if (x <= r[0]) dir = [-1, 0]; else if (x >= r[2]) dir = [1, 0];
        else if (y <= r[1]) dir = [0, -1]; else if (y >= r[3]) dir = [0, 1];
        else dir = [1, 0];
      } else dir = [0, 1];
      q.dir = dir;
      q.ext = !!g?.ext;
    }
    this.checkOverlap(bodies);
    const allPts = new Set(this.pins.map(q => K(q.pt)));
    // nets
    const nets = new Map();
    for (const q of this.pins) {
      if (q.net === null) continue;
      if (q.net === undefined) { // unconnected pin: a name for it only where the part type needs one
        if (!q.ext && !pinOpenOk(q)) { q.net = `NC_${q.part.id}_${q.name}`.replace(/[^A-Za-z0-9_]/g, ''); } else continue;
      }
      const key = GND.has(q.net) ? 'GND' : q.net;
      if (!nets.has(key)) nets.set(key, []);
      nets.get(key).push(q);
    }
    // potential stub cells of every pin (avoid routing foreign wires through them)
    const stubCells = new Map(); // key -> owner pin
    for (const q of this.pins) {
      if (q.net === null) continue;
      for (let k = 0; k <= this.stubLen; k++) stubCells.set(K([q.pt[0] + q.dir[0] * k, q.pt[1] + q.dir[1] * k]), q);
      // sideways ground pin: one step out, then down to the ground symbol
      if (GND.has(q.net) && q.dir[1] === 0) stubCells.set(K([q.pt[0] + q.dir[0], q.pt[1] + 1]), q);
    }
    const drawn = []; // accepted wire segments [a, b]
    const routed = new Set();
    const shr = 0.2;
    const inRect = (a, b) => {
      for (const r0 of rects) {
        const r = [r0[0] + shr, r0[1] + shr, r0[2] - shr, r0[3] - shr];
        if (r[2] <= r[0] || r[3] <= r[1]) continue;
        if (a[1] === b[1]) { if (a[1] > r[1] && a[1] < r[3] && Math.min(Math.max(a[0], b[0]), r[2]) > Math.max(Math.min(a[0], b[0]), r[0])) return true; }
        else if (a[0] > r[0] && a[0] < r[2] && Math.min(Math.max(a[1], b[1]), r[3]) > Math.max(Math.min(a[1], b[1]), r[1])) return true;
      }
      return false;
    };
    const segHitsSeg = (a, b, c2, d) => { // overlap / crossing / touching of orthogonal segments
      const ha = a[1] === b[1], hc = c2[1] === d[1];
      const [ax0, ax1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [ay0, ay1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
      const [cx0, cx1] = [Math.min(c2[0], d[0]), Math.max(c2[0], d[0])], [cy0, cy1] = [Math.min(c2[1], d[1]), Math.max(c2[1], d[1])];
      return ax0 <= cx1 && cx0 <= ax1 && ay0 <= cy1 && cy0 <= ay1;
    };
    const pathOk = (path, qa, qb) => {
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i], b = path[i + 1];
        if (a[0] === b[0] && a[1] === b[1]) return false;
        if (inRect(a, b)) return false;
        for (const { seg: s, part } of segsBody) {
          if (!segHitsSeg(a, b, s[0], s[1])) continue;
          // the body of a part the net ends on may touch the path at that part's own pin, nowhere else
          const own = part === qa.part ? qa.pt : part === qb.part ? qb.pt : null;
          if (own) {
            const ha = a[1] === b[1], hs = s[0][1] === s[1][1];
            if (ha === hs) { const ov = ha ? Math.min(Math.max(a[0], b[0]), Math.max(s[0][0], s[1][0])) - Math.max(Math.min(a[0], b[0]), Math.min(s[0][0], s[1][0])) : Math.min(Math.max(a[1], b[1]), Math.max(s[0][1], s[1][1])) - Math.max(Math.min(a[1], b[1]), Math.min(s[0][1], s[1][1])); if (ov <= 0) continue; }
            else { const ix = ha ? s[0][0] : a[0], iy = ha ? a[1] : s[0][1]; if (ix === own[0] && iy === own[1]) continue; }
          }
          return false;
        }
        for (const d of drawn) if (segHitsSeg(a, b, d[0], d[1])) return false;
        // points along the segment (excluding own endpoints) must not be foreign pins / stub cells
        const n = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
        const sx = Math.sign(b[0] - a[0]), sy = Math.sign(b[1] - a[1]);
        for (let t = 0; t <= n; t++) {
          const pt = [a[0] + sx * t, a[1] + sy * t], k = K(pt);
          const own = k === K(qa.pt) || k === K(qb.pt);
          if (own) continue;
          if (allPts.has(k)) return false;
          const o = stubCells.get(k);
          if (o && o !== qa && o !== qb) return false;
        }
      }
      // leaving a pin against its outward direction is ugly
      const d0 = [Math.sign(path[1][0] - path[0][0]), Math.sign(path[1][1] - path[0][1])];
      const e = path[path.length - 1], p1 = path[path.length - 2];
      const d1 = [Math.sign(p1[0] - e[0]), Math.sign(p1[1] - e[1])];
      if (d0[0] * qa.dir[0] + d0[1] * qa.dir[1] < 0) return false;
      if (d1[0] * qb.dir[0] + d1[1] * qb.dir[1] < 0) return false;
      return true;
    };
    const tryRoute = (qa, qb) => {
      const a = qa.pt, b = qb.pt;
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > this.maxRoute) return null;
      const cands = [];
      if (a[0] === b[0] || a[1] === b[1]) cands.push([a, b]);
      cands.push([a, [b[0], a[1]], b], [a, [a[0], b[1]], b]);
      const lox = Math.min(a[0], b[0]) - 2, hix = Math.max(a[0], b[0]) + 2, loy = Math.min(a[1], b[1]) - 2, hiy = Math.max(a[1], b[1]) + 2;
      const zs = [];
      for (let x = lox; x <= hix; x++) if (x !== a[0] && x !== b[0] && a[1] !== b[1]) zs.push([a, [x, a[1]], [x, b[1]], b]);
      for (let y = loy; y <= hiy; y++) if (y !== a[1] && y !== b[1] && a[0] !== b[0]) zs.push([a, [a[0], y], [b[0], y], b]);
      const len = (p) => p.reduce((s, q, i) => (i ? s + Math.abs(q[0] - p[i - 1][0]) + Math.abs(q[1] - p[i - 1][1]) : 0), 0);
      zs.sort((u, v) => len(u) - len(v));
      for (const path of [...cands, ...zs]) if (pathOk(path, qa, qb)) return path;
      return null;
    };
    // pass 1: route 2-pin nets
    for (const [name, qs] of nets) {
      if (name === 'GND' || qs.length !== 2 || this.noRoute.has(name)) continue;
      if (this.probeReq.some(p => p.net === name) && false) continue;
      const path = tryRoute(qs[0], qs[1]);
      if (!path) continue;
      for (let i = 0; i + 1 < path.length; i++) { c.wire(path[i], path[i + 1]); drawn.push([path[i], path[i + 1]]); }
      qs.forEach(q => routed.add(q));
      // a label on routed nets that are probed keeps legends readable
      if (this.probeReq.some(p => p.net === name)) c.label(name, qs[0].pt);
    }
    // pass 2: stubs and labels
    const occ = new Map(); // grid point -> net that owns it (pins, routed wires, stubs): two nets on one point would merge
    const own = (pt, net, what) => {
      const k = K(pt), o = occ.get(k);
      if (o !== undefined && o !== net) throw new Error(`${c.meta.slug}: layout: nets ${o} and ${net} meet at (${k}) (${what}); move a part`);
      occ.set(k, net);
    };
    for (const q of this.pins) if (q.net !== null && q.net !== undefined) own(q.pt, GND.has(q.net) ? 'GND' : q.net, q.part.id + '.' + q.name);
    const labelPt = new Map();
    for (const [name, qs] of nets) {
      for (const q of qs) {
        if (routed.has(q)) { if (!labelPt.has(name)) labelPt.set(name, q.pt); continue; }
        const L = name === 'GND' ? 1 : this.stubLen;
        const end = [q.pt[0] + q.dir[0] * L, q.pt[1] + q.dir[1] * L];
        for (let k = 1; k <= L; k++) own([q.pt[0] + q.dir[0] * k, q.pt[1] + q.dir[1] * k], name, `stub of ${q.part.id}.${q.name}`);
        if (name === 'GND' && q.dir[1] === 0) { // sideways pin: one step out, then down to the ground symbol
          const low = [end[0], end[1] + 1];
          own(low, 'GND', `ground of ${q.part.id}.${q.name}`);
          c.wire(q.pt, end, low); c.gnd(low);
        } else {
          c.wire(q.pt, end);
          if (name === 'GND') c.gnd(end); else { c.label(name, end); if (!labelPt.has(name)) labelPt.set(name, end); }
        }
      }
    }
    // probes
    for (const pr of this.probeReq) {
      const at = labelPt.get(pr.net);
      if (!at) throw new Error(`${c.meta.slug}: probe "${pr.label}": net ${pr.net} has no pins`);
      c.v(pr.label, at);
    }
  }
}

function pinOpenOk() { return false; }

Lay.prototype.checkOverlap = function (bodies) {
  const errs = [];
  const box = (b) => b.rect ? b.rect : [Math.min(b.seg[0][0], b.seg[1][0]), Math.min(b.seg[0][1], b.seg[1][1]), Math.max(b.seg[0][0], b.seg[1][0]), Math.max(b.seg[0][1], b.seg[1][1])];
  // stubs are keep-out too: a stub end is a label, so another body must not sit on it
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    const a = box(bodies[i].b), b = box(bodies[j].b);
    const pad = 0.15;
    const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    if (ox > pad && oy > pad) errs.push(`${bodies[i].p.id} overlaps ${bodies[j].p.id}`);
  }
  // pin stubs (to the label) must not run into another part's body
  for (const q of this.pins) {
    if (q.net === null || q.net === undefined) continue;
    const sl = GND.has(q.net) ? 1 : this.stubLen, e = [q.pt[0] + q.dir[0] * sl, q.pt[1] + q.dir[1] * sl];
    for (const { p, b } of bodies) {
      if (p === q.part) continue;
      const r = box(b);
      if (e[0] > r[0] + 0.1 && e[0] < r[2] - 0.1 && e[1] > r[1] + 0.1 && e[1] < r[3] - 0.1) errs.push(`stub of ${q.part.id}.${q.name} ends inside ${p.id}`);
    }
  }
  if (errs.length) throw new Error(`${this.c.meta.slug}: layout: ${[...new Set(errs)].slice(0, 8).join('; ')}`);
};

/** Wraps the generator's `def` so circuits are written as def(meta, (L, c) => { ... }). */
export function withLay(def) {
  return (meta, fn) => def({ ...meta, lay: true }, c => { const L = new Lay(c); fn(L, c); L.done(); });
}

/** Simulation settings for a clocked circuit: fclk Hz, `cycles` clock periods are simulated for the offline run,
 *  the live view plays `perSec` clock periods per wall second. Digital edges are ~1/200 of a period. */
export function clocked(fclk, { cycles = 40, perSec = 1, vRange = 5, fine = 200 } = {}) {
  const T = 1 / fclk;
  return { dt: T / fine, speed: T * perSec, vRange, simulate: { stop: T * cycles, maxStep: T / fine } };
}
