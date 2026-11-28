// The window side of tools/qa/update-local-exe.py (run by it, one phase of one scenario per call): drives the Update pill and
// the Updates dialog of the real app as a user does, and reads what the app says. See update-local-exe.py for the setup.
//   node tools/qa/update-local-exe.mjs --scenario full|fail|cut|untrusted --phase 1|2 --install <dir> --from X --to Y --shots <dir>
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep } from './real-exe-lib.mjs';

const opt = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const SC = opt('--scenario'), PHASE = opt('--phase', '1'), INSTALL = opt('--install'), FROM = opt('--from'), TO = opt('--to'), SHOTS = opt('--shots');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };

let { page, browser } = await connect();
const shot = n => page.screenshot({ path: path.join(SHOTS, `${SC}-${PHASE}-${n}.png`) }).catch(() => {});
const inv = (cmd, args) => page.evaluate((c, a) => window.__TAURI_INTERNALS__.invoke(c, a), cmd, args);
const text = sel => page.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
const toasts = () => page.evaluate(() => [...document.querySelectorAll('#toast, .toast')].map(e => e.textContent).join(' | '));
await page.waitForFunction(() => !!window.__TAURI_INTERNALS__ && document.body.innerText.length > 200, { timeout: 90000 });
const closeWelcome = async () => { await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Not now')?.click()); await sleep(400); };

async function waitFor(fn, ms) { for (let t = 0; t < ms; t += 300) { const v = await fn(); if (v) return v; await sleep(300); } return null; }

if (PHASE === '1') {
  ok(`${SC}: starts as ${FROM}`, (await inv('app_info')).version === FROM, (await inv('app_info')).version);
  const st = await inv('update_status');
  ok(`${SC}: the copy is a Windows install that takes patches, at ${path.basename(INSTALL)}`, st.how === 'patch' && path.resolve(st.root) === path.resolve(INSTALL), `${st.how} ${st.root}`);
  // the quiet check about 2 s after the start
  const pill = await waitFor(() => text('[data-testid="update-pill"]'), 30000);
  await closeWelcome();
  if (SC === 'untrusted') {
    ok('untrusted: no Update pill (the latest.json is signed by a key this build does not trust)', !pill, String(pill));
    const r = await inv('update_check', { quiet: false });
    ok('untrusted: Check now finds no update', r.ok && !r.update, JSON.stringify(r).slice(0, 200));
    await shot('no-pill');
  } else {
    ok(`${SC}: the pill appears by itself and names ${TO}`, pill === `Update ${TO}`, String(pill));
    await shot('pill');
    await page.click('[data-testid="update-pill"]');
    await page.waitForSelector('[data-testid="update-go"]', { timeout: 8000 });
    const dlg = await text('.dlg.update');
    ok(`${SC}: the dialog says what is offered`, (dlg ?? '').includes(TO) && /patch/i.test(dlg ?? ''), (dlg ?? '').slice(0, 200));
    await shot('dialog');
    await page.click('[data-testid="update-go"]');
    if (SC.startsWith('cut')) {
      // the install ends the process half way (BS_PATCH_TEST_EXIT_AT): the page goes away
      await sleep(8000);
      await browser.disconnect().catch(() => {});
      console.log(fails ? `${fails} FAILED` : 'ALL PASS');
      process.exit(fails ? 1 : 0);
    }
    await page.waitForSelector('[data-testid="update-restart"], .update-err', { timeout: 120000 }).catch(() => {});
    const err = await text('.update-err');
    if (SC === 'fail') {
      ok('fail: the dialog says the install failed and why', !!err && /test failure/i.test(err), String(err));
      ok('fail: no Restart button', !(await text('[data-testid="update-restart"]')));
      ok('fail: the app still runs as ' + FROM, (await inv('app_info')).version === FROM);
      await shot('failed');
    } else {
      ok('full: download and install finish', !err, err ?? '');
      ok('full: the running app is still ' + FROM, (await inv('app_info')).version === FROM);
      ok('full: the new files are on disk while it runs', fs.existsSync(path.join(INSTALL, 'data', 'new-file.txt')) && !fs.existsSync(path.join(INSTALL, 'data', 'old-only.txt')));
      await shot('installed');
      await page.click('[data-testid="update-restart"]').catch(() => {});
      await browser.disconnect().catch(() => {});
      await sleep(1500);
      let c2 = null;
      for (let i = 0; i < 80 && !c2; i++) {
        try { c2 = await connect(); if (!(await c2.page.evaluate(() => !!window.__TAURI_INTERNALS__ && document.body.innerText.length > 200))) { await c2.browser.disconnect().catch(() => {}); c2 = null; await sleep(500); } } catch { await sleep(500); }
      }
      ok('full: the app comes back after Restart', !!c2);
      if (c2) {
        ({ page, browser } = c2);
        // the page's own update_status call takes what the start found (once): this test must not ask before it does
        const t = await waitFor(async () => { const s = await toasts(); return /Updated to/.test(s) ? s : null; }, 15000);
        ok(`full: it says it was updated (from ${FROM} to ${TO})`, !!t && t.includes(`Updated to ${TO} (from ${FROM})`), String(t).slice(0, 160));
        const v = (await inv('app_info')).version;
        ok(`full: it is ${TO} now, from the same folder`, v === TO && path.resolve((await inv('update_status')).root) === path.resolve(INSTALL), v);
        await shot('restarted');
        await sleep(3000);
        ok('full: the patch working folder has gone', !fs.existsSync(path.join(INSTALL, '.bs-update')));
        const r = await inv('update_check', { quiet: false });
        ok('full: a new check finds nothing newer', r.ok && !r.update && r.latest === TO, JSON.stringify(r).slice(0, 160));
        const st2 = await inv('update_status');
        ok(`full: the Updates dialog can name ${FROM} as the version to go back to`, st2.previous === FROM, JSON.stringify(st2.previous));
      }
    }
  }
} else if (PHASE === '3') {
  // cut, phase 3: started again after the roll back
  await sleep(4000);
  ok(`${SC}: started again it runs ${FROM}`, (await inv('app_info')).version === FROM);
  const t3 = await toasts();
  ok(`${SC}: and says nothing more about the cut-off update`, !/cut off/.test(t3), t3.slice(0, 160));
  await shot('started-again');
} else {
  // cut, phase 2: the start after the cut-off install
  const t = await waitFor(async () => { const s = await toasts(); return /was cut off/.test(s) ? s : null; }, 20000);
  ok(`${SC}: the next start says the update was cut off and the earlier version was put back`, !!t && t.includes(TO) && !/could not/.test(t), String(t).slice(0, 200));
  // the app that rolled back may be the new exe itself (the cut came after betterspice.exe was swapped): then it runs on as
  // the new version until it is started again, and must say so; phase 3 starts it again
  const v2 = (await inv('app_info')).version;
  ok(`${SC}: it runs ${FROM}, or it is the new exe and says to start it again`, v2 === FROM || (v2 === TO && /start it again/.test(t ?? '')), `${v2}: ${String(t).slice(0, 120)}`);
  ok(`${SC}: the old files are back and the new one is gone`, fs.existsSync(path.join(INSTALL, 'data', 'old-only.txt')) && !fs.existsSync(path.join(INSTALL, 'data', 'new-file.txt')));
  await shot('rolled-back');
}
await browser.disconnect().catch(() => {});
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
