// Language packs: a pack installed by scripts/release/install-pack.ps1 while the real app runs shows up in Languages
// without a restart, and applies. Run through scripts/release/test_lang_packs.py --exe (it sets the env below):
//   BSPICE_PACKS_URL (where the pack is served), LP_INSTALL_PS1 (the script), LP_PACK_ID (the pack, here xt)
// The app runs with APPDATA under the scratch folder (real-exe.py), so the script installs into that folder only.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { connect, sleep, SCRATCH } from './real-exe-lib.mjs';

const id = process.env.LP_PACK_ID || 'xt';
const results = [];
const check = (name, ok, note = '') => { results.push(ok); console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : note); };

const { browser, page, ev } = await connect();
const until = async (fn, ms = 8000, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, ...a)) return true; await sleep(250); } return false; };
await until(() => !!document.querySelector('[data-testid="lang-menu"]'), 60000);

const open = async () => { await page.click('[data-testid="lang-menu"]'); await sleep(400); };
const items = () => ev(() => [...document.querySelectorAll('[data-testid^="lang-pick-"]')].map(b => b.dataset.testid.slice(10)));

await open();
check('before install: the pack is not in the Languages menu', !(await items()).includes(id), 'listed: ' + (await items()).join(','));
await page.keyboard.press('Escape');
await sleep(300);
if ((await items()).length) await page.click('[data-testid="lang-menu"]');

const appdata = path.join(SCRATCH, 'appdata');
const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', process.env.LP_INSTALL_PS1, id],
  { env: { ...process.env, APPDATA: appdata }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
console.log((r.stdout || '').trim());
check('install-pack.ps1 ran into the scratch APPDATA', r.status === 0 && (r.stdout || '').includes(path.join(appdata, 'BetterSPICE', 'lang')), (r.stderr || '').slice(0, 300));

await open();
const listed = await until(i => !!document.querySelector(`[data-testid="lang-pick-${i}"]`), 8000, id);
check('after install, no restart: the pack is in the Languages menu', listed, 'listed: ' + (await items()).join(','));
const label = await ev(i => document.querySelector(`[data-testid="lang-pick-${i}"]`)?.textContent ?? '', id);
check('the menu names it by its own name', /Testlang/.test(label), label);

await page.click(`[data-testid="lang-pick-${id}"]`);
const shown = await until(() => document.querySelector('[data-testid="lang-menu"]')?.textContent.trim() === 'XT-Jezyki');
check('choosing it applies its texts', shown, await ev(() => document.querySelector('[data-testid="lang-menu"]')?.textContent));

await open();
await page.click('[data-testid="lang-manage"]');
await sleep(1500);
const rowOk = await ev(i => !!document.querySelector(`[data-testid="lang-${i}"]`), id);
check('the Languages dialog lists it', rowOk);

await browser.disconnect();
const bad = results.filter(x => !x).length;
console.log(`${results.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
