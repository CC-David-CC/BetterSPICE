// Browser mode end to end (src-tauri/src/browser.rs, ui/src/shell/browserMode.ts): the real app started with --browser on
// a hidden desktop, its page loaded in a headless Chrome. Never the user's browser (BSPICE_BROWSER_NO_OPEN) or settings
// (real-exe.py points APPDATA at the scratch folder).
//
//   python tools/qa/real-exe.py --exe <harness exe> --scratch D:/BetterSPICE-temp/bm-s --identifier <id> --port <cdp>
//     --args=--browser --env BSPICE_BROWSER_PORT=47890 --env BSPICE_BROWSER_NO_OPEN=1 --env BSPICE_BROWSER_IDLE_S=6
//     --env BSPICE_TEST_DIALOG_FILE=D:/BetterSPICE-temp/bm-s/q.txt --env BSPICE_PORT=1 -- node tools/qa/browser-mode.mjs <exe>
//
// Checks: the refusals (no token, wrong Host, foreign Origin, wrong live token), the page (token out of the address bar,
// the shim in place), commands (examples list, a native Simulate with its binary reply, an ngspice run of a vendor
// model, Save as through the dialog command), an event through the stream (file watcher), the native live engine, a
// second launch that only reuses the first, and the quit after the last tab closed. Writes a screenshot.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { root, sleep, SCRATCH } from './real-exe-lib.mjs';

const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EXE = process.argv[2];
const OUT = process.env.BM_OUT ?? path.join(SCRATCH, 'out');
fs.mkdirSync(OUT, { recursive: true });
const cfg = path.join(SCRATCH, 'appdata', 'BetterSPICE');

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };

// the app writes its port and token once the server is up
let port = 0, token = '';
for (let i = 0; i < 120 && !port; i++) {
  try { port = JSON.parse(fs.readFileSync(path.join(cfg, 'browser.json'), 'utf8')).port; token = fs.readFileSync(path.join(cfg, 'browser-token'), 'utf8').trim(); } catch { await sleep(500); }
}
if (!port) { console.log('FAIL  the app never wrote browser.json'); process.exit(1); }
console.log(`browser mode on port ${port}`);

function raw({ method = 'GET', p, headers = {}, body }) {
  return new Promise((ok, fail) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, agent: false, headers: { Host: `127.0.0.1:${port}`, Connection: 'close', ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers } }, res => {
      const chunks = [];
      res.on('data', c => { chunks.push(c); if (res.headers['content-type']?.includes('event-stream')) { res.destroy(); ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }); } });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      res.on('error', () => ok({ status: res.statusCode, headers: res.headers, body: '' }));
    });
    r.on('error', fail);
    if (body) r.write(body);
    r.end();
  });
}
const ping = async () => (await raw({ p: '/bs-ping', headers: { 'X-BS-Token': token } })).body;
const json = { 'Content-Type': 'application/json' };

// ---- refusals
check('a command without the token is refused', (await raw({ method: 'POST', p: '/ipc/app_info', headers: json, body: '{}' })).status === 403);
check('a wrong Host is refused (DNS rebinding)', (await raw({ method: 'POST', p: '/ipc/app_info', headers: { ...json, Host: `evil.example:${port}`, 'X-BS-Token': token }, body: '{}' })).status === 403);
check('a foreign Origin is refused', (await raw({ method: 'POST', p: '/ipc/app_info', headers: { ...json, Origin: 'http://evil.example', 'X-BS-Token': token }, body: '{}' })).status === 403);
check('the event stream needs the token', (await raw({ p: '/events' })).status === 403);
check('the live engine needs the token', (await raw({ method: 'POST', p: `/bslive/${'0'.repeat(64)}/new`, body: '{}' })).status === 403);
const info = await raw({ method: 'POST', p: '/ipc/app_info', headers: { ...json, 'X-BS-Token': token }, body: '{}' });
let ver = '';
try { ver = JSON.parse(info.body).version; } catch { /* checked below */ }
check('a command with the token answers (app_info)', info.status === 200 && !!ver, `version ${ver}`);
const bad = await raw({ method: 'POST', p: '/ipc/no_such_command', headers: { ...json, 'X-BS-Token': token }, body: '{}' });
check('an unknown command is an error, not a hang', bad.status === 200 && 'x-bs-error' in bad.headers, bad.body.slice(0, 80));
const page0 = await raw({ p: '/' });
check('the page is served with a security policy and no framing', page0.status === 200 && /frame-ancestors 'none'/.test(page0.headers['content-security-policy'] ?? '') && page0.headers['x-frame-options'] === 'DENY');

// ---- a second launch: only reuses the running one
if (EXE) {
  const t0 = Date.now();
  const code = await new Promise(ok => {
    const c = spawn(EXE, ['--browser'], { env: { ...process.env, APPDATA: path.join(SCRATCH, 'appdata'), BSPICE_BROWSER_NO_OPEN: '1', BSPICE_PORT: '1' }, stdio: 'ignore' });
    const k = setTimeout(() => { c.kill(); ok('timeout'); }, 20000);
    c.on('exit', x => { clearTimeout(k); ok(x); });
  });
  check('a second --browser launch reuses the running one and exits', code === 0 && Date.now() - t0 < 15000, `exit ${code} after ${Date.now() - t0} ms`);
}

// ---- the page in a browser
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: path.join(SCRATCH, 'chrome'), args: ['--no-first-run', '--no-default-browser-check', '--window-size=1600,1000'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
const errors = [], calls = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/ipc/')) calls.push(u.pathname.slice(5)); });
await page.goto(`http://127.0.0.1:${port}/?e2e=1&bs=${token}`, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 90000 });
await sleep(1500);
await page.evaluate(() => { for (const b of document.querySelectorAll('button')) if (/^(Not now|Skip|Close)$/.test(b.textContent.trim())) b.click(); });
const st = await page.evaluate(() => ({ url: location.href, mode: document.documentElement.dataset.browserMode, shim: !!window.__TAURI_INTERNALS__ && !!window.__BS_BROWSER__ }));
check('the page runs in browser mode (the shim in place)', st.mode === '1' && st.shim);
check('the token is gone from the address bar', !/bs=/.test(st.url), st.url);

const ex = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('list_examples').then(l => l.length, e => String(e)));
check('the examples list comes from the app', typeof ex === 'number' && ex > 100, `${ex} examples`);

// a native Simulate: simulate_packed answers raw bytes
async function run(file, kind, ms) {
  calls.length = 0;
  await page.evaluate(f => window.__bs.openExamplePath(f), file);
  await sleep(1500);
  await page.evaluate(k => window.__bs.runAnalysis(k).catch(() => {}), kind);
  const t0 = Date.now();
  let a = null;
  while (Date.now() - t0 < ms) {
    a = await page.evaluate(() => window.__bs.analysis());
    if (a.kind || a.error) break;
    await sleep(500);
  }
  return { a, calls: [...new Set(calls)] };
}
const tran = await run('filters/rc-low-pass.bsc', 'tran', 60000);
check('Simulate runs in the app (transient, binary reply)', tran.a?.kind === 'tran' && !tran.a.error && tran.calls.some(c => /^simulate/.test(c)), `${JSON.stringify(tran.a?.error ?? null).slice(0, 120)}; calls ${tran.calls.join(' ')}`);
await page.screenshot({ path: path.join(OUT, 'browser-mode-analysis.png') });

const ng = await run('vendor-chip-regulators/hv-buck-tps54160-48v-5v-loop-measured.bsc', 'op', 120000);
const ngRes = await page.evaluate(() => { const r = window.__bs.A?.analysisResult?.value; return r ? { engine: r.engine ?? r.res?.engine ?? r.result?.engine ?? null, keys: Object.keys(r).slice(0, 12) } : null; });
check('a vendor model runs in ngspice through the app', ng.a?.kind === 'op' && !ng.a.error && ng.calls.some(c => /^simulate/.test(c)), `${JSON.stringify(ngRes)}; error ${JSON.stringify(ng.a?.error ?? null).slice(0, 160)}`);

// Save as: the native Save dialog command, answered by the harness queue file
const target = path.join(SCRATCH, 'saved', 'browser-saved.bsc');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.rmSync(target, { force: true });
const q = process.env.BSPICE_TEST_DIALOG_FILE ?? path.join(SCRATCH, 'q.txt');
fs.writeFileSync(q, target + '\n');
await page.evaluate(() => window.__bs.openExamplePath('filters/rc-low-pass.bsc'));
await sleep(1000);
await page.evaluate(() => window.__bs.run('file.saveAs'));
let saved = null;
for (let i = 0; i < 40 && !saved; i++) { try { saved = JSON.parse(fs.readFileSync(target, 'utf8')); } catch { await sleep(250); } }
check('Save as writes the file through the app', !!saved && Array.isArray(saved.parts) && saved.parts.length > 0, saved ? `${saved.parts.length} parts` : 'no file');

// an event through the stream: the file watcher
const watched = path.join(SCRATCH, 'saved', 'watched.bsc');
fs.copyFileSync(target, watched);
await page.evaluate(async w => {
  const I = window.__TAURI_INTERNALS__;
  window.__bmEvents = [];
  await I.invoke('plugin:event|listen', { event: 'file://changed', target: { kind: 'Any' }, handler: I.transformCallback(e => window.__bmEvents.push(e)) });
  await I.invoke('watch_file', { path: w });
}, watched);
await sleep(800);
const text = fs.readFileSync(watched, 'utf8');
fs.writeFileSync(watched, text.replace('"bsc"', '"bsc" ').replace(/\s*$/, '\n\n'));
let ev = [];
for (let i = 0; i < 40 && !ev.length; i++) { await sleep(250); ev = await page.evaluate(() => window.__bmEvents); }
check('an app event reaches the page (file://changed)', ev.length > 0 && ev[0].event === 'file://changed', ev.length ? String(ev[0].payload?.path ?? '').slice(-40) : 'none');
await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('unwatch_file'));

// the native live engine (heavy circuits): forced on, then a circuit runs live
await page.evaluate(() => localStorage.setItem('bs.liveNative', 'on'));
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 90000 });
await sleep(1000);
const live0 = Number(/live=(\d+)/.exec(await ping())?.[1] ?? 0);
await page.evaluate(() => window.__bs.openExamplePath('filters/rc-low-pass.bsc'));
await sleep(1200);
await page.evaluate(() => { window.__bs.run('view.schematic'); window.__bsState.S.play(); });
await sleep(4000);
const live1 = Number(/live=(\d+)/.exec(await ping())?.[1] ?? 0);
const simT = await page.evaluate(() => window.__bsState.S.simTime?.peek?.() ?? null);
check('the native live engine runs behind /bslive', live1 > live0, `${live1 - live0} calls, sim time ${simT}`);
await page.screenshot({ path: path.join(OUT, 'browser-mode-live.png') });
await page.evaluate(() => localStorage.removeItem('bs.liveNative'));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const tabs = /tabs=(\d+)/.exec(await ping())?.[1];
check('the app counts the open tab', tabs === '1', `tabs=${tabs}`);

// the last tab closes: the app quits after its idle time
await browser.close();
const pid = Number(process.env.BS_PID);
let gone = false;
const tq = Date.now();
for (let i = 0; i < 60 && !gone; i++) {
  await sleep(500);
  try { process.kill(pid, 0); } catch { gone = true; }
}
check('the app quits after the last tab closed', gone && !fs.existsSync(path.join(cfg, 'browser.json')), gone ? `${Math.round((Date.now() - tq) / 1000)} s` : 'still running');

const failed = results.filter(r => !r.ok);
fs.writeFileSync(path.join(OUT, 'browser-mode.json'), JSON.stringify({ port, version: ver, results }, null, 1));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
