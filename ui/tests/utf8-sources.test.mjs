// Every UI source file is valid UTF-8. An edit script once wrote two en dashes of WaveView.tsx as the single
// Windows-1252 byte 0x96: tsc and the tests passed, but the production build (rolldown) refused the file, so the app
// could not be built.
// Run: node --test ui/tests/utf8-sources.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'pkg') yield* files(p); }
    else if (/\.(ts|tsx|css|mjs|js|json|html)$/.test(e.name)) yield p;
  }
}

test('every file under ui/src decodes as UTF-8', () => {
  const dec = new TextDecoder('utf-8', { fatal: true });
  const bad = [];
  let n = 0;
  for (const f of files(src)) {
    n++;
    try { dec.decode(readFileSync(f)); } catch { bad.push(path.relative(src, f)); }
  }
  assert.ok(n > 100, `found ${n} files`);
  assert.deepEqual(bad, []);
});
