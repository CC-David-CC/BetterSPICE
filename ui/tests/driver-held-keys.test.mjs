// A new default hotkey must not be one a graphics driver holds as a global hotkey: Windows gives such a key to the
// driver and the window never sees it (src-tauri/src/hotkeys.rs, heldKeys.ts). On the owner's PC the probe reports these
// as held (AMD Radeon Software): Ctrl+Shift+C E G I J M S U X and Ctrl+Alt+G L. The 0.9.0 Bypass key Ctrl+Shift+X was one
// of them and did nothing in the real app (0.9.0 hunt HU3). Run: node --test ui/tests/driver-held-keys.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const HELD = new Set(['Ctrl+Shift+C', 'Ctrl+Shift+E', 'Ctrl+Shift+G', 'Ctrl+Shift+I', 'Ctrl+Shift+J', 'Ctrl+Shift+M', 'Ctrl+Shift+S', 'Ctrl+Shift+U', 'Ctrl+Shift+X', 'Ctrl+Alt+G', 'Ctrl+Alt+L']);
// keys shipped before the probe was built that already carry the held-keys notice (heldKeys.ts tells the user)
const KNOWN = new Set(['Ctrl+Shift+C', 'Ctrl+Shift+G', 'Ctrl+Shift+M', 'Ctrl+Shift+S', 'Ctrl+Alt+L']);

test('no command added since the held-key probe takes a key a graphics driver holds', () => {
  const src = readFileSync(new URL('../src/shell/coreCommands.ts', import.meta.url), 'utf8');
  const keys = [...src.matchAll(/hotkey: '([^']+)'/g)].map(m => m[1]);
  assert.ok(keys.includes('Ctrl+Shift+D'), 'Bypass part has its key');
  const bad = keys.filter(k => HELD.has(k) && !KNOWN.has(k));
  assert.deepEqual(bad, []);
});
