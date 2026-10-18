// Net-label schematic helper: parts are dropped on a grid of cells, every pin gets a one-unit stub that ends in a net
// label (ground pins get a ground symbol on the pin). Connectivity is exact by construction and the schematic reads
// left to right by cell column.
//
//   const S = sch(c, { W: 14, H: 12 });
//   S.R('R1', 'IN', 'OUT', 1e3, 1, 0);                                  // id, nets (a, b), value, col, row, [h|H|v|V]
//   S.p('U1', 'opamp', 3, 0, 'r', ['INP', 'INN', 'OUT'], OPA, '3pin');   // generic: nets in device pin order
//   S.v('V out', 'OUT'); S.i('I L1', 'L1');
import { DEVICES } from '../../tools/validate-examples/lib/devices.mjs';

export function sch(c, o = {}) {
  const W = o.W ?? 14, H = o.H ?? 12, X0 = o.X0 ?? 8, Y0 = o.Y0 ?? 8;
  const netPt = new Map();
  const boxes = [];
  const lab = new Map();
  const S = {
    c, netPt,
    origin(col, row) { return [Math.round(X0 + col * W), Math.round(Y0 + row * H)]; },
    attach(part, org, nets) {
      part.pins.forEach((pt, j) => {
        const n = nets[j];
        if (n === undefined || n === null || n === '~') return;
        if (n === 0 || n === '0' || n === 'GND') { c.gnd(pt); if (!netPt.has('0')) netPt.set('0', pt); return; }
        const dx = pt[0] - org[0], dy = pt[1] - org[1];
        let d;
        if (Math.abs(dx) > Math.abs(dy)) d = [Math.sign(dx), 0];
        else if (Math.abs(dy) > Math.abs(dx)) d = [0, Math.sign(dy)];
        else d = [Math.sign(dx) || 1, 0];
        const e = [pt[0] + d[0], pt[1] + d[1]];
        const k = e[0] + ',' + e[1];
        if (lab.has(k) && lab.get(k) !== String(n)) throw new Error(`${c.meta.slug}: label ${n} collides with ${lab.get(k)} at ${k}`);
        lab.set(k, String(n));
        c.wire(pt, e);
        c.label(String(n), e);
        if (!netPt.has(String(n))) netPt.set(String(n), e);
      });
    },
    /** Generic part. ori: 2-pin parts 'h' (pin0 left) 'H' (pin0 right) 'v' (pin0 top) 'V' (pin0 bottom); others symbol orientation name. */
    p(id, type, col, row, ori, nets, params, variant) {
      const org = S.origin(col, row);
      const dev = DEVICES[type];
      if (!dev) throw new Error(`${c.meta.slug}: unknown type ${type}`);
      let part;
      if (dev.two) {
        const h = 2;
        const A = { h: [[-h, 0], [h, 0]], H: [[h, 0], [-h, 0]], v: [[0, -h], [0, h]], V: [[0, h], [0, -h]] }[ori || 'h'];
        part = c.add(id, type, A.map(q => [org[0] + q[0], org[1] + q[1]]), params, variant);
      } else {
        part = c.sym(id, type, org, ori || 'r', params, variant);
      }
      S.attach(part, org, nets);
      // footprint check: pins plus stubs (and the body for multi-pin parts) must not overlap another part's footprint
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of part.pins) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
      if (!dev.two) { x0 = Math.min(x0, org[0] - 2.2); x1 = Math.max(x1, org[0] + 2.2); y0 = Math.min(y0, org[1] - 2.2); y1 = Math.max(y1, org[1] + 2.2); }
      const box = [x0 - 1.5, y0 - 1.5, x1 + 1.5, y1 + 1.5];
      for (const b of boxes) if (Math.min(b.r[2], box[2]) - Math.max(b.r[0], box[0]) > 0 && Math.min(b.r[3], box[3]) - Math.max(b.r[1], box[1]) > 0) { const m = `${c.meta.slug}: ${id} overlaps ${b.id} (cells too close)`; if (process.env.OVL === 'warn') console.log(m); else throw new Error(m); }
      boxes.push({ id, r: box });
      return part;
    },
    R(id, a, b, r, col, row, ori = 'h', extra) { return S.p(id, 'res', col, row, ori, [a, b], { r, ...(extra || {}) }); },
    C(id, a, b, v, col, row, ori = 'h', extra) { return S.p(id, 'cap', col, row, ori, [a, b], { c: v, ...(extra || {}) }); },
    L(id, a, b, v, col, row, ori = 'h', extra) { return S.p(id, 'ind', col, row, ori, [a, b], { l: v, ...(extra || {}) }); },
    D(id, a, k, params, col, row, ori = 'h', variant) { return S.p(id, 'diode', col, row, ori, [a, k], params, variant); },
    /** Two-pin source (vertical by default, + on top). */
    V(id, type, plus, minus, params, col, row, ori = 'v') { return S.p(id, type, col, row, ori, [plus, minus], params); },
    DC(id, plus, v, col, row, minus = 0) { return S.V(id, 'vdc', plus, minus, { v }, col, row); },
    v(label, net) { const pt = netPt.get(net); if (!pt) throw new Error(`${c.meta.slug}: probe ${label}: no net ${net}`); c.v(label, pt); return S; },
    i(label, part, pin) { c.i(label, part, pin); return S; },
  };
  return S;
}
