#!/usr/bin/env node
// Writes examples/_notes/vendor-chip-regulators.json from examples/_src/_vnotes.mjs and puts the notes in one column to the
// right of the circuit (outside the part bounding box). build-subset.mjs applies the notes to the example files.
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
const NL = String.fromCharCode(10);

function extent(doc) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const p of doc.parts) for (const q of p.pins) add(q[0], q[1]);
  for (const w of doc.wires || []) for (let i = 0; i + 1 < w.length; i += 2) add(w[i], w[i + 1]);
  for (const l of doc.labels || []) add(l.at[0] + 4, l.at[1] + 1);
  return { x0, y0, x1, y1 };
}
const W = 66;
// the number of lines a note takes once lib/notes.mjs has wrapped it at W characters
const nlines = (t) => String(t).split(NL).reduce((a, par) => {
  let n = 1, cur = 0;
  for (const w of par.split(' ')) { if (cur && cur + 1 + w.length > W) { n++; cur = w.length; } else cur += (cur ? 1 : 0) + w.length; }
  return a + n;
}, 0);
for (const [slug, n] of Object.entries(NOTES)) {
  if (only.length && !only.includes(slug)) continue;
  const f = join(root, 'examples', dir, slug + '.bsc');
  if (!existsSync(f)) { console.log(`${slug}: not built yet`); continue; }
  const e = extent(JSON.parse(readFileSync(f, 'utf8')));
  const gx = e.x1 + 6; let gy = e.y0;
  const parts = [`WHAT IT DOES: ${n.what}${NL}${NL}HOW IT WORKS: ${n.how}`];
  if (n.design) parts.push(n.design);
  parts.push(`WATCH: ${n.watch}`);
  parts.push(n.try.startsWith('TRY') ? n.try : `TRY: ${n.try}`);
  out[slug] = parts.map((text) => { const at = [gx, Math.round(gy * 10) / 10]; gy += nlines(text) * 0.62 + 2; return { at, wrap: W, text }; });
}
writeFileSync(notesPath, JSON.stringify(out, null, 1) + NL);
console.log('notes written for', Object.keys(out).length, 'examples');
