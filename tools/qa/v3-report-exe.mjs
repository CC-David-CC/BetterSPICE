// V3: Help > Report a problem > Send in the real desktop exe: the report goes through the Tauri command send_report
// (bs_update::bugreport, the app's own process, not the page) to the report Worker served locally by wrangler dev.
//   python tools/qa/real-exe.py --exe <harness exe> --scratch <dir> --identifier I --port P --env BS_REPORT_URL=http://127.0.0.1:8797 -- node tools/qa/v3-report-exe.mjs
// Checks the sent report through the owner API (same description, desktop build, circuit and picture), then a dead
// address. Screenshots go to $BS_SHOTS (default target/qa) as v3exe-*.png.
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './lib.mjs';
import { open } from './qa-target.mjs';

const WORKER = process.env.BS_REPORT_URL || 'http://127.0.0.1:8797';
const TOKEN = 'local-test-owner-token-0123456789abcdef'; // web/report/wrangler.dev.jsonc, test only
const SHOTS = process.env.BS_SHOTS || 'target/qa';
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const owner = async (p, init = {}) => (await fetch(WORKER + p, { ...init, headers: { authorization: 'Bearer ' + TOKEN } })).json();
for (const r of (await owner('/api/owner/reports')).reports) await owner('/api/owner/reports/' + r.id, { method: 'DELETE' });

const { page, boot, close } = await open({ width: 1600, height: 1000 });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
const shot = name => page.screenshot({ path: path.join(SHOTS, `v3exe-${name}.png`) });
try {
  await boot();
  check(await ev(() => !!window.__TAURI_INTERNALS__), 'this is the desktop app (Tauri)');
  await ev(() => window.__bs.openDocJson({ bsc: 1, name: 'rc exe test', parts: [
    { id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 1, freq: 1000 } },
    { id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } },
    { id: 'C1', type: 'cap', pins: [[4, 0], [4, 4]], p: { c: 1e-7 } },
    { id: 'G1', type: 'gnd', pins: [[0, 4]] }], wires: [[0, 4, 4, 4]], labels: [], probes: [] }, 'rc exe test'));
  await sleep(1500);
  await ev(() => window.__bs.run('help.report'));
  await page.waitForSelector('[data-testid=rp-desc]', { timeout: 10000 });
  await sleep(1500);
  await page.type('[data-testid=rp-desc]', 'Desktop send test.\nSecond line.');
  for (const id of ['rp-circuit', 'rp-shot']) await page.click(`[data-testid=${id}]`);
  await page.waitForSelector('[data-testid=rp-shot-img]', { timeout: 10000 });
  await sleep(500);
  const preview = await ev(() => document.querySelector('[data-testid=diag-text]').value);
  check(/Build: desktop app/.test(preview), 'the preview says desktop app', (preview.match(/Build:[^\n]*/) || [''])[0]);
  await shot('1-filled');
  await page.click('[data-testid=rp-send]');
  await page.waitForSelector('[data-testid=rp-result]', { timeout: 30000 });
  const res = await ev(() => document.querySelector('[data-testid=rp-result]').textContent);
  const id = (res.match(/report number is ([A-Za-z0-9]{10})/) || [])[1];
  check(!!id, 'sent from the desktop app', res);
  await shot('2-sent');
  if (id) {
    const full = await owner('/api/owner/reports/' + id);
    check(full.description === 'Desktop send test.\nSecond line.' && full.build === 'desktop app', 'the Worker holds it as written', `${full.build}, ${full.version}, ${full.os}`);
    check(preview.endsWith(full.diagnostics), 'the diagnostics are the ones shown (with the log lines)');
    const c = await owner(`/api/owner/reports/${id}/circuit`);
    check(c.name === 'rc exe test.bsc' && JSON.parse(c.text).parts.length === 4, 'the circuit arrived', c.name);
    const s = await owner(`/api/owner/reports/${id}/screenshot`);
    const shown = await ev(() => document.querySelector('[data-testid=rp-shot-img]').src);
    check(shown === `data:${s.type};base64,${s.data}`, 'the picture sent is the one shown', `${s.type}, ${s.data.length} base64 characters`);
  }
} finally {
  await close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
