// LO1, REL-12 in the real desktop app: after an update the app installed (the settings folder's update-history.json says
// from 0.8.3 to this version), the Updates dialog offers "Go back to 0.8.3" and lists the steps back. Offline: the update
// servers point at a closed local port, so the check fails at once and nothing leaves the PC. The release page is not
// opened (that would start a browser): update.rs tests check its address.
//   mkdir <seed>; echo {"from":"0.8.3","to":"0.9.0","at":0} > <seed>/update-history.json
//   python tools/qa/real-exe.py --exe <harness>.exe --scratch <dir> --seed <seed> --identifier <id> --port <port> \
//       --env BS_UPDATE_SITE=http://127.0.0.1:9 --env BS_UPDATE_API=http://127.0.0.1:9 -- node tools/qa/lo1-go-back-exe.mjs
import path from 'node:path';
import { connect, sleep, SCRATCH } from './real-exe-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, ev } = await connect();
await page.waitForFunction(() => !!window.__bs?.run && document.body.innerText.length > 200, { timeout: 90000 });
await sleep(4000);
// a crash prompt from an earlier run of this scratch folder is not what this checks
if (await ev(() => !!document.querySelector('[data-testid="crash-reopen"]'))) await page.click('[data-testid="crash-reopen"]');
// a new scratch folder is a first start: the Welcome card comes up over everything, "Not now" puts it away
for (let i = 0; i < 10; i++) {
  const closed = await ev(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Not now' && x.closest('[role="dialog"]')); if (b) { b.click(); return true; } return false; });
  if (closed) break;
  await sleep(500);
}
await sleep(800);
await ev(() => window.__bs.run('help.updates'));
await page.waitForSelector('[data-testid="update-back"]', { timeout: 30000 }).catch(() => {});
const dlg = () => ev(() => document.querySelector('.dlg.update')?.innerText ?? '');
const t1 = await dlg();
check(/You had 0\.8\.3 before the last update/.test(t1), 'the dialog names the version before the update', JSON.stringify(t1.slice(0, 400)));
check(/Go back to 0\.8\.3/.test(t1), 'and offers Go back to 0.8.3');
await page.screenshot({ path: path.join(SCRATCH, 'go-back-1.png') });
await page.click('[data-testid="update-back"]');
await sleep(500);
const t2 = await dlg();
check(/cannot be undone from inside BetterSPICE: a patch only goes forward/.test(t2), 'it says what the app cannot do');
check(/Uninstall before installing/.test(t2) && /Delete the application data unticked/.test(t2), 'the setup steps (Windows)');
check(/offers 0\.9\.0 again/.test(t2), 'and to turn off the automatic check');
check(await ev(() => /Open the 0\.8\.3 release page/.test(document.querySelector('[data-testid="update-back-open"]')?.textContent ?? '')), 'a button opens the 0.8.3 release page');
await page.screenshot({ path: path.join(SCRATCH, 'go-back-2.png') });
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
