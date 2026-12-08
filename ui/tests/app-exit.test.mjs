// File > Quit and Help > Open log folder exist (UX-8), Quit words its unsaved-work question like the window's own close
// prompt, and in a browser tab both are off with a reason.
//
// Behaviour test (item 3.7): the old test read `coreCommands.ts`, `appExit.ts`, `desktop.rs` and `lib.rs` as text. Here
// the real command table (command-table.mjs) is read, `file.quit.run()` and `help.logFolder.run()` are run against a
// stand-in Tauri bridge that records the commands, and the unsaved-work question is the real `unsavedMessage()`.
// src-tauri cannot run from node, so the Rust wording/close-path half stays a text check with the reason below.
// Run: node --test ui/tests/app-exit.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadCommandTable } from './command-table.mjs';

const { K, load, close } = await loadCommandTable();
after(close);

/** the bridge the UI sees inside the desktop window: records every command it is asked to run */
function desktopBridge(calls) {
  return {
    invoke: async (cmd, args) => { calls.push({ cmd, args }); return null; },
    transformCallback: () => 1, unregisterCallback: () => {}, convertFileSrc: p => p,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  };
}

const waitFor = async (fn, what) => {
  for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 10)); }
  assert.fail(`nothing happened: ${what}`);
};

test('the File menu has Quit and the Help menu has Open log folder, both only in the window', () => {
  const quit = K.getCommand('file.quit'), log = K.getCommand('help.logFolder');
  assert.ok(quit && log, 'both commands are registered');
  assert.equal(quit.menuPath, 'File/Quit');
  assert.equal(log.menuPath, 'Help/Open log folder');
  // a browser tab: both are off and say why
  assert.equal(quit.enabled(), false);
  assert.equal(log.enabled(), false);
  assert.match(quit.disabledHint, /browser tab/, 'Quit says how to leave a tab');
  assert.match(log.disabledHint, /browser tab/, 'Open log folder says where the log is in a tab');
  // the desktop window: both are on
  globalThis.window.__TAURI_INTERNALS__ = desktopBridge([]);
  try {
    assert.equal(quit.enabled(), true);
    assert.equal(log.enabled(), true);
  } finally { delete globalThis.window.__TAURI_INTERNALS__; }
});

test('Quit takes the window close path: the backend is asked to close, so the unsaved-work prompt runs', async () => {
  const calls = [];
  globalThis.window.__TAURI_INTERNALS__ = desktopBridge(calls);
  try {
    const appExit = await load('/src/shell/appExit.ts');
    // the close path: `quit_app` raises CloseRequested in src-tauri, whose handler asks about unsaved work. The UI must not
    // show its own dialog and must not use close_now (which skips the prompt) when the backend has the command.
    await appExit.quitApp();
    assert.deepEqual(calls.map(c => c.cmd), ['quit_app'], 'quit_app only: no dialog of its own, no close_now');

    // and the registered command's run is what takes that path (the menu row and its entry in the palette)
    calls.length = 0;
    assert.equal(K.runCommand('file.quit'), true);
    await waitFor(() => calls.length > 0, 'File > Quit reached the backend');
    assert.deepEqual(calls.map(c => c.cmd), ['quit_app']);

    // Open log folder is the backend's own command (it opens the folder that holds the log)
    calls.length = 0;
    assert.equal(K.runCommand('help.logFolder'), true);
    await waitFor(() => calls.length > 0, 'Help > Open log folder reached the backend');
    assert.deepEqual(calls.map(c => c.cmd), ['open_log_folder']);
  } finally { delete globalThis.window.__TAURI_INTERNALS__; }
});

test('the unsaved-work question matches the window close prompt', async () => {
  const { unsavedMessage } = await load('/src/shell/unsaved.ts');
  assert.equal(unsavedMessage([]), 'The circuit has unsaved changes.\n\nSave before closing BetterSPICE?');
  assert.equal(unsavedMessage(['a.bsc']), 'a.bsc has unsaved changes.\n\nSave before closing BetterSPICE?');
  assert.equal(unsavedMessage(['a', 'b']), '2 circuits have unsaved changes: a, b.\n\nSave before closing BetterSPICE?');

  // KEEP, cross-language: the same words and the close path live in Rust (src-tauri/src/desktop.rs close_prompt /
  // quit_app), which node cannot run; src-tauri's own tests cover close_prompt's behaviour (tests.rs
  // close_asks_only_with_unsaved_work), and this checks the two sides still word it the same and that quit_app closes the
  // window the normal way (w.close() raises CloseRequested; close_now's `closing` bypass skips the prompt).
  const rust = fs.readFileSync(new URL('../../src-tauri/src/desktop.rs', import.meta.url), 'utf8');
  for (const w of ['The circuit has unsaved changes.', 'has unsaved changes', 'circuits have unsaved changes', 'Save before closing BetterSPICE?']) assert.ok(rust.includes(w), w);
  const q = rust.slice(rust.indexOf('pub fn quit_app'), rust.indexOf('pub fn open_log_folder'));
  assert.ok(q.includes('w.close()') && !q.includes('closing'), 'quit_app closes the normal way, not close_now');
  const lib = fs.readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  for (const c of ['desktop::quit_app', 'desktop::open_log_folder']) assert.ok(lib.includes(c), `${c} is registered`);
});
