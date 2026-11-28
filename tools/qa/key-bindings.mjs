// Help > Keyboard shortcuts: edit a key, a clash with Replace / Cancel, clear, reset one, reset all, the keys really change
// what the keyboard does and what the hints say. Screenshots of the page in both themes land in target/qa/keys.
//   cd ui && node node_modules/vite/bin/vite.js --port 5391 --strictPort     then     node tools/qa/key-bindings.mjs --url http://localhost:5391/
import { start, sleep, gridToScreen } from './bi-lib.mjs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '../../target/qa/keys');
mkdirSync(OUT, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const B = await start({ query: '' });
const { page, ev } = B;
await B.open('key-bindings');
await B.add({ id: 'R1', type: 'res', pins: [[10, 10], [14, 10]], p: { r: 1000 } });
await B.fit();

const hint = () => ev(() => document.querySelector('footer.status .hint-keys')?.textContent ?? '');
const keyOf = id => ev(id => window.__bs.commands().find(c => c.id === id)?.hotkey ?? null, id);
const rowOf = label => page.evaluateHandle(label => [...document.querySelectorAll('.dlg.keys .keys-r')].find(r => r.querySelector('.keys-l')?.textContent === label), label);
const clickIn = async (label, text) => {
  const row = await rowOf(label);
  const ok = await row.evaluate((r, t) => { const b = [...r.querySelectorAll('button')].find(x => x.textContent.trim() === t); if (b) b.click(); return !!b; }, text);
  await sleep(150); return ok;
};
const rowText = async label => (await rowOf(label)).evaluate(r => r?.innerText ?? '');
const selectR1 = async () => { const [x, y] = await gridToScreen(page, 12, 10); await page.mouse.click(x, y); await sleep(150); await ev(() => window.__bsEditor.canvas.focus()); };
const rotated = async () => { const p = await B.pins('R1'); return p[0][0] === p[1][0]; };

check(/Ctrl\+R run/.test(await hint()), 'the idle hint names Ctrl+R for run', await hint());

// ---- open the page
await ev(() => window.__bs.run('help.shortcuts')); await sleep(400);
check(await ev(() => !!document.querySelector('.dlg.keys')), 'the Keyboard shortcuts page opens');
await page.screenshot({ path: path.join(OUT, 'keys-dark.png') });
const rows = await ev(() => document.querySelectorAll('.dlg.keys .keys-r').length);
check(rows > 100, 'it lists every command', String(rows));
check(/Rotate/.test(await rowText('Rotate')) && /Space/.test(await rowText('Rotate')), 'Rotate shows Space');
check(!(await ev(() => [...document.querySelectorAll('.dlg.keys button')].some(b => b.textContent === 'Reset' && !b.closest('.keys-confirm')))), 'no per-row Reset while everything is at its default');
check(await ev(() => [...document.querySelectorAll('.dlg.keys .dlg-h button')].find(b => /Reset all/.test(b.textContent))?.disabled === true), 'Reset all is off while nothing changed');

// ---- filter
await page.type('.dlg.keys .keys-q input', 'rotate'); await sleep(200);
check((await ev(() => document.querySelectorAll('.dlg.keys .keys-r').length)) < 12, 'the filter narrows the list');
await ev(() => { const i = document.querySelector('.dlg.keys .keys-q input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(150);

// ---- edit Rotate to F4
check(await clickIn('Rotate', 'Edit'), 'Edit on Rotate');
check(/Press the new keys/.test(await rowText('Rotate')), 'the row waits for a key');
await page.keyboard.press('F4'); await sleep(250);
check((await keyOf('edit.rotate')) === 'F4', 'F4 is now Rotate', await keyOf('edit.rotate'));
check(/F4/.test(await rowText('Rotate')), 'the row shows F4');
check(await clickIn('Rotate', 'Reset') === true, 'the row has a Reset now'); // reset it right away, then rebind below through the page
check((await keyOf('edit.rotate')) === 'Space', 'Reset gives Space back');
await clickIn('Rotate', 'Edit'); await page.keyboard.press('F4'); await sleep(250);
await page.screenshot({ path: path.join(OUT, 'keys-changed-dark.png') });

// ---- it works on the canvas, the old key does not
await ev(() => window.__bs.run('help.shortcuts')); await sleep(200);
await page.keyboard.press('Escape'); await sleep(250);
check(await ev(() => !document.querySelector('.dlg.keys')), 'Esc closes the page');
await selectR1();
await page.keyboard.press('Space'); await sleep(250);
check(!(await rotated()), 'Space no longer rotates');
await page.keyboard.press('F4'); await sleep(250);
check(await rotated(), 'F4 rotates the selection');
await ev(() => window.__bs.run('place.res')); await sleep(250);
check(/or F4 rotate/.test(await hint()), 'the placing hint names F4', await hint());
await page.keyboard.press('Escape'); await sleep(150);

// ---- the menu, tooltips and the palette follow
const menuKey = await ev(() => window.__bs.commands().find(c => c.id === 'edit.rotate').hotkey);
check(menuKey === 'F4', 'the command list says F4 (menus and the palette read it)');

// ---- a clash: Capacitor on R
await ev(() => window.__bs.run('help.shortcuts')); await sleep(300);
await clickIn('Capacitor', 'Edit'); await page.keyboard.press('r'); await sleep(250);
let t = await rowText('Capacitor');
check(/already Resistor/.test(t) && /Replace/.test(t) && /Cancel/.test(t), 'a key in use shows which command has it, with Replace and Cancel', t.replace(/\n/g, ' '));
await page.screenshot({ path: path.join(OUT, 'keys-conflict-dark.png') });
await clickIn('Capacitor', 'Cancel');
check((await keyOf('place.cap')) === 'C' && (await keyOf('place.res')) === 'R', 'Cancel changes nothing');
await clickIn('Capacitor', 'Edit'); await page.keyboard.press('r'); await sleep(250);
await clickIn('Capacitor', 'Replace');
check((await keyOf('place.cap')) === 'R' && (await keyOf('place.res')) === null || (await keyOf('place.res')) === '', 'Replace moves the key and the other command loses it', `${await keyOf('place.cap')} / ${await keyOf('place.res')}`);

// ---- protected keys
await clickIn('Capacitor', 'Edit'); await page.keyboard.press('F1'); await sleep(250);
check(/F1/.test(await rowText('Capacitor')) && /user guide/i.test(await rowText('Capacitor')), 'F1 is protected, with a note', (await rowText('Capacitor')).replace(/\n/g, ' '));
await page.keyboard.press('Escape'); await sleep(200);
check(await ev(() => !!document.querySelector('.dlg.keys')), 'Esc while editing cancels the edit and keeps the page open');

// ---- clear
await clickIn('Capacitor', 'Edit'); await page.keyboard.press('Backspace'); await sleep(250);
const ck = await keyOf('place.cap');
check(!ck, 'Backspace clears the key', String(ck));
check(/no key/.test(await rowText('Capacitor')), 'the row says no key');

// ---- reset all, with a confirm step
await ev(() => [...document.querySelectorAll('.dlg.keys .dlg-h button')].find(b => /Reset all/.test(b.textContent)).click()); await sleep(200);
check(await ev(() => /Put all \d+ changed keys back/.test(document.querySelector('.dlg.keys .keys-confirm')?.textContent ?? '')), 'Reset all asks first');
await page.screenshot({ path: path.join(OUT, 'keys-confirm-dark.png') });
// the button names its outcome since V6 (b7243eb3a): "Yes, reset all" became "Reset all keys" (T1)
await ev(() => [...document.querySelectorAll('.dlg.keys .keys-confirm button')].find(b => /^Reset all keys$/.test(b.textContent.trim())).click()); await sleep(250);
check((await keyOf('edit.rotate')) === 'Space' && (await keyOf('place.cap')) === 'C' && (await keyOf('place.res')) === 'R', 'Reset all puts every default back');

// ---- light theme
await ev(() => window.__bs.run('view.theme.light')); await sleep(400);
await page.screenshot({ path: path.join(OUT, 'keys-light.png') });
await clickIn('Rotate', 'Edit'); await page.keyboard.press('F4'); await sleep(250);
await page.screenshot({ path: path.join(OUT, 'keys-changed-light.png') });
await ev(() => window.__bs.run('view.theme.dark'));
const errs = B.takeErrors();
check(errs.length === 0, 'no console errors', errs.slice(0, 3).join(' | '));
console.log(fails ? `FAILED: ${fails}` : 'ALL PASS');
await B.browser.close();
process.exit(fails ? 1 : 0);
