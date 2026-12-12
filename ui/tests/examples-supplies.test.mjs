// Every example draws its op-amps and comparators with V+ on top and V- below, as the symbol shows them: a mirrored
// symbol puts VCC at the bottom (the Sallen-Key low-pass did). The rule is supplyFlips in
// tools/validate-examples/lib/check.mjs, which the example build and validate.mjs also apply.
// Run: node --test ui/tests/examples-supplies.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { supplyFlips } = await import(pathToFileURL(path.join(root, 'tools/validate-examples/lib/check.mjs')).href);

function walk(dir, out = []) {
  for (const n of fs.readdirSync(dir)) {
    if (n.startsWith('_')) continue;
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (n.endsWith('.bsc')) out.push(p);
  }
  return out;
}

// the top sheet and every sub-sheet ({ name, doc } entries of `sheets`, nested)
const docs = d => [d, ...(Array.isArray(d.sheets) ? d.sheets.flatMap(s => s.doc ? docs(s.doc) : []) : [])];

test('no example draws V+ below V-', () => {
  const bad = [];
  let seen = 0;
  for (const dir of ['examples', 'ui/public/examples']) {
    for (const f of walk(path.join(root, dir))) {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const c of docs(d)) {
        seen += (c.parts ?? []).filter(p => p.type === 'opamp' || p.type === 'comparator').length;
        for (const m of supplyFlips(c)) bad.push(`${path.relative(root, f).split(path.sep).join('/')}: ${m}`);
      }
    }
  }
  assert.ok(seen > 100, `op-amps and comparators seen: ${seen}`);
  assert.deepEqual(bad, []);
});

test('the rule finds a mirrored op-amp and passes the plain and rotated ones', () => {
  const op = pins => ({ parts: [{ id: 'U1', type: 'opamp', variant: '5pin', pins }] });
  assert.equal(supplyFlips(op([[20, 8], [20, 6], [26, 7], [23, 5], [23, 9]])).length, 0);
  assert.equal(supplyFlips(op([[20, 6], [20, 8], [26, 7], [23, 9], [23, 5]])).length, 1);
  assert.equal(supplyFlips(op([[22, 4], [24, 4], [23, 10], [21, 7], [25, 7]])).length, 0, 'turned a quarter: no up or down');
  assert.equal(supplyFlips({ parts: [{ id: 'U2', type: 'comparator', pins: [[10, 8], [10, 10], [16, 9], [13, 11], [13, 7]] }] }).length, 1);
});
