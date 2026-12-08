// Pin-role placement rules shared with `bspice mcp` (ui/src/panels/library/placement.json, crates/bs-cli/src/placement.rs).
// The golden cases in the JSON are checked here against the TypeScript and in Rust against placement.rs. Run: node --test ui/tests/placement.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rolePinmap, icPinout } from '../src/panels/library/pinroles.ts';

const p = JSON.parse(fs.readFileSync(new URL('../src/panels/library/placement.json', import.meta.url), 'utf8'));

test('role pin maps match the golden cases', () => {
  assert.ok(p.roleCases.length > 10);
  for (const c of p.roleCases) assert.deepEqual(rolePinmap(c.type, c.variant ?? undefined, c.pins), c.pinmap, JSON.stringify(c));
});
test('IC box pinouts match the golden cases', () => {
  for (const c of p.pinoutCases) assert.equal(icPinout(c.pins, c.res), c.pinout, JSON.stringify(c.pins));
});
