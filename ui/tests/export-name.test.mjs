// UX-11: the export dialogs suggested "untitled_2.svg" for a circuit saved as save-test.bsc: the circuit's inner name is not
// the file's name. The suggestion is the open file's own name; a circuit that was never saved keeps its own name.
// Run: node --test ui/tests/export-name.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const C = await vite.ssrLoadModule('/src/state/circuit.ts');
const BS = String.fromCharCode(92);
const doc = name => ({ bsc: 1, name, parts: [], wires: [], labels: [], probes: [] });

test('a saved circuit suggests its file name, not its inner name', () => {
  C.openDoc(doc('untitled 2'), 'C:' + BS + 'work' + BS + 'Save-Test.bsc');
  assert.equal(C.exportBase(), 'Save-Test');
  C.openDoc(doc('untitled 2'), '/home/a/save-test.bsc');
  assert.equal(C.exportBase(), 'save-test');
  C.openDoc(doc('x'), 'My circuit v2.bsc');
  assert.equal(C.exportBase(), 'My circuit v2');
});
test('a circuit that was never saved keeps its own name, made safe', () => {
  C.openDoc(doc('Isolated grounds: transformer'), null);
  assert.equal(C.exportBase(), 'isolated_grounds_transformer');
  C.openDoc(doc(''), null);
  assert.equal(C.exportBase(), 'circuit');
});
test('the four export dialogs use it', () => {
  const read = f => fs.readFileSync(path.join(here, '..', f), 'utf8');
  assert.match(read('src/panels/export/ExportImage.tsx'), /C\.exportBase\(\)/);
  assert.match(read('src/panels/report/report.ts'), /C\.exportBase\(d\) \+ '-report\.html'/);
  assert.match(read('src/share/share.ts'), /C\.exportBase\(doc\) \+ '\.html'/);
  assert.match(read('src/panels/share/ShareDialog.tsx'), /C\.exportBase\(info\?\.doc\) \+ '\.bsc'/);
});
