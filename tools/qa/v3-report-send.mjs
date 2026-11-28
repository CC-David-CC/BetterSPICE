// V3: Help > Report a problem > Send in the web app, against the report Worker served locally by wrangler dev (never the
// live one). Shows the dialog empty (Send off), filled with every optional item ticked (the preview names them, the
// picture is shown), sends, checks through the owner API that the Worker holds exactly that, then sends to a dead
// address and checks the failure line. Start first:
//   web/report: wrangler dev --local --config web/report/wrangler.dev.jsonc --port 8797
//   ui: npx vite build --mode web --outDir <dir> && npx vite preview --outDir <dir> --port 4433
// Run: node tools/qa/v3-report-send.mjs --url http://localhost:4433/ [--worker http://127.0.0.1:8797] [--out dir]
import { launch, opt, sleep } from './lib.mjs';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

const WORKER = opt('--worker', 'http://127.0.0.1:8797');
const TOKEN = 'local-test-owner-token-0123456789abcdef'; // web/report/wrangler.dev.jsonc, test only
const OUT = opt('--out', 'D:/BetterSPICE-temp/agents/v3/shots');
mkdirSync(OUT, { recursive: true });
const ownerGet = async p => (await fetch(WORKER + p, { headers: { authorization: 'Bearer ' + TOKEN } })).json();
const fails = [];
const check = (ok, what, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${extra ? ' | ' + extra : ''}`); if (!ok) fails.push(what); };

for (const r of (await ownerGet('/api/owner/reports')).reports) await fetch(`${WORKER}/api/owner/reports/${r.id}`, { method: 'DELETE', headers: { authorization: 'Bearer ' + TOKEN } });

const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
const shot = async name => { const p = path.join(OUT, name + '.png'); await page.screenshot({ path: p }); console.log('shot ' + p); };
try {
  await boot();
  await ev(w => localStorage.setItem('bs.reportUrl', w), WORKER);
  await ev(() => window.__bs.openDocJson({ bsc: 1, name: 'rc report test', parts: [
    { id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 1, freq: 1000 } },
    { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } },
    { id: 'C1', type: 'cap', pins: [[4, 0], [4, 4]], p: { c: 1e-7 } },
    { id: 'G1', type: 'gnd', pins: [[0, 4]] }], wires: [[0, 4, 4, 4]], labels: [], probes: [] }, 'rc report test'));
  await sleep(1200);
  await ev(() => window.__bs.run('help.report'));
  await page.waitForSelector('[data-testid=rp-send]', { timeout: 10000 });
  await sleep(800);
  const preview0 = await ev(() => document.querySelector('[data-testid=diag-text]').value);
  check(await ev(() => document.querySelector('[data-testid=rp-send]').disabled), 'Send is off until something is written');
  for (const id of ['rp-circuit', 'rp-shot', 'rp-contact-on', 'diag-parts']) check(await ev(i => !document.querySelector(`[data-testid=${i}]`).checked, id), `${id} starts off`);
  check(/Circuit file: not attached/.test(preview0) && /Screenshot: not attached/.test(preview0) && /Contact address: none/.test(preview0), 'the preview says nothing optional is attached');
  await shot('v3-report-1-empty');

  await page.type('[data-testid=rp-desc]', 'The scope stops when I drag R1.\nSteps: open the RC circuit, start the live view, drag R1 to the right.');
  for (const id of ['rp-circuit', 'rp-shot', 'rp-contact-on']) await page.click(`[data-testid=${id}]`);
  await page.waitForSelector('[data-testid=rp-contact]');
  await page.type('[data-testid=rp-contact]', 'tester@example.com');
  await page.waitForSelector('[data-testid=rp-shot-img]', { timeout: 10000 });
  await sleep(500);
  const preview = await ev(() => document.querySelector('[data-testid=diag-text]').value);
  check(preview.startsWith('What happened:\nThe scope stops when I drag R1.'), 'the preview starts with the description');
  check(/Circuit file: rc report test\.bsc \(\d/.test(preview), 'the preview names the circuit file', (preview.match(/Circuit file:[^\n]*/) || [''])[0]);
  check(/Screenshot: (PNG|JPEG) \d+ x \d+ px/.test(preview), 'the preview names the picture', (preview.match(/Screenshot:[^\n]*/) || [''])[0]);
  check(/Contact address: tester@example.com/.test(preview), 'the preview shows the address');
  check(/### BetterSPICE diagnostics/.test(preview), 'the preview holds the diagnostics');
  check(!(await ev(() => document.querySelector('[data-testid=rp-send]').disabled)), 'Send is on');
  await shot('v3-report-2-filled');
  const shownPic = await ev(() => document.querySelector('[data-testid=rp-shot-img]').src);

  await page.click('[data-testid=rp-send]');
  await page.waitForSelector('[data-testid=rp-result]', { timeout: 20000 });
  const res = await ev(() => document.querySelector('[data-testid=rp-result]').textContent);
  const id = (res.match(/report number is ([A-Za-z0-9]{10})/) || [])[1];
  check(!!id, 'the dialog says it was sent, with the report number', res);
  check(await ev(() => document.querySelector('[data-testid=rp-send]').disabled), 'Send is off after sending (no second copy)');
  await shot('v3-report-3-sent');

  const list = (await ownerGet('/api/owner/reports')).reports;
  check(list.length === 1 && list[0].id === id, 'the Worker holds one report, that one', JSON.stringify(list.map(r => r.id)));
  const full = await ownerGet('/api/owner/reports/' + id);
  check(full.description === 'The scope stops when I drag R1.\nSteps: open the RC circuit, start the live view, drag R1 to the right.', 'the description arrived as written');
  check(full.contact === 'tester@example.com' && full.build === 'web app', 'contact and build arrived', `${full.contact} / ${full.build}`);
  check(preview.endsWith(full.diagnostics), 'the diagnostics are the ones shown');
  const circ = await ownerGet(`/api/owner/reports/${id}/circuit`);
  check(circ.name === 'rc report test.bsc' && JSON.parse(circ.text).parts.length === 4, 'the circuit arrived', circ.name);
  const pic = await ownerGet(`/api/owner/reports/${id}/screenshot`);
  check(shownPic === `data:${pic.type};base64,${pic.data}`, 'the picture sent is the one shown', `${pic.type}, ${pic.data.length} base64 characters`);

  // a dead address: the failure line and Copy as the way out
  await page.keyboard.press('Escape'); await sleep(400);
  await ev(() => localStorage.setItem('bs.reportUrl', 'http://127.0.0.1:1'));
  await ev(() => window.__bs.run('help.report'));
  await page.waitForSelector('[data-testid=rp-desc]');
  await page.type('[data-testid=rp-desc]', 'Offline test');
  await page.click('[data-testid=rp-send]');
  await page.waitForSelector('[data-testid=rp-result]', { timeout: 20000 });
  const bad = await ev(() => document.querySelector('[data-testid=rp-result]').textContent);
  check(/^Could not send the report: .+ Press Copy the report/.test(bad), 'a failed send says so and offers Copy', bad);
  check(!(await ev(() => document.querySelector('[data-testid=rp-send]').disabled)), 'Send can be tried again');
  await shot('v3-report-4-failed');
  check(errors.filter(e => !/127\.0\.0\.1:1|Failed to load resource/.test(e)).length === 0, 'no console errors', errors.join(' | '));
} finally {
  await ev(() => localStorage.removeItem('bs.reportUrl')).catch(() => {});
  await browser.close();
}
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
