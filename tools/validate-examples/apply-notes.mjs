#!/usr/bin/env node
// Writes examples/_notes/<category>.json onto the example files and their ui/public mirrors, without rebuilding the
// layout (a generator rebuild can change the routing of about 30 files).
//   node tools/validate-examples/apply-notes.mjs <category folder>...     or     --all
// index.json is not touched. build-subset.mjs applies the same notes, so a rebuild keeps them.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dumpBsc } from './lib/build.mjs';
import { withNotes } from './lib/notes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ex = join(root, 'examples');
const args = process.argv.slice(2);
const dirs = args.includes('--all') ? readdirSync(ex).filter(d => !d.startsWith('_') && statSync(join(ex, d)).isDirectory()) : args;
if (!dirs.length) { console.error('give category folders, or --all'); process.exit(2); }
let changed = 0, bad = 0;
for (const dir of dirs) {
  for (const f of readdirSync(join(ex, dir)).filter(n => n.endsWith('.bsc') && !n.endsWith('.verify.bsc'))) {
    const slug = f.slice(0, -4), p = join(ex, dir, f), was = readFileSync(p, 'utf8');
    try {
      const doc = JSON.parse(was);
      const before = JSON.stringify(doc);
      withNotes(doc, dir, slug);
      if (JSON.stringify(doc) === before) continue; // no change: the file stays byte for byte
      const text = dumpBsc(doc);
      // a dev server watching the mirror can hold a file for a moment on Windows
      for (const q of [p, join(root, 'ui/public/examples', dir, f)]) {
        for (let k = 0; ; k++) { try { writeFileSync(q, text); break; } catch (e) { if (k >= 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } }
      }
      changed++;
    } catch (e) { console.log(`${dir}/${f}: ${e.message}`); bad++; }
  }
}
console.log(`${changed} files changed, ${bad} problems`);
process.exit(bad ? 1 : 0);
