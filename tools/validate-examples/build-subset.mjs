#!/usr/bin/env node
// Builds only some generator files (examples/_src/<prefix>*.mjs) into examples/<category>/<slug>.bsc, merges them into
// examples/index.json (replacing entries with the same slug) and mirrors the files to ui/public/examples/.
// Unlike build-examples.mjs it never wipes a category folder. Usage: node tools/validate-examples/build-subset.mjs 47 48 ...
// Prints "slug: error" lines and exits 1 on any build or check error.
import { readdirSync, writeFileSync, readFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Circuit, dumpBsc, slugify } from './lib/build.mjs';
import { checkCircuit } from './lib/check.mjs';
import { withNotes } from './lib/notes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, 'examples/_src');
const prefixes = process.argv.slice(2).filter(a => !a.startsWith('--'));
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
const files = readdirSync(src).filter(n => n.endsWith('.mjs') && !n.startsWith('_') && prefixes.some(p => n.startsWith(p))).sort();
const all = []; let bad = 0; const fns = new Map();
const define = (meta, fn) => {
  if (only && meta.slug !== only) return;
  const ac = meta.ac;
  if (ac && !meta.sim.ac) meta.sim = { ...meta.sim, ac: { source: ac[0], fStart: ac[1], fStop: ac[2], ppd: 20 } };
  const c = new Circuit(meta);
  fns.set(meta.slug, { meta, fn });
  try { fn(c); all.push(c); } catch (e) { console.log(`${meta.slug}: BUILD ERROR: ${e.message}`); bad++; }
};
for (const f of files) { const mod = await import(pathToFileURL(join(src, f)).href); if (typeof mod.default === 'function') mod.default(define); }
const idxPath = join(root, 'examples/index.json');
let index = JSON.parse(readFileSync(idxPath, 'utf8'));
// category order / family ids as in build-examples.mjs (that file runs a full build on import, so it cannot be imported)
const CATEGORY_ORDER = [...new Set(index.map(e => e.category))];
const FAMILY = Object.fromEntries(index.map(e => [e.category, e.family]));
for (const [c, f] of [['Vendor-chip regulators', 'power'], ['Discrete switching regulators', 'power'], ['Gate-level logic', 'logic'], ['Discrete data converters', 'mixed']]) if (!CATEGORY_ORDER.includes(c)) { CATEGORY_ORDER.push(c); FAMILY[c] = f; }
const netPath = join(root, 'target/netmap.json');
let nm = {}; try { nm = JSON.parse(readFileSync(netPath, 'utf8')); } catch { /* none */ }
for (const c of all) {
  const m = c.meta;
  if (!CATEGORY_ORDER.includes(m.category)) { console.log(`${m.slug}: unknown category ${m.category}`); bad++; continue; }
  let doc;
  // layout retries (agent AP): the tightest gap that leaves the router room for its label stubs; then without automatic labels
  const tries = [[4, 7], [5, 7], [6, 7], [8, 7], [8, 4], [8, 0]];
  let lastErr = null;
  for (let k = 0; k < tries.length && !doc; k++) {
    try {
      globalThis.__AP_GAP = tries[k][0]; globalThis.__AP_AUTO = tries[k][1];
      if (k === 0) doc = c.build();
      else { const c2 = new Circuit(fns.get(m.slug).meta); fns.get(m.slug).fn(c2); doc = c2.build(); Object.assign(c, c2); }
      if (k > 0) console.log(`${m.slug}: first error: ${lastErr?.message}`);
      if (k > 0) console.log(`${m.slug}: layout gap ${tries[k][0]}, automatic labels from ${tries[k][1]} pins`);
    } catch (e) { lastErr = e; } finally { globalThis.__AP_GAP = undefined; globalThis.__AP_AUTO = undefined; }
  }
  if (!doc) { console.log(`${m.slug}: BUILD ERROR: ${lastErr.message}`); bad++; continue; }
  const r = checkCircuit(doc);
  for (const sh of doc.sheets || []) { const rc = checkCircuit(sh.doc); r.errors.push(...rc.errors.filter(e => !/not connected to ground|isolated sub-circuit|no gnd part/.test(e)).map(e => `sheet ${sh.name}: ${e}`)); r.warnings.push(...rc.warnings.filter(w => !/cross at|no DC path|sim:|probes:/.test(w)).map(w => `sheet ${sh.name}: ${w}`)); }
  r.errors.push(...(c.throughPins || []));
  r.errors.push(...r.warnings.filter(w => /shorted together/.test(w)));
  for (const e of r.errors) console.log(`${m.slug}: error: ${e}`);
  for (const w of r.warnings.filter(w => !/shorted together/.test(w))) console.log(`${m.slug}: warn: ${w}`);
  if (r.errors.length) { bad++; continue; }
  const dir = slugify(m.category), file = `${dir}/${m.slug}.bsc`;
  // 24 older examples carry a hand-added sim.ac sweep spec that their generators lack: keep it when rebuilding (CK)
  if (!doc.sim?.ac) { try { const old = JSON.parse(readFileSync(join(root, 'examples', file), 'utf8')); if (old.sim?.ac) doc.sim = { ...doc.sim, ac: old.sim.ac }; } catch { /* new file */ } }
  withNotes(doc, dir, m.slug); // explanatory text from examples/_notes, so a rebuild keeps it
  for (const base of [join(root, 'examples'), join(root, 'ui/public/examples')]) {
    mkdirSync(join(base, dir), { recursive: true });
    for (let k = 0; ; k++) { try { writeFileSync(join(base, file), dumpBsc(doc)); break; } catch (e) { if (k >= 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); } } // a dev server may hold the file for a moment
  }
  index = index.filter(e => e.slug !== m.slug);
  index.push({ category: m.category, family: FAMILY[m.category], slug: m.slug, name: m.name, description: m.description, ...(m.tags ? { tags: m.tags } : {}), file });
  if (c.netPins) nm[m.slug] = c.netPins;
}
index = index.map((e, i) => [e, i]).sort((a, b) => CATEGORY_ORDER.indexOf(a[0].category) - CATEGORY_ORDER.indexOf(b[0].category) || a[1] - b[1]).map(x => x[0]);
for (let k = 0; k < 10; k++) { try { writeFileSync(idxPath, JSON.stringify(index, null, 2) + '\n'); break; } catch (e) { if (k === 9) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); } }
// index mirrored too
const uiIdx = join(root, 'ui/public/examples/index.json');
if (existsSync(join(root, 'ui/public/examples'))) for (let k = 0; k < 8; k++) { try { writeFileSync(uiIdx, readFileSync(idxPath)); break; } catch (e) { if (k === 7) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); } }
mkdirSync(join(root, 'target'), { recursive: true });
writeFileSync(netPath, JSON.stringify(nm));
console.log(`${all.length} circuits built, ${bad} problems`);
process.exit(bad ? 1 : 0);
