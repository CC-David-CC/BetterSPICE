#!/usr/bin/env node
// Connectivity proof for a hierarchical example against its flat original: the partition of every part pin into nets is
// computed from the .bsc itself (wire ends, pins at a point, labels of one name, ground parts, sheet pins joined to the
// child's ports by name) and compared; ids, types, values and probes' nets are compared too.
// Usage: node tools/validate-examples/conn-hier.mjs <file.bsc> [<other.bsc> | git:<rev>]   (default: HEAD's copy of the file)
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const K = (p) => p[0] + ',' + p[1];
const isG = (n) => /^(0|gnd)$/i.test(String(n));

export function partition(doc) {
  const par = new Map();
  const find = (a) => { if (!par.has(a)) par.set(a, a); while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a); } return a; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par.set(a, b); };
  const pinsOf = [];
  const walk = (d, pre, inst) => {
    const P = (p) => `${pre}@${K(p)}`;
    for (const w of d.wires || []) uni(P([w[0], w[1]]), P([w[2], w[3]]));
    const byName = new Map();
    for (const l of d.labels || []) { if (isG(l.name)) uni(P(l.at), 'GROUND'); else { const k = `L|${pre}|${l.name}`; uni(P(l.at), k); byName.set(l.name, k); } }
    for (const g of d.globals || []) uni(P(g.at), `G|${g.name}`);
    for (const p of d.parts) {
      if (p.type === 'gnd') uni(P(p.pins[0]), 'GROUND');
      if (p.type !== 'gnd') p.pins.forEach((q, j) => pinsOf.push([`${pre}${p.id}:${j}`, P(q), p]));
    }
    if (inst) for (const pt of d.ports || []) uni(P(pt.at), `P|${inst}:${pt.name}`);
    for (const sh of d.sheets || []) {
      const id = `${pre}${sh.id}`;
      for (const sp of sh.pins || []) {
        const [x, y] = sh.at, [w, h] = sh.size;
        const q = sp.side === 'r' ? [x + w, y + sp.offset] : sp.side === 't' ? [x + sp.offset, y] : sp.side === 'b' ? [x + sp.offset, y + h] : [x, y + sp.offset];
        uni(P(q), `P|${id}:${sp.name}`);
      }
      if (sh.doc) walk(sh.doc, `${id}/`, id);
    }
  };
  walk(doc, '', '');
  const groups = new Map();
  for (const [name, key] of pinsOf) { const r = find(key); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(name.replace(/^.*\//, '')); }
  const parts = new Map(); // id -> type + params
  const collect = (d) => { for (const p of d.parts) if (p.type !== 'gnd') parts.set(p.id, JSON.stringify([p.type, p.variant ?? null, p.p ?? p.params ?? null])); for (const sh of d.sheets || []) if (sh.doc) collect(sh.doc); };
  collect(doc);
  return { nets: new Set([...groups.values()].map(g => g.sort().join('|'))), parts };
}

export function compare(a, b) {
  const A = partition(a), B = partition(b), out = [];
  for (const [id, v] of A.parts) if (!B.parts.has(id)) out.push(`part ${id} missing in the second`); else if (B.parts.get(id) !== v) out.push(`part ${id} differs: ${v} vs ${B.parts.get(id)}`);
  for (const id of B.parts.keys()) if (!A.parts.has(id)) out.push(`part ${id} missing in the first`);
  for (const n of A.nets) if (!B.nets.has(n)) out.push(`net only in the first: ${n}`);
  for (const n of B.nets) if (!A.nets.has(n)) out.push(`net only in the second: ${n}`);
  return { out, nets: A.nets.size, parts: A.parts.size };
}

if (process.argv[1] && process.argv[1].endsWith('conn-hier.mjs')) {
  const f = resolve(process.argv[2]);
  const other = process.argv[3];
  const rel = relative(root, f).split(String.fromCharCode(92)).join('/');
  const second = other && !other.startsWith('git:') ? readFileSync(other, 'utf8') : execFileSync('git', ['show', `${other ? other.slice(4) : 'HEAD'}:${rel}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const r = compare(JSON.parse(readFileSync(f, 'utf8')), JSON.parse(second));
  if (r.out.length) { console.log(`${rel}: ${r.out.length} differences`); r.out.slice(0, 20).forEach(l => console.log('  ' + l)); process.exit(1); }
  console.log(`${rel}: identical connectivity (${r.parts} parts, ${r.nets} nets)`);
}
