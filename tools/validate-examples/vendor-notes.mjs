#!/usr/bin/env node
// Writes examples/_notes/vendor-chip-regulators.json from examples/_src/_vnotes.mjs and puts the notes next to the circuit
// (below it and to the right, outside the part bounding box), then applies them to the example files like apply-notes.mjs.
//   node tools/validate-examples/vendor-notes.mjs [slug ...]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const notesPath = join(root, 'examples/_notes/vendor-chip-regulators.json');
const { NOTES } = await import(pathToFileURL(join(root, 'examples/_src/_vnotes.mjs')).href);
const only = process.argv.slice(2);
const out = existsSync(notesPath) ? JSON.parse(readFileSync(notesPath, 'utf8')) : {};
const dir = 'vendor-chip-regulators';

function extent(doc) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const p of doc.parts) for (const q of p.pins) add(q[0], q[1]);
  for (const w of doc.wires || []) for (let i = 0; i + 1 < w.length; i += 2) add(w[i], w[i + 1]);
  for (const l of doc.labels || []) add(l.at[0], l.at[1] + 1);
  return { x0, y0, x1, y1 };
}
const para = (s) => s.trim();
for (const [slug, n] of Object.entries(NOTES)) {
  if (only.length && !only.includes(slug)) continue;
  const f = join(root, 'examples', dir, slug + '.bsc');
  if (!existsSync(f)) { console.log(`${slug}: not built yet`); continue; }
  const doc = JSON.parse(readFileSync(f, 'utf8'));
  const e = extent(doc);
  const gx = e.x0, gy = e.y1 + 6;
  const list = [
    { at: [gx, gy], wrap: 84, text: `WHAT IT DOES: ${para(n.what)}\n\nHOW IT WORKS: ${para(n.how)}` },
    { at: [gx + 94, gy], wrap: 60, text: `WATCH: ${para(n.watch)}` },
    { at: [gx + 94, gy + 22], wrap: 60, text: `TRY: ${para(n.try)}` },
  ];
  if (n.design) list.push({ at: [gx, gy + 24 + Math.ceil((n.what.length + n.how.length) / 84) * 0], wrap: 84, text: `DESIGN: ${para(n.design)}` });
  out[slug] = list;
}
writeFileSync(notesPath, JSON.stringify(out, null, 1) + '\n');
console.log('notes written for', Object.keys(out).length, 'examples');
