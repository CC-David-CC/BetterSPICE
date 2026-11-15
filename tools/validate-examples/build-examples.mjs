#!/usr/bin/env node
// Builds examples/<category>/<slug>.bsc and examples/index.json from examples/_src/*.mjs,
// validates every circuit, and mirrors the result to ui/public/examples/.
// Usage: node tools/validate-examples/build-examples.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Circuit, dumpBsc, slugify } from './lib/build.mjs';
import { checkCircuit } from './lib/check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, 'examples/_src');
export const CATEGORY_ORDER = ['Basics', 'Filters', 'Diode circuits', 'Charge pumps', 'Switching converters', 'Linear regulators',
  'Op-amp circuits', 'Oscillators', 'Transistor amplifiers', 'Power and drives', 'Digital and mixed', 'Digital control', 'Sensors',
  'Transmission lines', 'Batteries and charging', 'Electromechanical', 'Mixed-signal', 'Power management', 'Protection',
  'Interface', 'Timing', 'Displays', 'Audio', 'RF'];
// docs/CATEGORIES.md family id of every example category (index.json "family")
export const FAMILY = {
  'Basics': 'passives', 'Filters': 'analog', 'Diode circuits': 'diodes', 'Charge pumps': 'power', 'Switching converters': 'power',
  'Linear regulators': 'power', 'Op-amp circuits': 'analog', 'Oscillators': 'timing', 'Transistor amplifiers': 'transistors',
  'Power and drives': 'motors', 'Digital and mixed': 'logic', 'Digital control': 'mcu', 'Sensors': 'sensors',
  'Transmission lines': 'rf', 'Batteries and charging': 'power', 'Electromechanical': 'electromech', 'Mixed-signal': 'mixed',
  'Power management': 'power', 'Protection': 'protection', 'Interface': 'interface', 'Timing': 'timing', 'Displays': 'displays', 'Audio': 'audio', 'RF': 'rf',
};

// AC sweep spec (sim.ac) for the linear filter / amplifier examples, so the Bode view works immediately.
const AC = {
  'active-high-pass': ['V1', 10, 1e6], 'mfb-band-pass': ['V1', 10, 1e6], 'rc-high-pass': ['V1', 1, 1e6], 'rc-low-pass': ['V1', 1, 1e6],
  'rlc-band-pass': ['V1', 10, 1e6], 'sallen-key-low-pass': ['V1', 10, 1e6], 'twin-t-notch': ['V1', 1, 1e5],
  'difference-amplifier': ['VD', 10, 1e7], 'differentiator': ['V1', 1, 1e6], 'instrumentation-amplifier': ['VD', 10, 1e7],
  'integrator': ['V1', 1, 1e6], 'inverting-amplifier': ['V1', 10, 1e7], 'non-inverting-amplifier': ['V1', 10, 1e7],
  'opamp-with-real-supplies': ['V1', 10, 1e7], 'summing-amplifier': ['V1', 10, 1e7],
  'cascode-amplifier': ['V1', 10, 1e9], 'class-ab-push-pull': ['V1', 10, 1e8], 'common-emitter': ['V1', 10, 1e9],
  'differential-pair': ['V1', 10, 1e9], 'emitter-follower': ['V1', 10, 1e9], 'jfet-source-follower': ['V1', 10, 1e9],
  'mosfet-common-source': ['V1', 10, 1e9], 'lm386-audio-amp': ['VIN', 10, 1e6],
};
// Digital, mixed-signal, control, sensor, motor, audio and hobby categories (examples/_src/3x-*.mjs)
const NEW_CATEGORIES = ['Combinational logic', 'Latches and flip-flops', 'Counters and registers', 'State machines', 'Logic families',
  'Data converters', 'PLL and clocking', 'Control systems', 'Motors', 'LED drivers', 'Hobby circuits'];
CATEGORY_ORDER.push('Combinational logic', 'Latches and flip-flops', 'Counters and registers', 'State machines', 'Logic families',
  'Data converters', 'PLL and clocking', 'Control systems', 'Motors', 'LED drivers', 'Hobby circuits');
Object.assign(FAMILY, { 'Combinational logic': 'logic', 'Latches and flip-flops': 'logic', 'Counters and registers': 'logic',
  'State machines': 'logic', 'Logic families': 'logic', 'Data converters': 'mixed', 'PLL and clocking': 'mixed',
  'Control systems': 'mcu', 'Motors': 'motors', 'LED drivers': 'displays', 'Hobby circuits': 'timing' });
CATEGORY_ORDER.push('Discrete switching regulators', 'Gate-level logic', 'Discrete data converters', 'Transformers', 'Vendor-chip regulators');
Object.assign(FAMILY, { 'Discrete switching regulators': 'power', 'Gate-level logic': 'logic', 'Discrete data converters': 'mixed', 'Transformers': 'power', 'Vendor-chip regulators': 'power' });
const all = [];
let genErrors = 0;
const define = (meta, fn) => {
  const ac = meta.ac || AC[meta.slug];
  if (ac && !meta.sim.ac) meta.sim = { ...meta.sim, ac: { source: ac[0], fStart: ac[1], fStop: ac[2], ppd: 20 } };
  const c = new Circuit(meta);
  try { fn(c); all.push(c); } catch (e) { console.log(`${meta.slug}: BUILD ERROR: ${e.message.replace(/^.*?: layout: /, 'layout: ')}`); genErrors++; }
};
// a module without a default export is a standalone generator (examples/_src/tps54202-buck-adjustable.mjs): it writes its
// own file only when run itself, and that file is kept as it is (it may have been redrawn since). Its `example` export
// gives the index entry.
const standalone = [];
for (const f of readdirSync(src).filter(n => n.endsWith('.mjs') && !n.startsWith('_')).sort()) {
  const mod = await import(pathToFileURL(join(src, f)).href);
  if (typeof mod.default === 'function') mod.default(define);
  else if (mod.example?.file) standalone.push({ ...mod.example, text: readFileSync(join(root, 'examples', mod.example.file), 'utf8') });
  else { console.log(`${f}: BUILD ERROR: no default export and no \`example\` export`); genErrors++; }
}
// the committed examples: every one the generators do not write (no generator, a standalone one, a layout that fails
// now) keeps its file and its index entry, and so do the files beside them (*.verify.json). The generated folders used
// to be wiped first, which deleted those (examples/protection/fuse-families.bsc, 9 verify sidecars).
const committed = (() => {
  try { return JSON.parse(readFileSync(join(root, 'examples/index.json'), 'utf8')); } catch { return []; }
})();
const generatedDirs = new Set(CATEGORY_ORDER.map(slugify));
const index = [];
const failed = new Set();
let bad = 0;
const slugs = new Set();
for (const c of all) {
  const m = c.meta;
  if (!CATEGORY_ORDER.includes(m.category)) throw new Error(`${m.slug}: unknown category ${m.category}`);
  if (slugs.has(m.slug)) throw new Error(`duplicate slug ${m.slug}`);
  slugs.add(m.slug);
  // a layout that fails is that example's error, not the end of the build (as a BUILD ERROR in define above)
  let doc;
  try { doc = c.build(); } catch (e) {
    // the committed file stays (with its index entry, below)
    console.log(`${m.slug}: LAYOUT ERROR: ${e.message.replace(/^.*?: /, '')}${committed.some(x => x.slug === m.slug) ? ' (kept the committed file)' : ''}`);
    bad++;
    slugs.delete(m.slug);
    failed.add(m.slug);
    continue;
  }
  const r = checkCircuit(doc);
  r.errors.push(...(c.throughPins || []));
  // net-driven layouts (examples/_src/3x-*.mjs) must never short two named nets together
  if (m.lay) r.errors.push(...r.warnings.filter(w => /shorted together/.test(w)));
  for (const e of r.errors) console.log(`${m.slug}: error: ${e}`);
  if (r.errors.length) bad++;
  const dir = slugify(m.category);
  mkdirSync(join(root, 'examples', dir), { recursive: true });
  const file = `${dir}/${m.slug}.bsc`;
  writeFileSync(join(root, 'examples', file), dumpBsc(doc));
  index.push({ category: m.category, family: FAMILY[m.category], slug: m.slug, name: m.name, description: m.description, ...(m.tags ? { tags: m.tags } : {}), file });
}
for (const e of standalone) {
  const r = checkCircuit(JSON.parse(e.text));
  for (const x of r.errors) console.log(`${e.slug}: error: ${x}`);
  if (r.errors.length) bad++;
  if (slugs.has(e.slug)) throw new Error(`duplicate slug ${e.slug}`);
  slugs.add(e.slug);
  index.push({ category: e.category, family: FAMILY[e.category], slug: e.slug, name: e.name, description: e.description, ...(e.tags ? { tags: e.tags } : {}), file: e.file });
}
for (const e of committed) {
  if (slugs.has(e.slug) || !existsSync(join(root, 'examples', e.file))) continue;
  slugs.add(e.slug);
  if (!failed.has(e.slug)) console.log(`${e.slug}: kept as committed (no generator writes it)`);
  index.push(e);
}
// by category, and within one in the committed order (new examples last)
const pos = new Map(committed.map((e, i) => [e.slug, i]));
index.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || (pos.get(a.slug) ?? Infinity) - (pos.get(b.slug) ?? Infinity));
writeFileSync(join(root, 'examples/index.json'), JSON.stringify(index, null, 2) + '\n');
// mirror for the UI (served as /examples/...)
const ui = join(root, 'ui/public/examples');
if (existsSync(ui)) rmSync(ui, { recursive: true, force: true });
mkdirSync(ui, { recursive: true });
for (const n of readdirSync(join(root, 'examples'))) {
  if (n.startsWith('_') || n.endsWith('.mjs') || (!n.includes('.') && !generatedDirs.has(n))) continue;
  // the verify sidecars (*.verify.json) are not served
  cpSync(join(root, 'examples', n), join(ui, n), { recursive: true, filter: f => !f.endsWith('.verify.json') });
}
// net names -> pin points for the layout-generated circuits (tools/validate-examples/behave.mjs reads unlabelled nets from it)
{
  const nm = {}, rs = {};
  for (const c of all) { if (c.netPins) nm[c.meta.slug] = c.netPins; if (c.routeStats) rs[c.meta.slug] = c.routeStats; }
  mkdirSync(join(root, 'target'), { recursive: true });
  writeFileSync(join(root, 'target/netmap.json'), JSON.stringify(nm));
  writeFileSync(join(root, 'target/route-stats.json'), JSON.stringify(rs, null, 1));
}
const counts = {};
for (const e of index) counts[e.category] = (counts[e.category] || 0) + 1;
console.log(`${index.length} examples (${bad} with errors):`, counts);
process.exit(bad || genErrors ? 1 : 0);
