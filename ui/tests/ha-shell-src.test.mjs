// Hunt HA: Edit > Mirror is enabled for the part being placed (Ctrl+E mirrors the ghost, adapters.mirror does it), like Rotate;
// the Empty sheet hint reads the keys from the command registry. Behaviour: tools/qa/ha-editor-keys.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const core = fs.readFileSync(new URL('../src/shell/coreCommands.ts', import.meta.url), 'utf8');
const slot = fs.readFileSync(new URL('../src/shell/CanvasSlot.tsx', import.meta.url), 'utf8');
test('Mirror is enabled while a part is being placed', () => {
  const line = core.split('\n').find(l => l.includes("id: 'edit.mirror'"));
  assert.match(line, /enabled: \(\) => hasSel\(\) \|\| C\.tool\.value\.kind === 'place'/);
});
test('the Empty sheet hint does not type its keys', () => {
  assert.ok(!/<kbd>R<\/kbd>|<kbd>W<\/kbd>|<kbd>E<\/kbd>/.test(slot));
  assert.match(slot, /hotkeyOf\('tool\.wire'\)/);
});
