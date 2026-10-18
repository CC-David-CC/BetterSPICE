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
import { routeLayout } from './_route.mjs';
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

  done() { routeLayout(this); }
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
