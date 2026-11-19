// Where the docs list the themes they list all of them, in the order Ctrl+Shift+L steps (UX-1: README and What's new said four and
// left Slate out). Run: node --test ui/tests/docs-themes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
const ids = [...read('ui/src/state/ui.ts').matchAll(/\{ id: '(\w+)', label: '(\w+)', base: '(?:dark|light)'/g)].map(m => m[2]);

test('the app has five themes, Slate among them', () => { assert.deepEqual(ids, ['Dark', 'Graphite', 'Slate', 'Gray', 'Light']); });
for (const f of ['README.md', 'ui/src/shell/whatsnew.ts', 'docs/USER_GUIDE.md', 'docs/HOTKEYS.md', 'tools/manual/content/part1.mjs']) {
  test(`${f}: every mention of Graphite also names Slate, and none says "all four" or "four themes"`, () => {
    let t = read(f);
    // What's new keeps each released version's notes as they shipped (0.8.2 had four themes): only the newest entry counts
    if (f.endsWith('whatsnew.ts')) { const a = t.indexOf("version: '"), b = t.indexOf("version: '", a + 1); t = t.slice(a, b > a ? b : undefined); }
    for (const line of t.split('\n')) {
      if (/Graphite/.test(line) && /theme/i.test(line)) assert.ok(/Slate/.test(line), `${f}: ${line.slice(0, 160)}`);
      assert.ok(!/four themes|steps through all four|two new themes between Dark and Light/.test(line), `${f}: ${line.slice(0, 160)}`);
    }
  });
}
