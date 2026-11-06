// Hierarchical sheets for big generated examples (agent BC, 2026-11-06).
//
//   const S = hsch(c, { ...OPT, labels: ['VCC'] }, { 'Bit logic': ['XP0', 'XP1', /^AG/], 'Carries': [/^T\d/, /^C\d/] });
//   ... every S.p / S.R / S.V / S.v ... call unchanged ...
//
// Parts whose id matches a plan entry (string = exact id, RegExp = test) go into that sheet; the rest stays on the top
// sheet. The calls are recorded, then replayed on one sch() per sheet (each laid out and routed on its own, so the sheets
// are small), and the top sheet gets one box per sheet. A net used by more than one sheet (or by a sheet and the top)
// (opts.place(id, col, row, sheet) may return another [col, row] for a part inside a sheet: the flat positions were chosen for one big sheet)
// is carried by a sheet pin on the box and a port inside the child, both with the net's name: every pin of such a net is
// drawn as a labelled stub, which is what the flat sheets did for rails anyway. Grounds stay global (a gnd symbol is the
// ground net in every sheet), so GND needs no pin. Probes of a net that crosses sit at the sheet pin on the top sheet;
// probes of a net inside one sheet are stored in that sheet (their labels get the instance prefix, "S1/Q").
import { sch } from './_an.mjs';
import { Circuit } from '../../tools/validate-examples/lib/build.mjs';

const isGnd = (n) => n === 0 || n === '0' || n === 'GND';
const names = (nets) => nets.filter(n => n !== undefined && n !== null && n !== '~' && !isGnd(n)).map(String);

// runs fn with the layout globals sch() reads set to [gap, autoLabel] (null: leave them as they are), then puts them back
function withEnv(env, fn) {
  if (!env) return fn();
  const g0 = globalThis.__AP_GAP, a0 = globalThis.__AP_AUTO, y0 = globalThis.__AP_GAPY;
  globalThis.__AP_GAP = env[0]; globalThis.__AP_AUTO = env[1]; globalThis.__AP_GAPY = undefined;
  try { return fn(); } finally { globalThis.__AP_GAP = g0; globalThis.__AP_AUTO = a0; globalThis.__AP_GAPY = y0; }
}

export function hsch(c, o = {}, plan = {}) {
  const calls = [];       // { id, args } part calls in order
  const probes = [];      // { kind, label, net, ref, part, pin }
  const notes = [];
  const rec = (...a) => { calls.push(a); return { id: a[0] }; };
  const TOP = '';
  const groupOf = (id) => {
    for (const [g, list] of Object.entries(plan)) if (list.some(m => m instanceof RegExp ? m.test(id) : m === id)) return g;
    return TOP;
  };
  const S = {
    c,
    p: (...a) => rec(...a),
    R: (id, a, b, r, col, row, ori = 'h', extra) => rec(id, 'res', col, row, ori, [a, b], { r, ...(extra || {}) }),
    C: (id, a, b, v, col, row, ori = 'h', extra) => rec(id, 'cap', col, row, ori, [a, b], { c: v, ...(extra || {}) }),
    L: (id, a, b, v, col, row, ori = 'h', extra) => rec(id, 'ind', col, row, ori, [a, b], { l: v, ...(extra || {}) }),
    D: (id, a, k, params, col, row, ori = 'h', variant) => rec(id, 'diode', col, row, ori, [a, k], params, variant),
    V: (id, type, plus, minus, params, col, row, ori = 'v') => rec(id, type, col, row, ori, [plus, minus], params),
    DC: (id, plus, v, col, row, minus = 0) => S.V(id, 'vdc', plus, minus, { v }, col, row),
    v(label, net) { probes.push({ kind: 'v', label, net }); return S; },
    vd(label, net, ref) { probes.push({ kind: 'vd', label, net, ref }); return S; },
    i(label, part, pin) { probes.push({ kind: 'i', label, part, pin }); return S; },
    note(...lines) { notes.push(...lines); return S; },
  };
  (c.finalizers ||= []).push(() => {
    // ---- 1. which sheet uses which net
    const users = new Map(); // net -> Set of groups
    for (const a of calls) for (const n of names(a[5])) { if (!users.has(n)) users.set(n, new Set()); users.get(n).add(groupOf(a[0])); }
    // a probed net is read at the top sheet (scope legends, checks by net name): it gets a pin like a crossing net
    for (const pr of probes) for (const n of names([pr.net, pr.ref].filter(q => q !== undefined))) { if (!users.has(n)) users.set(n, new Set()); users.get(n).add(TOP); }
    const crossing = new Set([...users].filter(([, s]) => s.size > 1).map(([n]) => n));
    // ---- 2. a child circuit per sheet
    c.finalizers = null; // (the sch() calls below register layouts; they run explicitly)
    const children = [];
    // o.fit = true (or a list of sheet names): the layout that gives the best fit zoom is chosen for those sheets, trying
    // parts in columns of 2..8 (and the given o.grid / o.place layout); a layout the router cannot finish is dropped.
    const fitList = o.fit === true ? Object.keys(plan) : (o.fit || []);
    for (const g of Object.keys(plan)) {
      const mine = calls.filter(a => groupOf(a[0]) === g);
      if (!mine.length) continue;
      const mkChild = (gridN, sc = 1) => {
        const cc = new Circuit({ ...c.meta, name: g, slug: c.meta.slug + '/' + g, sim: {} });
        const S2 = sch(cc, { ...o, labels: [...new Set([...(o.labels || []), ...names(mine.flatMap(a => a[5])).filter(n => crossing.has(n))])] });
        // o.grid[sheet] = n: the parts of that sheet go into columns of n, in call order (a tidy start for the router)
        for (const [i, a] of mine.entries()) { const [col, row] = gridN ? [3 + Math.floor(i / gridN) * 1.3, (i % gridN) * 0.4] : (o.place ? (o.place(a[0], a[2], a[3], g) || [a[2], a[3]]) : [a[2], a[3]]).map(v => v * sc); S2.p(a[0], a[1], col, row, ...a.slice(4)); }
        return { cc, S2 };
      };
      let gridN = o.grid && o.grid[g], env = null, scale = 1;
      if (fitList.includes(g)) {
        let best = -1;
        // the same retries build-subset.mjs makes for a whole circuit, here per sheet: gap, labels from N pins
        for (const e of [null, [4, 7], [5, 7], [6, 7], [8, 7], [8, 4], [8, 0]]) for (const [n, sc] of [[gridN, 1], [undefined, 1], [undefined, 0.8], [undefined, 0.65], [undefined, 0.5], ...[2, 3, 4, 5, 6, 8].map(k => [k, 1])]) {
          let z = -1;
          try {
            const doc = withEnv(e, () => mkChild(n, sc).cc.build());
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            const at = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
            for (const p of doc.parts) for (const q of p.pins) at(q[0], q[1]);
            for (const w of doc.wires) { at(w[0], w[1]); at(w[2], w[3]); }
            z = Math.min(920 / Math.max(1, (x1 - x0) * 20), 540 / Math.max(1, (y1 - y0) * 20));
          } catch (err) { z = -1; if (process.env.HFIT) console.log('fit error', g, err.stack.slice(0, 400)); }
          if (process.env.HFIT) console.log('fit', g, JSON.stringify(e), n, sc, z.toFixed(3));
          if (z > best + 1e-9) { best = z; gridN = n; env = e; scale = sc; }
        }
        if (best < 0) throw new Error(`${c.meta.slug}: sheet ${g}: no layout could be routed`);
      }
      const { cc, S2 } = withEnv(env, () => mkChild(gridN, scale));

      children.push({ g, cc, S2, env, nets: [...new Set(names(mine.flatMap(a => a[5])))].filter(n => crossing.has(n)) });
    }
    // ---- 3. the top sheet: its own parts, then the boxes
    const top = calls.filter(a => groupOf(a[0]) === TOP);
    const topNets = new Set(names(top.flatMap(a => a[5])));
    const S1 = sch(c, { ...o, labels: [...new Set([...(o.labels || []), ...[...topNets].filter(n => crossing.has(n))])] });
    // o.topGrid = n: the top sheet's own parts go into columns of n (a tall column of sources made portrait sheets)
    for (const [i, a] of top.entries()) o.topGrid ? S1.p(a[0], a[1], Math.floor(i / o.topGrid) * 1.0, (i % o.topGrid) * 0.4, ...a.slice(4)) : S1.p(...a);
    if (notes.length) S1.note(...notes);
    // probes of nets inside a single sheet go into that sheet; the others are made after the boxes exist
    const topProbes = [];
    for (const pr of probes) {
      if (pr.kind === 'i') { const ch = children.find(k => calls.some(a => a[0] === pr.part && groupOf(a[0]) === k.g)); if (ch) ch.S2.i(pr.label, pr.part, pr.pin); else S1.i(pr.label, pr.part, pr.pin); continue; }
      const n = String(pr.net);
      if (crossing.has(n)) { topProbes.push(pr); continue; }
      const ug = [...(users.get(n) || [])][0];
      if (ug === TOP || ug === undefined) { pr.kind === 'v' ? S1.v(pr.label, pr.net) : S1.vd(pr.label, pr.net, pr.ref); continue; }
      const ch = children.find(k => k.g === ug);
      if (pr.kind === 'v') ch.S2.v(pr.label, pr.net); else ch.S2.vd(pr.label, pr.net, pr.ref);
    }
    for (const f of c.finalizers || []) f(); // top layout (+ its note)
    c.finalizers = null;
    // ---- 4. build the children, add ports
    const sheets = [];
    let bx = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of c.parts) for (const q of p.pins) { bx = Math.min(bx, q[0]); bx1 = Math.max(bx1, q[0]); by0 = Math.min(by0, q[1]); by1 = Math.max(by1, q[1]); }
    for (const w of c.wires) { bx = Math.min(bx, w[0], w[2]); bx1 = Math.max(bx1, w[0], w[2]); by0 = Math.min(by0, w[1], w[3]); by1 = Math.max(by1, w[1], w[3]); }
    if (!isFinite(bx)) { bx = 0; bx1 = 0; by0 = 0; by1 = 0; }
    // boxes go to the right of the top sheet's circuit
    const order = Object.keys(plan), STRIDE = 11;
    const x0 = c.parts.length ? bx1 + 14 : 0;
    const boxes = [];
    for (const ch of children) {
      const doc = withEnv(ch.env, () => ch.cc.build());
      doc.sim = {};
      doc.ports = [];
      for (const n of ch.nets) {
        const l = (doc.labels || []).find(q => q.name === n);
        if (!l) throw new Error(`${c.meta.slug}: sheet ${ch.g}: net ${n} has no label to attach a port to`);
        doc.ports.push({ name: n, at: [l.at[0], l.at[1]] });
      }
      // pin side: nets that come from earlier sheets or the top on the left, nets that go on to later ones on the right
      const gi = order.indexOf(ch.g);
      const side = (n) => { const others = [...users.get(n)].filter(g => g !== ch.g).map(g => g === TOP ? -1 : order.indexOf(g)); return others.reduce((m, v) => m + v, 0) / others.length < gi ? 'l' : 'r'; };
      const L = ch.nets.filter(n => side(n) === 'l'), R = ch.nets.filter(n => side(n) === 'r');
      // keep the box short: move pins from the longer side to the other until they differ by at most one
      while (L.length > R.length + 1) R.unshift(L.pop());
      while (R.length > L.length + 1) L.push(R.shift());
      const rows = Math.max(L.length, R.length, 2);
      const pins = [...L.map((n, k) => ({ name: n, side: 'l', offset: 2 + k * 2 })), ...R.map((n, k) => ({ name: n, side: 'r', offset: 2 + k * 2 }))];
      boxes.push({ ch, doc, pins, w: 12, h: rows * 2 + 2 });
    }
    // rows of boxes: the number per row that gives the best fit zoom on a 1000 x 620 plot (or o.perRow)
    const fitOf = (per) => {
      let W = 0, H = 0, rowW = 0, rowH = 0, k = 0;
      for (const bx_ of boxes) { if (k === per) { W = Math.max(W, rowW); H += rowH + 4; rowW = 0; rowH = 0; k = 0; } rowW += bx_.w + STRIDE; rowH = Math.max(rowH, bx_.h); k++; }
      W = Math.max(W, rowW); H += rowH;
      return Math.min((920 / ((c.parts.length ? bx1 - bx + 14 : 0) + W)), 540 / Math.max(H, by1 - by0 + 6)) / 20;
    };
    let per = o.perRow;
    if (!per) { let best = -1; for (let n = 1; n <= boxes.length; n++) { const f = fitOf(n); if (f > best + 1e-9) { best = f; per = n; } } }
    let rowY = by0, cx = x0, rowH = 0, k = 0, id = 0;
    for (const bx_ of boxes) {
      if (k === per) { k = 0; cx = x0; rowY += rowH + 4; rowH = 0; }
      const at = [cx, rowY], sid = 'S' + (++id);
      sheets.push({ id: sid, name: bx_.ch.g, at, size: [bx_.w, bx_.h], pins: bx_.pins, doc: bx_.doc });
      bx_.ch.pinAt = {};
      // a short stub with a label at every pin: the top sheet joins same-named pins by label
      for (const p of bx_.pins) {
        const px = p.side === 'l' ? at[0] : at[0] + bx_.w, py = at[1] + p.offset, ex = p.side === 'l' ? px - 2 : px + 2;
        c.wire([px, py], [ex, py]); c.label(p.name, [ex, py]);
        bx_.ch.pinAt[p.name] = [ex, py];
      }
      cx += bx_.w + STRIDE; rowH = Math.max(rowH, bx_.h); k++;
    }
    c.sheets = sheets;
    // ---- 5. probes on crossing nets: at the first stub of the net
    for (const pr of topProbes) {
      const n = String(pr.net);
      let pt = null;
      const lab = c.labels.find(l => l.name === n);
      if (lab) pt = lab.at;
      if (!pt) for (const ch of children) if (ch.pinAt && ch.pinAt[n]) { pt = ch.pinAt[n]; break; }
      if (!pt) throw new Error(`${c.meta.slug}: probe ${pr.label}: net ${n} is not on the top sheet`);
      if (pr.kind === 'v') c.v(pr.label, pt);
      else { const r = isGnd(pr.ref) ? null : c.labels.find(l => l.name === String(pr.ref))?.at; if (r) c.vd(pr.label, pt, r); }
    }
  });
  return S;
}
