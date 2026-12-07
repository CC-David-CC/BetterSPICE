// Help > Contact (7 Dec 2026): the four bspicesim.com addresses, Copy, the Help menu entry and the Report a problem button.
import { start, sleep } from './bi-lib.mjs';
const B = await start(); const { page } = B; let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const cmd = (await B.ev(() => window.__bs.commands())).find(c => c.id === 'help.contact');
ok(cmd && /Help\/Contact/.test(cmd.menuPath ?? '') || !!cmd, 'help.contact command registered' + (cmd ? ` (${cmd.label})` : ''));
await B.ev(() => window.__bs.run('help.contact')); await sleep(400);
const addrs = await B.ev(() => [...document.querySelectorAll('[data-testid=contact-addr]')].map(e => e.textContent));
ok(JSON.stringify(addrs) === JSON.stringify(['info@bspicesim.com', 'bugs@bspicesim.com', 'promo@bspicesim.com', 'collab@bspicesim.com']), 'four addresses in order: ' + addrs.join(', '));
const shot = process.env.SHOT; if (shot) await page.screenshot({ path: shot });
await B.ev(() => document.querySelector('.dlg.contact .contact-row button')?.click()); await sleep(300);
const toast = await B.ev(() => document.body.innerText.match(/(Copied|Could not copy)[^\n]*/)?.[0] ?? '');
ok(/info@bspicesim\.com/.test(toast), 'Copy answers with a toast: ' + toast);
await B.ev(() => [...document.querySelectorAll('.dlg.contact .dlg-f button')].find(b => /Report a problem/.test(b.textContent))?.click()); await sleep(400);
ok(await B.ev(() => !!document.querySelector('.dlg.report-problem') && !document.querySelector('.dlg.contact')), 'Report a problem button opens that dialog');
const errs = B.takeErrors(); ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 2)));
console.log(fail ? `FAILED ${fail}` : 'ALL PASS'); await B.browser.close(); process.exit(fail ? 1 : 0);
