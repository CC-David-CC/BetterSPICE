// Keys another program holds as a global hotkey, in the real exe (src-tauri hotkeys.rs + ui/src/shell/heldKeys.ts): the
// probe runs after start-up, the notice lists the commands that cannot get their key, its button opens Keyboard
// shortcuts where the held keys are marked, and picking a held key there warns at once.
// On this PC the real held keys show (AMD Radeon Software holds Ctrl+Shift+C, S, G, M and Ctrl+Alt+L); elsewhere run it
// with --env BSPICE_TEST_HELD_KEYS=Ctrl+Shift+C,Ctrl+Shift+S,Ctrl+Shift+G (the test hook) and the same checks hold.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --port <debug port> [--env BSPICE_TEST_HELD_KEYS=...] -- node tools/qa/held-keys-exe.mjs [--shots DIR]
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { connect, sleep, root } from './real-exe-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : path.join(root, 'target', 'qa');
mkdirSync(shots, { recursive: true });
const { page, ev } = await connect();
// automated runs skip the start-up check unless ?heldkeys
await page.goto(page.url().split('?')[0] + '?e2e=1&heldkeys=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsEditor, { timeout: 60000 });
const waitFor = async (fn, ms = 8000, ...a) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await ev(fn, ...a); if (v) return v; await sleep(100); } return v; };

// the probe itself, as the app asks it
const direct = await ev(() => window.__TAURI_INTERNALS__.invoke('held_hotkeys', { keys: ['Ctrl+Shift+C', 'Ctrl+Shift+S', 'Ctrl+Shift+G', 'Ctrl+Shift+M', 'Ctrl+Alt+L', 'Ctrl+Shift+K', 'Ctrl+K', 'E'] }));
console.log(`INFO held_hotkeys answers ${JSON.stringify(direct)} (the real probe, plus any keys real-exe.py --env BSPICE_TEST_HELD_KEYS gave the exe)`);
check(direct.includes('Ctrl+Shift+C') && !direct.includes('Ctrl+K') && !direct.includes('E'), 'the probe reports Ctrl+Shift+C held and Ctrl+K, E free');

// 1. the notice after start-up
const note = await waitFor(() => document.querySelector('[data-testid="held-keys-notice"]')?.innerText ?? null, 10000);
check(!!note && /Calculators \(Ctrl\+Shift\+C\)/.test(note), 'the notice after start-up names Calculators (Ctrl+Shift+C)', JSON.stringify(note));
check(!!note && /Keyboard shortcuts/.test(note) && /Don't show again/.test(note), 'the notice offers Keyboard shortcuts and Don\'t show again');
check(!!note && !/[—;!]/.test(note), 'the notice has no em dash, semicolon or exclamation mark');
await page.screenshot({ path: path.join(shots, 'held-notice.png') });

// 2. its button opens Keyboard shortcuts, where the held keys are marked
await ev(() => [...document.querySelectorAll('[data-testid="held-keys-notice"] button')].find(b => b.textContent === 'Keyboard shortcuts')?.click());
await waitFor(() => !!document.querySelector('.dlg.keys'));
check(await ev(() => !document.querySelector('[data-testid="held-keys-notice"]')), 'the notice closes when Keyboard shortcuts opens');
const marks = await ev(() => [...document.querySelectorAll('.keys-held')].map(m => m.closest('.keys-r')?.querySelector('.keys-l')?.textContent + ' | ' + m.textContent));
check(marks.some(m => /^Calculators/.test(m) && /Ctrl\+Shift\+C: Taken by another program on this PC/.test(m)), 'Keyboard shortcuts marks Calculators: Ctrl+Shift+C taken by another program', marks.map(m => m.split(' | ')[0]).join(', '));
check(await ev(() => !![...document.querySelectorAll('.keys-k kbd.held')].find(k => k.textContent === 'Ctrl+Shift+C')), 'the held key itself is drawn marked');
const calcRow = await page.evaluateHandle(() => [...document.querySelectorAll('.keys-r')].find(r => r.querySelector('.keys-l')?.textContent.startsWith('Calculators')));
await calcRow.asElement()?.scrollIntoView();
await sleep(300);
await page.screenshot({ path: path.join(shots, 'held-shortcuts.png') });

// 3. picking a held key for another command warns at once (the key is another command's too: Replace, then the warning)
const heldKey = direct.find(k => k !== 'Ctrl+Shift+C') ?? 'Ctrl+Shift+C';
await ev(() => { const i = document.querySelector('.keys-q input'); i.value = 'palette'; i.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(300);
await ev(() => [...document.querySelectorAll('.keys-r')].find(r => r.querySelector('.keys-l')?.textContent === 'Command palette')?.querySelector('button')?.click());
await sleep(200);
const parts = heldKey.split('+'), letter = parts.pop();
for (const m of parts) await page.keyboard.down(m === 'Ctrl' ? 'Control' : m);
await page.keyboard.press('Key' + letter);
for (const m of [...parts].reverse()) await page.keyboard.up(m === 'Ctrl' ? 'Control' : m);
await sleep(300);
await ev(() => [...document.querySelectorAll('.keys-msg button')].find(b => b.textContent === 'Replace')?.click());
const warn = await waitFor(() => [...document.querySelectorAll('.keys-msg.warn[role="alert"]')].map(m => m.textContent).join(' ') || null, 5000);
check(!!warn && warn.includes(`${heldKey}: Taken by another program on this PC`), `picking ${heldKey} for Command palette warns at once`, JSON.stringify(warn));
await page.screenshot({ path: path.join(shots, 'held-pick.png') });

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
