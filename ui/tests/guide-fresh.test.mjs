// The in-app guide (ui/public/guide/guide.json) is written from the manual sources (tools/manual/content). It must be
// what those sources write now, or the guide and the PDF say different things. When this fails after a manual edit:
//   BS_GUIDE_ONLY=1 node tools/manual/build.mjs     (and commit ui/public/guide)
// Run: node --test ui/tests/guide-fresh.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('ui/public/guide/guide.json is what the manual sources write now', () => {
  const r = spawnSync('node', ['tools/manual/build.mjs'], { cwd: root, env: { ...process.env, BS_GUIDE_CHECK: '1' }, encoding: 'utf8', timeout: 240000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' | '));
});
