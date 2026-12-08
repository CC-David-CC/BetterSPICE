// Hunt HA: Edit > Mirror is enabled for the part being placed (Ctrl+E mirrors the ghost, adapters.mirror does it), like
// Rotate; the Empty sheet hint reads the keys from the command registry, so a rebound key shows as the user has it.
//
// Behaviour test (item 3.7): the old test read `ui/src/shell/coreCommands.ts` and `ui/src/shell/CanvasSlot.tsx` as text
// and regexed the `enabled:` expression and the `hotkeyOf('tool.wire')` call. Here the real command table
// (command-table.mjs) and the real hook-free CanvasSlot component run: `edit.mirror.enabled()` is asked with no
// selection, while a part is being placed and with a selection, its `run` is run and the ghost's mirror flag is read,
// and `CanvasSlot()` is rendered before and after rebinding two keys.
// Run: node --test ui/tests/ha-shell-src.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCommandTable, nodesOf, textOf } from './command-table.mjs';

const { K, load, close } = await loadCommandTable();
after(close);
const C = await load('/src/state/circuit.ts');
const CS = await load('/src/shell/CanvasSlot.tsx');

/** the `<kbd>` contents of the Empty sheet hint, as the user would read them */
const hintKeys = () => nodesOf(CS.CanvasSlot(), 'kbd').map(k => textOf(k).join(''));

test('Mirror is enabled while a part is being placed, and running it mirrors that part', () => {
  const mirror = K.getCommand('edit.mirror');
  assert.ok(mirror, 'edit.mirror is registered');

  // nothing selected, select tool: off, and running it does nothing
  C.selection.value = [];
  C.tool.value = { kind: 'select' };
  assert.equal(mirror.enabled(), false);
  assert.equal(K.runCommand('edit.mirror'), false);

  // a part is being placed: on, and its run flips the ghost (adapters.mirror), the HA behaviour
  C.tool.value = { kind: 'place', type: 'res', rot: 0, mirror: false };
  assert.equal(mirror.enabled(), true);
  assert.equal(K.runCommand('edit.mirror'), true, 'Edit > Mirror runs while placing');
  assert.equal(C.tool.peek().mirror, true, 'the part being placed is mirrored');

  // a selection turns it on too (the Edit menu row, then)
  C.tool.value = { kind: 'select' };
  C.selection.value = ['R1'];
  assert.equal(mirror.enabled(), true);
  C.selection.value = [];
});

test('the Empty sheet hint takes its keys from the registry, rebinding included', () => {
  C.tool.value = { kind: 'select' };
  C.selection.value = [];
  C.newDoc(); // a blank sheet: the hint shows
  assert.equal(C.doc.value.parts.length, 0);
  assert.deepEqual(K.keyOverrides.value, {});

  const shipped = hintKeys();
  // the part keys and the wire key as the command table ships them (CanvasSlot maps hotkeyOf over these ids)
  for (const k of ['R', 'C', 'L', 'V', 'G', 'W']) assert.ok(shipped.includes(k), `the hint shows ${k}`);
  assert.ok(shipped.some(k => k === 'Ctrl') && shipped.includes('K'), 'the palette hint is shown');

  // the user's own keys: the hint follows the registry instead of typing the shipped ones
  K.setBinding('tool.wire', 'Ctrl+Alt+W');
  K.setBinding('place.res', 'Ctrl+Alt+R');
  const rebound = hintKeys();
  assert.ok(rebound.includes('Ctrl+Alt+W'), 'the wire hint shows the key the user gave it');
  assert.ok(rebound.includes('Ctrl+Alt+R'), 'the resistor hint shows the key the user gave it');
  assert.equal(rebound.includes('W'), false, 'the typed shipped wire key is gone');
  assert.equal(rebound.includes('R'), false, 'the typed shipped resistor key is gone');
  K.resetAllBindings();
});
