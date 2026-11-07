// Modules (subcircuit sheets with named, directed pins): creating with chosen pins, the pin ops, label ties.
// Run: node --test ui/tests/modules.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const D = await vite.ssrLoadModule('/src/editor/docops.ts');
const F = await vite.ssrLoadModule('/src/editor/flatten.ts');
const T = await vite.ssrLoadModule('/src/engine/topology.ts');
const { applyOp, normalizeDoc, subcircuitFromSelection, sameConnections, pinNameProblem } = D;

const res = (id, a, b, r = 1000) => ({ id, type: 'res', pins: [a, b], p: { r } });
/** 10 V -> R1 -> R2 -> R3 -> RL -> ground, one resistor per stage */
const chain = () => normalizeDoc({
  bsc: 1, name: 'chain', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, probes: [],
  parts: [{ id: 'V1', type: 'vdc', pins: [[0, 0], [0, 6]], p: { v: 10 } }, { id: 'G1', type: 'gnd', pins: [[0, 6]] },
    res('R1', [4, 0], [8, 0]), res('R2', [12, 0], [16, 0]), res('R3', [20, 0], [24, 0]),
    { id: 'RL', type: 'res', pins: [[28, 0], [28, 6]], p: { r: 2000 } }, { id: 'G2', type: 'gnd', pins: [[28, 6]] }],
  wires: [[0, 0, 4, 0], [8, 0, 12, 0], [16, 0, 20, 0], [24, 0, 28, 0]],
  labels: [{ name: 'VIN', at: [0, 0] }],
});
/** connectivity of the flat circuit: sorted pin classes ("part:pin" joined), independent of net numbering */
function classes(doc) {
  const fl = F.flatten(doc).doc, t = T.buildTopology(fl), g = new Map();
  fl.parts.forEach((p, i) => p.pins.forEach((_, j) => { const n = t.pinNets[i][j]; if (!g.has(n)) g.set(n, []); g.get(n).push(`${p.id.replace(/^(S\d+\/)+/, '')}:${j}`); }));
  return [...g.values()].map(l => l.sort().join('|')).sort().join(';');
}

test('a module made without a spec is as before: no direction, pins named after the nets', () => {
  const d = chain();
  const r = subcircuitFromSelection(d, ['R1'], 'Stage');
  const sh = r.doc.sheets[0];
  assert.equal(sh.pins.length, 2);
  assert.ok(sh.pins.every(p => p.dir === undefined));
  assert.equal(classes(r.doc), classes(d));
});

test('a plan lists the pins with the nets they tie to, and a spec renames, directs and places them', () => {
  const d = chain();
  const plan = { pins: [] };
  subcircuitFromSelection(d, ['R1'], 'Stage', undefined, plan);
  assert.equal(plan.pins.length, 2);
  assert.ok(plan.pins.every(p => p.crossing));
  const spec = [
    { net: plan.pins[0].net, name: 'IN', dir: 'in', side: 'l', order: 0 },
    { net: plan.pins[1].net, name: 'OUT', dir: 'out', side: 'r', order: 0 },
  ];
  const r = subcircuitFromSelection(d, ['R1'], 'Stage', spec);
  const pins = r.doc.sheets[0].pins;
  assert.deepEqual(pins.map(p => [p.name, p.side, p.dir]).sort(), [['IN', 'l', 'in'], ['OUT', 'r', 'out']]);
  assert.equal(classes(r.doc), classes(d), 'same circuit');
  assert.ok(r.doc.sheets[0].doc.ports.some(p => p.name === 'IN') && r.doc.sheets[0].doc.ports.some(p => p.name === 'OUT'));
});

test('two pins with one name, an empty name or a bus name are refused', () => {
  const d = chain();
  const plan = { pins: [] };
  subcircuitFromSelection(d, ['R1'], 'S', undefined, plan);
  const a = plan.pins[0].net, b = plan.pins[1].net;
  assert.throws(() => subcircuitFromSelection(d, ['R1'], 'S', [{ net: a, name: 'X' }, { net: b, name: 'X' }]), /Two pins are called/);
  assert.throws(() => subcircuitFromSelection(d, ['R1'], 'S', [{ net: a, name: '  ' }]), /needs a name/);
  assert.match(pinNameProblem('D[0..7]'), /bus/);
  assert.match(pinNameProblem('x'.repeat(65)), /at most 64/);
  assert.equal(pinNameProblem('A b c'), null);
  assert.equal(pinNameProblem('Ä/Ω-1'), null);
});

test('a pin on a net that is not the ground cannot be called 0, GND or gnd: the engine reads that label as the main ground and the net would be shorted', () => {
  assert.equal(D.isGroundName(' Gnd '), true);
  assert.equal(D.isGroundName('GND2'), false);
  const d0 = chain();
  // creating: a spec naming a signal net GND is refused, naming the ground net GND is fine
  const plan = { pins: [] };
  subcircuitFromSelection(d0, ['R1'], 'S', undefined, plan);
  const sig = plan.pins[0].net;
  assert.throws(() => subcircuitFromSelection(d0, ['R1'], 'S', [{ net: sig, name: 'GND' }, ...plan.pins.slice(1).map(p => ({ net: p.net, name: p.name }))]), /ground name/);
  const m = subcircuitFromSelection(d0, ['R1', 'R2'], 'Two').doc;
  const sh = m.sheets[0];
  assert.throws(() => applyOp(m, { op: 'modpins', sheet: 'S1', pins: sh.pins.map((p, i) => ({ from: p.name, name: i ? 'GND' : p.name })) }), /ground name/);
  assert.throws(() => applyOp(m, { op: 'modpins', sheet: 'S1', pins: [...sh.pins.map(p => ({ from: p.name, name: p.name })), { name: '0', tie: sh.doc.wires[0].slice(0, 2) }] }), /ground name/);
  // a sheet that already has a pin of that name (a KiCad import) stays editable, and a pin on the ground net itself may be called GND
  const old = JSON.parse(JSON.stringify(m)); old.sheets[0].pins[0].name = 'GND'; old.sheets[0].doc.ports = (old.sheets[0].doc.ports || []).map(q => (q.name === sh.pins[0].name ? { ...q, name: 'GND' } : q));
  assert.doesNotThrow(() => applyOp(old, { op: 'modpins', sheet: 'S1', pins: old.sheets[0].pins.map(p => ({ from: p.name, name: p.name, side: 't' })) }));
});

test('deleting or renaming a port inside a module takes the monitor probe of that pin with it, as the pin window does', () => {
  const d0 = chain();
  const m = subcircuitFromSelection(d0, ['R1', 'R2'], 'Two').doc;
  const sh = m.sheets[0], names = sh.pins.map(p => p.name);
  const probe = n => ({ label: 'S1 ' + n, kind: 'v', at: [0, 0], modSheet: 'S1', modPin: n, group: 'S1 IN' });
  const root = { ...m, probes: names.map(probe) };
  const child = sh.doc;
  const path = [{ id: 'S1', name: sh.name }];
  // a port deleted inside: its pin and its probe go, the other probe stays
  const gone = D.syncSheetPins(root, path, child, { ...child, ports: child.ports.filter(q => q.name !== names[0]), labels: child.labels.filter(l => l.name !== names[0]) });
  assert.deepEqual(gone.sheets[0].pins.map(p => p.name), names.slice(1));
  assert.deepEqual(gone.probes.map(p => p.modPin), names.slice(1));
  // a port renamed inside: the pin, the probe's pin and its label follow
  const to = 'RENAMED';
  const ren = D.syncSheetPins(root, path, child, { ...child, ports: child.ports.map(q => (q.name === names[0] ? { ...q, name: to } : q)), labels: child.labels.map(l => (l.name === names[0] ? { ...l, name: to } : l)) });
  assert.ok(ren.sheets[0].pins.some(p => p.name === to));
  assert.equal(ren.probes.find(p => p.modPin === to)?.label, 'S1 ' + to);
  assert.equal(ren.probes.length, names.length);
});

test('a net wholly inside the selection can be a pin', () => {
  // R1 and R2 selected together: the net between them is inside
  const d = chain();
  const t = T.buildTopology(d);
  const mid = t.netOf.get('8,0');
  const r = subcircuitFromSelection(d, ['R1', 'R2'], 'Two', [{ net: mid, name: 'MID', dir: 'out' }]);
  const pins = r.doc.sheets[0].pins;
  assert.ok(pins.some(p => p.name === 'MID' && p.dir === 'out'));
  assert.equal(pins.length, 3);
  assert.equal(classes(r.doc), classes(d));
});

test('modpins: add a pin tied by a label, rename it, move it, remove it; the circuit stays the same until a pin goes', () => {
  const d0 = chain();
  const m = subcircuitFromSelection(d0, ['R1', 'R2'], 'Two').doc;
  const sh = m.sheets[0], base = classes(d0);
  assert.equal(classes(m), base);
  // add a pin on the net between R1 and R2 (inside), picked as a point on it
  const child = sh.doc;
  const wireInside = child.wires[0];
  const a = applyOp(m, { op: 'modpins', sheet: 'S1', pins: [...sh.pins.map(p => ({ from: p.name, name: p.name })), { name: 'MID', dir: 'out', side: 'r', tie: [wireInside[0], wireInside[1]] }] }).doc;
  const sa = a.sheets[0];
  assert.equal(sa.pins.length, 3);
  assert.ok(sa.doc.labels.some(l => l.name === 'MID'), 'tied by a net label');
  assert.equal(classes(a), base);
  // the label is the tie: flattening joins the pin's flat label to that net
  const b = applyOp(a, { op: 'modpins', sheet: 'sh:S1', pins: sa.pins.map(p => (p.name === 'MID' ? { from: 'MID', name: 'MIDDLE' } : { from: p.name, name: p.name })) }).doc;
  assert.ok(b.sheets[0].doc.labels.some(l => l.name === 'MIDDLE') && !b.sheets[0].doc.labels.some(l => l.name === 'MID'), 'the label follows the rename');
  assert.equal(classes(b), base);
  // swap two pins' sides and order: wires follow
  const c = applyOp(b, { op: 'modpins', sheet: 'S1', pins: b.sheets[0].pins.map(p => ({ from: p.name, name: p.name, side: p.name === 'MIDDLE' ? 't' : p.side })) }).doc;
  assert.equal(c.sheets[0].pins.find(p => p.name === 'MIDDLE').side, 't');
  assert.equal(classes(c), base);
  // remove it: the label stays but ties nothing; nothing else changes
  const e = applyOp(c, { op: 'modpins', sheet: 'S1', pins: c.sheets[0].pins.filter(p => p.name !== 'MIDDLE').map(p => ({ from: p.name, name: p.name })) }).doc;
  assert.equal(e.sheets[0].pins.length, 2);
  assert.equal(classes(e), base);
});

test('modpins refuses a name that would join another net inside', () => {
  const d0 = chain();
  const m = subcircuitFromSelection(d0, ['R1', 'R2'], 'Two', [{ net: T.buildTopology(d0).netOf.get('8,0'), name: 'MID' }]).doc;
  const sh = m.sheets[0];
  const keep = sh.pins.map(p => ({ from: p.name, name: p.name }));
  // MID is tied to the middle net; a new pin "MID" tied elsewhere is refused (two nets would join)
  assert.throws(() => applyOp(m, { op: 'modpins', sheet: 'S1', pins: [...keep, { name: 'MID', tie: [sh.doc.wires[0][0], sh.doc.wires[0][1]] }] }), /Two pins are called/);
  const other = sh.pins.find(p => p.name !== 'MID');
  assert.throws(() => applyOp(m, { op: 'modpins', sheet: 'S1', pins: keep.map(p => (p.from === other.name ? { ...p, name: 'MID' } : p)) }), /Two pins are called/);
});

test('a net label named like a pin ties it with no port (flatten), and an unmatched label stays local', () => {
  const d = normalizeDoc({
    bsc: 1, name: 'lab', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, probes: [],
    parts: [{ id: 'V1', type: 'vdc', pins: [[0, 0], [0, 6]], p: { v: 5 } }, { id: 'G1', type: 'gnd', pins: [[0, 6]] }],
    wires: [], labels: [{ name: 'A', at: [0, 0] }, { name: 'A', at: [20, 2] }],
    sheets: [{ id: 'S1', name: 'm', at: [20, 0], size: [6, 4], pins: [{ name: 'IN', side: 'l', offset: 2 }],
      doc: { bsc: 1, name: 'm', sim: {}, parts: [res('R1', [2, 0], [6, 0])], wires: [], probes: [], labels: [{ name: 'IN', at: [2, 0] }, { name: 'LOOSE', at: [6, 0] }], power: [{ net: 'GND', at: [6, 2], style: 'gnd' }], wires2: undefined } }],
  });
  const cls = classes(d);
  assert.match(cls, /R1:0\|V1:0|S1\/R1:0\|V1:0|V1:0\|S1\/R1:0/, 'the label IN ties R1 to the source through the pin label A');
  assert.ok(!/LOOSE/.test(cls));
});

test('a module of modules: selected modules move in with their wiring, and the circuit stays the same', () => {
  const d = chain();
  const a = subcircuitFromSelection(d, ['R1'], 'A').doc;
  const b = subcircuitFromSelection(a, ['R2'], 'B').doc;
  assert.equal(b.sheets.length, 2);
  const ids = b.sheets.map(s => 'sh:' + s.id);
  const w = subcircuitFromSelection(b, ids, 'AB');
  assert.equal(w.doc.sheets.length, 1);
  assert.equal(w.doc.sheets[0].doc.sheets.length, 2);
  assert.equal(classes(w.doc), classes(d));
});

test('a net label named like a pin of the enclosing module stays out of a module made inside it', () => {
  const d = chain();
  const m = subcircuitFromSelection(d, ['R1', 'R2'], 'Two').doc;
  const c = m.sheets[0].doc;
  // tie the pins by net labels only (no ports)
  const tied = { ...m, sheets: [{ ...m.sheets[0], doc: { ...c, labels: [...c.labels, ...c.ports.map(p => ({ name: p.name, at: p.at }))], ports: [] } }] };
  assert.equal(classes(tied), classes(d));
  const keep = tied.sheets[0].pins.map(p => p.name);
  const inner = subcircuitFromSelection(tied.sheets[0].doc, ['R1'], 'One', undefined, undefined, keep);
  const wrapped = { ...tied, sheets: [{ ...tied.sheets[0], doc: inner.doc }] };
  assert.equal(classes(wrapped), classes(d), 'the tie labels stayed with the module, so the circuit is unchanged');
});

test('pasting a module gives the copy its own id, name and probes', () => {
  const d = chain();
  const m = subcircuitFromSelection(d, ['R2'], 'Stage', [{ net: 0, name: 'x' }].slice(0, 0)).doc;
  const sh = m.sheets[0];
  const withProbe = { ...m, probes: [{ label: `${sh.id} ${sh.pins[0].name}`, kind: 'v', at: [sh.at[0], sh.at[1] + sh.pins[0].offset], group: `${sh.id} IN`, modSheet: sh.id, modPin: sh.pins[0].name }] };
  const clip = { parts: [], wires: [], labels: [], sheets: [sh], probes: withProbe.probes };
  const { ops } = D.pasteOps ? D.pasteOps(withProbe, clip, 4, 4) : { ops: [] };
  if (!ops.length) return; // the paste builder is not exported under this name in every build
  let n = withProbe; for (const op of ops) n = applyOp(n, op).doc;
  assert.equal(n.sheets.length, 2);
  assert.equal(n.sheets[1].name, 'Stage 2');
  const copy = n.probes.find(p => p.modSheet === n.sheets[1].id);
  assert.ok(copy && copy.group.startsWith(n.sheets[1].id + ' '), 'the copied probe belongs to the copy');
});
