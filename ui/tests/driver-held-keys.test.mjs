// A new default hotkey must not be one a graphics driver holds as a global hotkey: Windows gives such a key to the
// driver and the window never sees it (src-tauri/src/hotkeys.rs, ui/src/shell/heldKeys.ts). On the owner's PC the probe
// reports these as held (AMD Radeon Software): Ctrl+Shift+C E G I J M S U X and Ctrl+Alt+G L. The 0.9.0 Bypass key
// Ctrl+Shift+X was one of them and did nothing in the real app (0.9.0 hunt HU3).
//
// Behaviour test (item 3.7): the old test read `ui/src/shell/coreCommands.ts` as text and regexed `hotkey: '...'`; it
// could not see a key built from an expression (`'Ctrl+Shift+' + 'X'`) and it only saw coreCommands' own literals, not
// the commands other modules register (Calculators). This test opens the real command registry (command-table.mjs fills
// it through registerCoreCommands) and reads every default key in force.
// Run: node --test ui/tests/driver-held-keys.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCommandTable } from './command-table.mjs';

const { K, close } = await loadCommandTable();
after(close);

const HELD = new Set(['Ctrl+Shift+C', 'Ctrl+Shift+E', 'Ctrl+Shift+G', 'Ctrl+Shift+I', 'Ctrl+Shift+J', 'Ctrl+Shift+M', 'Ctrl+Shift+S', 'Ctrl+Shift+U', 'Ctrl+Shift+X', 'Ctrl+Alt+G', 'Ctrl+Alt+L']);
// keys shipped before the probe was built that already carry the held-keys notice (heldKeys.ts tells the user)
const KNOWN = new Set(['Ctrl+Shift+C', 'Ctrl+Shift+G', 'Ctrl+Shift+M', 'Ctrl+Shift+S', 'Ctrl+Alt+L']);

/** the keys of one binding ("Ctrl+Y / Ctrl+Shift+Z" answers to two) */
const keysOf = h => (h ?? '').split(' / ').map(s => s.trim()).filter(Boolean);

test('no shipped default hotkey is one a graphics driver holds, except the ones with the held-keys notice', t => {
  // a fresh viewer: nothing was rebound, so the defaults are the keys in force
  assert.deepEqual(K.keyOverrides.value, {});
  const cmds = K.allCommands();
  const keys = cmds.flatMap(c => keysOf(c.defaultHotkey));
  t.diagnostic(`${cmds.length} registered commands, ${keys.length} default keys`);

  // the shipped key of the 0.9.0 Bypass fix: the old test's canary for "the command table is really here"
  assert.equal(K.getCommand('part.bypass').defaultHotkey, 'Ctrl+Shift+D', 'Bypass part has its key');
  // a command registered by another module is in the same registry (the old regex over coreCommands.ts could not see it)
  assert.equal(K.getCommand('tools.calc').defaultHotkey, 'Ctrl+Shift+C', 'Calculators has its key');

  const bad = keys.filter(k => HELD.has(k) && !KNOWN.has(k));
  assert.deepEqual(bad, [], 'a default key the graphics driver holds (the window never sees it)');
});
