// The notes on the example sheets: a size in grid units. Size 12 (a pixel size by mistake) made a note about 500 grid
// squares wide, so the sheet opened zoomed out until the parts vanished and only their labels stayed, floating.
// Run: node --test ui/tests/examples-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../examples');
const files = fs.readdirSync(root, { recursive: true }).map(String).filter(f => f.endsWith('.bsc'));

test('every note on an example sheet has a sensible size', () => {
  const bad = [];
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
    for (const g of d.graphics || []) if (g.kind === 'text' && typeof g.size === 'number' && g.size > 2) bad.push(`${f}: size ${g.size}`);
  }
  assert.ok(files.length > 500);
  assert.deepEqual(bad, []);
});

const docsOf = d => [d, ...(d.sheets || []).flatMap(s => (s.doc ? docsOf(s.doc) : []))];

test('explanatory notes follow the app default size and stay short', () => {
  const bad = [];
  for (const f of files) {
    for (const d of docsOf(JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')))) {
      for (const g of d.graphics || []) {
        if (g.kind !== 'text') continue;
        if (g.explain && 'size' in g) bad.push(`${f}: an explanatory note has its own size`);
        if (g.size === 0.5 && !f.includes('tps54202-buck-adjustable')) bad.push(`${f}: a note still at the old size 0.5`);
        if (!g.explain) continue;
        const lines = String(g.text).split('\n');
        if (lines.length > 22) bad.push(`${f}: ${lines.length} lines in one note`);
        for (const l of lines) if (l.length > 90) bad.push(`${f}: line over 90 characters: ${l}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
