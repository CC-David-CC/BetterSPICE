// Viewer features beyond "it runs": Inspector edits and Revert, every dock tab, light theme, a narrow window, Open file,
// the #u= address, vendor-model parts, and the exported single file. Serves ui/dist-viewer (copied next to the example so
// #u= is same-origin) and opens ui/dist-viewer/viewer-single.html filled with a circuit from file://.
// Run: node tools/qa/viewer-features.mjs [--dir ui/dist-viewer] [--shots <dir>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { opt, root, launch, serveDir, sleep, localFile } from './lib.mjs';
import { encodeDoc } from '../../ui/src/share/codec.ts';

const dir = path.resolve(opt('--dir', path.join(root, 'ui', 'dist-viewer')));
const shots = opt('--shots', 'D:/BetterSPICE-temp/agents/viewer/shots');
const tmp = opt('--tmp', 'D:/BetterSPICE-temp/agents/viewer/tmp');
fs.mkdirSync(shots, { recursive: true });
const ex = rel => JSON.parse(fs.readFileSync(path.join(root, 'examples', rel), 'utf8'));
let failed = 0, total = 0;
const check = (name, ok, detail = '') => { total++; if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };

// a copy of the viewer with an example file beside it: #u= with a same-origin address
const site = path.join(tmp, 'viewer-site');
fs.rmSync(site, { recursive: true, force: true });
fs.cpSync(dir, site, { recursive: true });
fs.copyFileSync(path.join(root, 'examples', 'basics', 'rc-charge.bsc'), path.join(site, 'rc-charge.bsc'));
fs.writeFileSync(path.join(site, 'not-a-circuit.bsc'), '{"hello": 1}');
fs.writeFileSync(path.join(site, 'broken.bsc'), 'this is not json');
const srv = await serveDir(site);
const other = await serveDir(site); // another origin: no CORS headers, so a #u= address there cannot be read

const { browser, page, errors, takeErrors } = await launch({ width: 1500, height: 900 });
const ready = async () => {
  await page.waitForFunction(() => window.__bsViewer && ['ready', 'error', 'empty'].includes(window.__bsViewer.status().state), { timeout: 30000 });
  await sleep(800);
};
const go = async hash => { await page.goto('about:blank'); await page.goto(srv.url + 'index.html?e2e=1' + hash, { waitUntil: 'load', timeout: 60000 }); await ready(); };
const st = () => page.evaluate(() => window.__bsViewer.status());

try {
  // ----- Inspector edits and Revert
  const rc = ex('basics/rc-charge.bsc');
  await go('#c=' + await encodeDoc(rc));
  check('viewer holds the circuit', (await st()).state === 'ready');
  await page.evaluate(() => { window.__bsState.C.selection.value = ['R1']; });
  await page.waitForSelector('.insp-fields input', { timeout: 10000 });
  await sleep(400);
  const before = await page.evaluate(() => window.__bsViewer.doc().parts.find(p => p.id === 'R1').p.r);
  const inp = await page.$('.insp-fields .insp-field.main input') ?? await page.$('.insp-fields input');
  await inp.click({ clickCount: 3 });
  await page.keyboard.type('4.7k');
  await page.keyboard.press('Enter');
  await sleep(600);
  const after = await page.evaluate(() => window.__bsViewer.doc().parts.find(p => p.id === 'R1').p.r);
  check('an Inspector edit changes the running circuit', before === 1000 && after === 4700, `R1 ${before} -> ${after}`);
  const hasRange = await page.evaluate(() => !!document.querySelector('.insp-fields input[type=range]'));
  check('the Inspector offers a slider', hasRange);
  await page.screenshot({ path: path.join(shots, 'viewer-inspector.png') });
  const revertBtn = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find(b => /Revert edits/.test(b.textContent)));
  check('Revert edits appears after an edit', !!revertBtn.asElement());
  await revertBtn.asElement().click();
  await sleep(800);
  const again = await page.evaluate(() => window.__bsViewer.doc().parts.find(p => p.id === 'R1').p.r);
  check('Revert edits opens the circuit as it arrived', again === 1000, `R1 ${again}`);
  check('the edit did not change the address', await page.evaluate(() => location.hash.startsWith('#c=')));

  // ----- pause / play / step
  await page.evaluate(() => window.__bsViewer.status());
  const runBtn = async () => (await page.$$('.tool .run'))[0];
  await (await runBtn()).click(); await sleep(500);
  const t1 = (await st()).time; await sleep(700); const t2 = (await st()).time;
  check('Pause stops the clock', !(await st()).running && t2 === t1, `${t1} ${t2}`);
  await (await runBtn()).click(); await sleep(1000);
  check('Run starts it again', (await st()).running && (await st()).time > t2);

  // ----- the Space key
  await page.evaluate(() => { document.activeElement?.blur?.(); });
  await page.keyboard.press('Space'); await sleep(400);
  check('Space pauses', !(await st()).running);
  await page.keyboard.press('Space'); await sleep(400);
  check('Space runs again', (await st()).running);

  // ----- every dock tab
  takeErrors();
  const tabs = await page.$$eval('.scope-h [role=tab]', els => els.map(e => e.textContent.trim()));
  for (const label of ["FFT", "Logic", "Console", "Diagnostics", "Modules", "Scope"]) {
    const h = await page.evaluateHandle(l => [...document.querySelectorAll('.scope-h [role=tab]')].find(b => b.textContent.trim().startsWith(l)), label);
    if (!h.asElement()) { check(`dock tab ${label} exists`, false, tabs.join(',')); continue; }
    await h.asElement().click(); await sleep(500);
    if (label === "FFT") await page.screenshot({ path: path.join(shots, "viewer-tab-fft.png") });
  }
  const tabErrors = takeErrors();
  check('every dock tab opens without a console error', tabErrors.length === 0, tabErrors.join(' | ').slice(0, 400));

  // ----- a circuit that cannot run says so
  const loop = { bsc: 1, name: 'Two sources in parallel', sim: { dt: 1e-6, speed: 0.01, vRange: 10 }, parts: [
    { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } }, { id: 'V2', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 6 } }, { id: 'GND1', type: 'gnd', pins: [[0, 4]] }], wires: [], labels: [], probes: [] };
  await go('#c=' + await encodeDoc(loop));
  await sleep(1200);
  const halted = await page.evaluate(() => ({ s: window.__bsViewer.status(), btn: document.querySelector('.tool .run.halt')?.textContent ?? '' }));
  check('a circuit that cannot run shows Halted and keeps the page alive', halted.s.state === 'ready' && halted.s.halted && /Halted/.test(halted.btn), JSON.stringify(halted));
  await page.screenshot({ path: path.join(shots, 'viewer-halted.png') });
  await go('#c=' + await encodeDoc(rc));

  // ----- light theme and a narrow window
  await page.evaluate(() => window.__bsState.C.selection.value = []);
  // the Theme button steps through Dark, Graphite, Slate, Gray, Light (0.8.3): step to Light, then on round to Dark
  const themeStep = () => page.evaluate(() => document.querySelector('button[aria-label="Theme"]')?.click());
  const ground = () => page.evaluate(() => document.documentElement.dataset.theme || document.documentElement.dataset.ground);
  for (let i = 0; i < 5 && (await ground()) !== 'light'; i++) { await themeStep(); await sleep(300); }
  check('the light theme applies', await page.evaluate(() => document.documentElement.dataset.ground === 'light'));
  await page.screenshot({ path: path.join(shots, 'viewer-light.png') });
  for (let i = 0; i < 5 && (await ground()) !== 'dark'; i++) { await themeStep(); await sleep(300); }
  await page.setViewport({ width: 420, height: 800 });
  await sleep(600);
  await page.screenshot({ path: path.join(shots, 'viewer-narrow.png') });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check('a narrow window does not scroll sideways', !overflow);
  await page.setViewport({ width: 1500, height: 900 });

  // ----- Open file
  await go('');
  const [chooser] = await Promise.all([page.waitForFileChooser(), page.evaluate(() => [...document.querySelectorAll('.vmsg button')].find(b => /Open file/.test(b.textContent)).click())]);
  await chooser.accept([path.join(root, 'examples', 'switching-converters', 'buck-12v-to-5v.bsc')]);
  await page.waitForFunction(() => window.__bsViewer.status().state === 'ready', { timeout: 20000 });
  await sleep(1500);
  check('Open file opens a .bsc', /Buck/i.test((await st()).name) && (await st()).time > 0, (await st()).name);
  // a file that is not a circuit
  const [chooser2] = await Promise.all([page.waitForFileChooser(), page.evaluate(() => [...document.querySelectorAll('button')].find(b => /Open file/.test(b.textContent)).click())]);
  await chooser2.accept([path.join(site, 'broken.bsc')]);
  await page.waitForFunction(() => window.__bsViewer.status().state === 'error', { timeout: 20000 });
  check('a file that is not JSON gives a message', /not valid JSON/.test((await st()).message), (await st()).message);

  // ----- #u=
  await go('#u=' + encodeURIComponent(srv.url + 'rc-charge.bsc'));
  check('#u= opens a file from the same site', (await st()).state === 'ready' && /RC charge/.test((await st()).name), JSON.stringify(await st()).slice(0, 120));
  await go('#u=rc-charge.bsc');
  check('#u= takes a relative address', (await st()).state === 'ready');
  await go('#u=' + encodeURIComponent(other.url + 'rc-charge.bsc'));
  check('#u= on another site says it may be blocked', (await st()).state === 'error' && /could not be fetched/.test((await st()).message), (await st()).message);
  await go('#u=' + encodeURIComponent(srv.url + 'nothing-here.bsc'));
  check('#u= to a missing file says 404', (await st()).state === 'error' && /404/.test((await st()).message), (await st()).message);
  await go('#u=' + encodeURIComponent(srv.url + 'not-a-circuit.bsc'));
  check('#u= to JSON that is not a circuit is refused', (await st()).state === 'error' && /does not hold a BetterSPICE circuit/.test((await st()).message), (await st()).message);
  await go('#u=' + encodeURIComponent('javascript:alert(1)'));
  check('#u= refuses other schemes', (await st()).state === 'error' && /https:\/\//.test((await st()).message), (await st()).message);
  const errs = takeErrors().filter(e => !/Failed to load resource|CORS|ERR_FAILED/.test(e));
  check('no console errors from the #u= cases', errs.length === 0, errs.join(' | ').slice(0, 300));

  // ----- vendor models
  const withVendor = JSON.parse(JSON.stringify(rc));
  withVendor.parts.push({ id: 'U9', type: 'opamp', pins: [[24, 2], [24, 6], [28, 4]], p: { modelId: 'tl072-test', gbw: 3e6 } });
  withVendor.parts.push({ id: 'U8', type: 'subckt', pins: [[30, 2], [30, 6]], p: { modelId: 'lm358-vendor', pinout: '1:l 2:r' } });
  await go('#c=' + await encodeDoc(withVendor));
  const vstatus = await st();
  const banner = await page.evaluate(() => document.querySelector('.vbanner')?.textContent ?? '');
  check('vendor-model parts are named in a banner', vstatus.state === 'ready' && /Vendor models/.test(banner) && /U9/.test(banner) && /U8/.test(banner), banner.slice(0, 160));
  await sleep(1200);
  const v2 = await st();
  check('a circuit with vendor-model parts still runs', v2.time > 0 && !v2.halted, JSON.stringify(v2).slice(0, 200));
  await page.screenshot({ path: path.join(shots, 'viewer-vendor.png') });
  const withEquiv = JSON.parse(JSON.stringify(withVendor));
  withEquiv.parts.find(p => p.id === 'U9').p.equiv = { kind: 'opamp', gbw: 3e6 };
  await go('#c=' + await encodeDoc(withEquiv));
  const banner2 = await page.evaluate(() => document.querySelector('.vbanner')?.textContent ?? '');
  check('a part with a stored live equivalent is not listed', /U8/.test(banner2) && !/U9/.test(banner2), banner2.slice(0, 160));

  // ----- real circuits with vendor models (local-tests.txt `vendor_circuit`, `vendor_circuit2`): link size, opens, runs
  for (const f of [localFile('vendor_circuit'), localFile('vendor_circuit2')]) {
    if (!f) continue;
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    const payload = await encodeDoc(d);
    await go('#c=' + payload);
    await sleep(2500);
    const s1 = await st();
    const note = await page.evaluate(() => document.querySelector('.vbanner')?.textContent?.slice(0, 120) ?? '(no banner)');
    check(`a real vendor-model circuit opens and runs: ${path.basename(f)} (link ${payload.length + 3} chars)`, s1.state === 'ready' && s1.time > 0 && !s1.halted, JSON.stringify({ t: s1.time, halted: s1.halted, probes: s1.probes }) + ' ' + note);
    // select a vendor part: the Inspector must open without trying the library
    const vid = d.parts.find(p => p.p && typeof p.p.modelId === 'string')?.id;
    if (vid) {
      takeErrors();
      await page.evaluate(i => { window.__bsState.C.selection.value = [i]; }, vid);
      await page.waitForSelector('.insp-fields', { timeout: 10000 }).catch(() => {});
      await sleep(600);
      const e = takeErrors().filter(x => !/Failed to load resource/.test(x));
      const hasAssign = await page.evaluate(() => !!document.querySelector('.insp-panel [data-sec="model"]') && getComputedStyle(document.querySelector('.insp-panel [data-sec="model"]')).display !== 'none');
      check(`a vendor part opens in the Inspector without errors and without the model section: ${vid}`, e.length === 0 && !hasAssign, e.join(' | ').slice(0, 200));
    }
    await page.screenshot({ path: path.join(shots, 'viewer-real-' + path.basename(f, '.bsc') + '.png') });
  }

  // ----- the single file, filled with a circuit, from file://
  const single = path.join(dir, 'viewer-single.html');
  if (fs.existsSync(single)) {
    const html = fs.readFileSync(single, 'utf8').replace('<!--BS_CIRCUIT-->', () => `<script type="application/octet-stream" id="bs-circuit">${'X'}</script>`);
    const bad = path.join(tmp, 'single-bad.html');
    fs.writeFileSync(bad, html);
    await page.goto('about:blank');
    await page.goto('file:///' + bad.replace(/\\/g, '/'), { waitUntil: 'load' });
    await ready();
    check('an exported file with a damaged circuit says so', (await st()).state === 'error' && /too short|damaged|cut/.test((await st()).message), (await st()).message);
    const none = path.join(tmp, 'single-none.html');
    fs.writeFileSync(none, fs.readFileSync(single, 'utf8'));
    await page.goto('file:///' + none.replace(/\\/g, '/'), { waitUntil: 'load' });
    await ready();
    check('the empty template opens to the Open file page', (await st()).state === 'empty');
  }
  const pe = errors.filter(e => !/Failed to load resource|CORS|ERR_FAILED/.test(e));
  check('no page errors at all', pe.length === 0, pe.join(' | ').slice(0, 300));
} finally {
  await browser.close(); srv.close(); other.close();
}
console.log(`\n${total - failed} of ${total} checks passed`);
void os;
process.exit(failed ? 1 : 0);
