// Bug hunt HX3 round 2: the file types File > Import offers, a dropped file and the importer accept are the same list,
// and it holds .eprj2: an EasyEDA Pro V3 local project (SQLite, read by the .eprj reader) could not be picked in the
// Import dialog (desktop filter, browser accept list) or dropped, though the importer reads it.
// Run: node --test ui/tests/import-exts-hx3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const accept = (p, name) => new Set(new RegExp(`${name} = '([^']+)'`).exec(read(p))[1].split(',').map(x => x.slice(1)));
const rust = new Set(/IMPORT_EXTS: \[&str; \d+\] = \[([^\]]+)\]/.exec(read('crates/bs-import/src/lib.rs'))[1].split(',').map(x => x.trim().replace(/"/g, '')));
const drop = read('ui/src/shell/dropFiles.ts');

test('the importer, the Import dialog (desktop and browser) and a drop take the same file types', () => {
  const ui1 = accept('ui/src/import/index.ts', 'IMPORT_ACCEPT'), ui2 = accept('ui/src/panels/import/importer.ts', 'IMPORT_ACCEPT');
  assert.deepEqual([...ui1].sort(), [...rust].sort());
  assert.deepEqual([...ui2].sort(), [...rust].sort());
  const re = new RegExp(/const IMPORTS = \/(.*)\/i;/.exec(drop)[1], 'i');
  for (const e of rust) assert.ok(re.test('x.' + e), `a dropped .${e} is not imported`);
});

test('an EasyEDA Pro V3 local project (.eprj2) is offered', () => {
  assert.ok(rust.has('eprj2'));
});
