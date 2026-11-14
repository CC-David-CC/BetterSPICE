// Hotkeys through the real Windows key path of the desktop app (WebView2), not CDP: tools/qa/real_keys.py posts
// WM_KEYDOWN / WM_KEYUP to the webview's Chrome_RenderWidgetHostHWND with Ctrl / Shift held in its thread's key state.
// A browser accelerator key (Ctrl+Shift+C is DevTools' inspect element) is taken by WebView2 before the page sees it
// unless the app turns them off (src-tauri lib.rs, AreBrowserAcceleratorKeysEnabled).
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --port <debug port> -- node tools/qa/real-keys-exe.mjs [--shots DIR]
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { connect, sleep, root } from './real-exe-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : path.join(root, 'target', 'qa');
mkdirSync(shots, { recursive: true });
const PID = process.env.BS_PID, DESK = process.env.BS_DESKTOP;
if (!PID || !DESK) throw new Error('BS_PID / BS_DESKTOP not set: run this through tools/qa/real-exe.py');

// every key event the page gets, recorded before the app's own listeners (first capture listener on window)
const { page, ev } = await connect({ onNewDoc: () => {
  window.__keys = [];
  const rec = t => e => window.__keys.push({ t, key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, trusted: e.isTrusted });
  window.addEventListener('keydown', e => { rec('down')(e); if (window.__swallow) { e.preventDefault(); e.stopImmediatePropagation(); } setTimeout(() => { const k = window.__keys.findLast(x => x.t === 'down'); if (k) k.prevented = e.defaultPrevented; }, 0); }, true);
  window.addEventListener('keyup', rec('up'), true);
  for (const t of ['beforecopy', 'copy', 'beforecut', 'cut', 'paste']) document.addEventListener(t, e => {
    window.__keys.push({ t });
    // never let the owner's clipboard text into the page
    if (t === 'paste') e.preventDefault();
  }, true);
} });
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
await sleep(1500);

const press = async combo => {
  await ev(() => { window.__keys = []; });
  execFileSync('python', [path.join(root, 'tools/qa/real_keys.py'), PID, DESK, combo], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 20000 });
  await sleep(700);
  return ev(() => window.__keys);
};
const downOf = (keys, k) => keys.find(x => x.t === 'down' && x.key.toLowerCase() === k);
const state = () => ev(() => ({ palette: !!document.querySelector('.pal'), picker: !!document.querySelector('.calc-pbox'), url: location.href, focus: document.activeElement?.tagName }));
const blank = () => ev(() => { window.__bsState.C.openDoc({ bsc: 1, name: 'keys', sim: {}, parts: [], wires: [], labels: [], probes: [] }); });
const closeAll = async () => { for (let i = 0; i < 3 && await ev(() => !!document.querySelector('.pal, .calc-pbox, .modal')); i++) { await page.keyboard.press('Escape'); await sleep(150); } };
const fmt = keys => keys.filter(x => x.t === 'down' || x.t !== 'up').map(x => x.t === 'down' ? `${x.ctrl ? 'Ctrl+' : ''}${x.shift ? 'Shift+' : ''}${x.key}${x.prevented ? '(handled)' : ''}` : x.t).join(' ');

await blank(); await sleep(400);
const cv = await ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await page.mouse.click(cv[0], cv[1]);
const list = execFileSync('python', [path.join(root, 'tools/qa/real_keys.py'), PID, DESK, 'none', '--list'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
console.log(list.split('\n').filter(l => /Chrome_|WebView|real_keys/.test(l)).join('\n'));

// 1. the method: Ctrl+K is no browser accelerator; it reaches the page and opens the command palette
let k = await press('ctrl+k');
check(!!downOf(k, 'k')?.ctrl && downOf(k, 'k').trusted, 'real Ctrl+K reaches the page as a trusted keydown with Ctrl', fmt(k));
check((await state()).palette, 'real Ctrl+K opens the command palette');
await page.screenshot({ path: path.join(shots, 'keys-ctrl-k.png') });
await closeAll(); await sleep(200);
await page.mouse.click(cv[0], cv[1]);

// 2. Ctrl+Shift+C opens the calculator picker
k = await press('ctrl+shift+c');
check(!!downOf(k, 'c')?.ctrl && !!downOf(k, 'c')?.shift, 'real Ctrl+Shift+C reaches the page', fmt(k) || '(no key event at all)');
check((await state()).picker, 'real Ctrl+Shift+C opens the calculator picker');
await page.screenshot({ path: path.join(shots, 'keys-ctrl-shift-c.png') });
await closeAll(); await sleep(200);

// 3. every app key with Ctrl or an F key, swallowed by the recorder before the app (nothing runs): does WebView2
// hand it to the page? (A global hotkey of another program is not tested here: posted messages bypass RegisterHotKey.)
const named = { Del: 'delete', Backspace: 'backspace', Tab: 'tab', Space: 'space', '=': 'equals', '-': 'minus', '[': 'lbracket', ']': 'rbracket', '/': 'slash', '.': 'period' };
const appKeys = [...new Set((await ev(() => window.__bs.commands())).flatMap(c => c.hotkey.split(' / ').map(k => k.trim())).filter(k => /^Ctrl\+|^F\d+$/.test(k) && !/Alt/.test(k) && k !== 'F10'))].sort();
// Alt keys and F10 are left out: posted, they drop the host window into its menu loop (the page stops answering), and an
// Alt key with no menu beeps
await page.mouse.click(cv[0], cv[1]);
await ev(() => { window.__swallow = true; });
const lost = [];
for (const hk of appKeys) {
  const parts = hk.split('+'), key = parts.pop();
  const kname = /^F\d+$/.test(key) ? key.toLowerCase() : named[key] ?? (key.length === 1 ? key.toLowerCase() : null);
  if (!kname) { console.log(`INFO ${hk}: key not mapped in real_keys.py, skipped`); continue; }
  const combo = [...parts.map(m => m.toLowerCase()), kname].join('+');
  process.stdout.write(hk + ' ');
  k = await press(combo);
  const got = k.find(x => x.t === 'down' && !['Control', 'Shift', 'Alt'].includes(x.key));
  if (!got) lost.push(hk);
}
await ev(() => { window.__swallow = false; });
check(lost.length === 0, `WebView2 hands every app key with Ctrl or an F key to the page (${appKeys.length} keys)`, lost.length ? 'lost: ' + lost.join(' ') : appKeys.join(' '));
for (const [combo, what] of [['ctrl+shift+i', 'Ctrl+Shift+I (DevTools)'], ['f12', 'F12 (DevTools)'], ['ctrl+f', 'Ctrl+F (find)'], ['ctrl+p', 'Ctrl+P (print)']]) {
  await ev(() => { window.__swallow = true; }); k = await press(combo); await ev(() => { window.__swallow = false; });
  console.log(`INFO real ${what}, no app key: ${k.some(x => x.t === 'down' && !['Control', 'Shift', 'Alt'].includes(x.key)) ? 'reaches the page' : 'taken by WebView2'}`);
}
await closeAll();

// 4. text editing keys in a field stay the field's: select all, copy, cut, paste, undo
await ev(() => window.__bs.run('palette'));
await page.waitForSelector('.pal input', { timeout: 5000 });
await page.focus('.pal input');
await page.keyboard.type('hello');
const field = () => ev(() => { const i = document.querySelector('.pal input'); return i ? { v: i.value, s: i.selectionStart, e: i.selectionEnd, focus: document.activeElement === i } : null; });
k = await press('ctrl+c');
check(!!downOf(k, 'c') && !downOf(k, 'c').prevented && k.some(x => x.t === 'beforecopy'), 'real Ctrl+C in a field: the field runs its Copy (nothing selected, so nothing is copied)', fmt(k));
k = await press('ctrl+x');
check(!!downOf(k, 'x') && !downOf(k, 'x').prevented && k.some(x => x.t === 'beforecut'), 'real Ctrl+X in a field: the field runs its Cut', fmt(k));
k = await press('ctrl+v');
check(k.some(x => x.t === 'paste'), 'real Ctrl+V in a field: a paste event (kept out of the field here)', fmt(k));
k = await press('ctrl+a');
let f = await field();
check(!!f && f.s === 0 && f.e === 5, 'real Ctrl+A in a field selects its text', JSON.stringify(f));
await page.keyboard.press('End');
k = await press('ctrl+z');
f = await field();
check(!!f && f.v !== 'hello', 'real Ctrl+Z in a field undoes the typing', JSON.stringify(f));
await page.screenshot({ path: path.join(shots, 'keys-field.png') });
await closeAll();

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
