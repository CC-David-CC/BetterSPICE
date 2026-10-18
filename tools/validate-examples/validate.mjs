#!/usr/bin/env node
// Validates every examples/**/*.bsc (except examples/_drafts and examples/_src) against
// docs/schema/bsc.schema.json and the DEVICES.md rules (pin counts, symbol geometry, connectivity, overlaps).
// Usage: node tools/validate-examples/validate.mjs [--warnings] [--bspice] [files...]
// Exit code 0 = no errors, 1 = errors.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validateSchema } from './lib/jsonschema.mjs';
import { checkCircuit } from './lib/check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const showWarn = args.includes('--warnings');
const runBspice = args.includes('--bspice');
const schema = JSON.parse(readFileSync(join(root, 'docs/schema/bsc.schema.json'), 'utf8'));

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n.startsWith('_')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (n.endsWith('.bsc')) out.push(p);
  }
  return out;
}

const files = args.filter(a => !a.startsWith('--'));
const list = files.length ? files : walk(join(root, 'examples'));
let nErr = 0, nWarn = 0, nBad = 0;
for (const f of list) {
  const rel = relative(root, f).split(sep).join('/');
  let doc;
  try { doc = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { console.log(`${rel}: error: not valid JSON: ${e.message}`); nErr++; nBad++; continue; }
  const errs = validateSchema(schema, doc).map(m => 'schema ' + m);
  const r = checkCircuit(doc);
  errs.push(...r.errors);
  for (const m of errs) console.log(`${rel}: error: ${m}`);
  if (showWarn) for (const m of r.warnings) console.log(`${rel}: warning: ${m}`);
  nErr += errs.length; nWarn += r.warnings.length; if (errs.length) nBad++;
}

// index.json consistency
const idxPath = join(root, 'examples/index.json');
if (!files.length && existsSync(idxPath)) {
  const idx = JSON.parse(readFileSync(idxPath, 'utf8'));
  const listed = new Set(idx.map(e => e.file));
  for (const e of idx) if (!existsSync(join(root, 'examples', e.file))) { console.log(`examples/index.json: error: ${e.file} does not exist`); nErr++; }
  for (const f of list) {
    const rel = relative(join(root, 'examples'), f).split(sep).join('/');
    if (!listed.has(rel)) { console.log(`examples/index.json: error: ${rel} is not listed`); nErr++; }
  }
}

if (runBspice) {
  for (const f of list) {
    const r = spawnSync('cargo', ['run', '-q', '-p', 'bs-cli', '--', 'validate', f], { cwd: root, encoding: 'utf8' });
    if (r.status !== 0) { console.log(`${relative(root, f)}: bspice validate: exit ${r.status}\n${(r.stdout || '') + (r.stderr || '')}`); nErr++; }
  }
}
console.log(`${list.length} circuits, ${nErr} errors in ${nBad} files, ${nWarn} warnings${showWarn ? '' : ' (show with --warnings)'}`);
process.exit(nErr ? 1 : 0);
