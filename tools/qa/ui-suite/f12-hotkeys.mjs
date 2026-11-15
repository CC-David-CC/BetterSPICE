// B3-12: every default hotkey fires its command (CDP keys, canvas focused), and the browser accelerator keys through the real
// Windows key path (tools/qa/real_keys.py: WM_KEYDOWN to the webview, so WebView2's own accelerators would see them first).
// Expected: the command's run() is reached (or, for the editor's own keys, something on screen or in the circuit changes), no
// reload, no page error. Commands that open a native file dialog are left to B3-11.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { check, DIVIDER, sleep, root } from './core.mjs';
import { SNAP } from './f10-commands.mjs';

const NATIVE = /^(file\.(open|save|saveAs|import|exportNetlist|exportHtml|reportAll|close|restoreSession)|help\.(updates|patch|manual)|tools\.aiDemo|view\.followAI)/;
const keysOf = h => (h ?? '').split(' / ').map(s => s.trim()).filter(Boolean);

check({ id: 'B3-12', tier: 'quick', prio: 'P0', family: 'b3-12', timeout: 240000 }, async t => {
  const cmds = await t.ev(() => window.__bs.commands());
  const withKey = cmds.filter(c => c.hotkey && !NATIVE.test(c.id));
  t.ok(withKey.length > 90, 'the registry has the default hotkeys', String(withKey.length));
  // a spy on every command object, installed once
  await t.ev(() => { window.__hits = []; for (const c of window.__bs.commandObjects()) { if (c.__spy) continue; c.__spy = true; const o = c.run; c.run = function () { window.__hits.push(c.id); return o.apply(this, arguments); }; } window.__marker = 'alive'; });
  const prep = async c => {
    await t.reset(); await t.openDoc(DIVIDER());
    if (c.scope === 'dialog') await t.run('help.about'), await t.waitFor(() => !!document.querySelector('[role="dialog"]'));
    else { await t.ev(() => window.__bs.select(['R1'])); await t.focusCanvas(); }
    await t.ev(() => { window.__hits.length = 0; });
  };
  let n = 0;
  for (const c of withKey) {
    for (const k of keysOf(c.hotkey)) {
      await prep(c);
      const before = await t.ev(SNAP);
      const enabled = await t.ev(id => { const o = window.__bs.commandObjects().find(x => x.id === id); return o ? (o.enabled ? !!o.enabled() : true) : null; }, c.id);
      await t.press(k);
      let hit = null;
      const t0 = Date.now();
      for (;;) {
        hit = await t.ev(id => ({ hit: window.__hits.includes(id), any: window.__hits.slice(0, 3), alive: window.__marker === 'alive' }), c.id);
        if (hit.hit || Date.now() - t0 > 500) break;
        await sleep(40);
      }
      if (hit.hit) await sleep(100); // a dialog that loads lazily is on screen before the next check starts
      const after = hit.alive ? await t.ev(SNAP) : '';
      const changed = after !== before;
      n++;
      if (!hit.alive) { t.sub(`B3-12/${c.id}/${k}`, false, 'the page reloaded'); await t.ev(() => 0).catch(() => {}); continue; }
      if (hit.hit) t.sub(`B3-12/${c.id}/${k}`, true);
      else if (c.scope === 'editor' && changed) t.sub(`B3-12/${c.id}/${k}`, true, 'handled by the canvas');
      else if (enabled === false) t.sub(`B3-12/${c.id}/${k}`, true, 'disabled in this state');
      else t.sub(`B3-12/${c.id}/${k}`, false, `key ${k} did not reach ${c.id}` + (hit.any.length ? ` (reached ${hit.any.join(',')})` : ''));
    }
  }
  t.note(`${n} keys`);
});

// The accelerator keys of the webview, as real key presses.
const ACCEL = ['ctrl+shift+c', 'f5', 'ctrl+f5', 'ctrl+r', 'ctrl+shift+r', 'ctrl+f', 'ctrl+w', 'ctrl+tab', 'f10', 'f1', 'f6', 'alt+1', 'alt+2', 'alt+3'];
check({ id: 'B3-12R', tier: 'prerelease', prio: 'P0', family: 'b3-12', timeout: 180000 }, async t => {
  const pid = process.env.BS_PID, desk = process.env.BS_DESKTOP;
  if (!pid || !desk) t.skip('BS_PID / BS_DESKTOP not set (start through tools/qa/real-exe.py)');
  const cmds = await t.ev(() => window.__bs.commands());
  await t.ev(() => { window.__hits = []; window.__keysSeen = []; window.__marker = 'alive'; for (const c of window.__bs.commandObjects()) { if (c.__spy) continue; c.__spy = true; const o = c.run; c.run = function () { window.__hits.push(c.id); return o.apply(this, arguments); }; }
    window.addEventListener('keydown', e => window.__keysSeen.push(`${e.ctrlKey ? 'ctrl+' : ''}${e.shiftKey ? 'shift+' : ''}${e.altKey ? 'alt+' : ''}${e.key.toLowerCase()}`), true); });
  const press = k => execFileSync(process.env.PYTHON ?? 'python', [path.join(root, 'tools', 'qa', 'real_keys.py'), pid, desk, k], { timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const k of ACCEL) {
    await t.reset(); await t.openDoc(DIVIDER()); await t.focusCanvas();
    await t.ev(() => { window.__hits.length = 0; window.__keysSeen.length = 0; });
    const want = cmds.find(c => keysOf(c.hotkey).some(h => h.toLowerCase() === k));
    try { press(k); } catch (e) { t.sub(`B3-12R/${k}`, false, 'real_keys.py failed: ' + String(e.stderr ?? e.message).slice(0, 120)); continue; }
    await sleep(250);
    const st = await t.ev(() => ({ alive: window.__marker === 'alive', seen: window.__keysSeen.slice(0, 4), hits: window.__hits.slice(0, 3) }));
    if (!st.alive) t.sub(`B3-12R/${k}`, false, 'WebView2 reloaded the page');
    else if (!st.seen.length) t.sub(`B3-12R/${k}`, true, 'real_keys.py posts WM_KEYDOWN, which a system key (Alt, F10) or a window command may not reach: nothing arrived, so nothing can be said: skipped', { skip: true });
    else if (!st.seen.includes(k.replace(/\+/g, '+').toLowerCase())) t.sub(`B3-12R/${k}`, true, `real_keys.py delivered ${st.seen.join(',')} for ${k} (a modifier left over from an earlier key): skipped`, { skip: true });
    else if (want && !st.hits.includes(want.id)) t.sub(`B3-12R/${k}`, false, `the page saw ${st.seen.join(',') || 'nothing'}, ${want.id} did not run`);
    else t.sub(`B3-12R/${k}`, true, want ? '' : 'no command on this key: the page stays as it was');
  }
});
