// Viewer check: serve ui/dist-viewer as static files, open share links for several examples, and confirm each one runs
// (the scope history changes, simulated time moves, no console errors). Also: bad links say so, and an exported
// Interactive HTML file runs from a file:// address.
// Run: node tools/qa/viewer-share.mjs [--dir ui/dist-viewer] [--shots D:/BetterSPICE-temp/agents/viewer/shots] [--html <exported.html> ...]
import fs from 'node:fs';
import path from 'node:path';
import { args, opt, has, root, launch, serveDir, sleep } from './lib.mjs';
import { encodeDoc } from '../../ui/src/share/codec.ts';

const dir = path.resolve(opt('--dir', path.join(root, 'ui', 'dist-viewer')));
const shots = opt('--shots', 'D:/BetterSPICE-temp/agents/viewer/shots');
fs.mkdirSync(shots, { recursive: true });
const CASES = [
  ['rc', 'basics/rc-charge.bsc'],
  ['buck', 'switching-converters/buck-12v-to-5v.bsc'],
  ['opamp', 'op-amp-circuits/antilog-amplifier.bsc'],
  ['logic', 'combinational-logic/ripple-carry-adder-4bit.bsc'],
  ['mcu', 'digital-control/mcu-blink.bsc'],
];
const results = [];
let failed = 0;
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };

/** Wait for the viewer to hold a circuit, then read the scope twice a moment apart. */
async function runs(page, label) {
  await page.waitForFunction(() => window.__bsViewer && ['ready', 'error'].includes(window.__bsViewer.status().state), { timeout: 30000 });
  const st = await page.evaluate(() => window.__bsViewer.status());
  if (st.state !== 'ready') return { ok: false, detail: 'state ' + st.state + ': ' + st.message };
  // let the engine start and fill the scope
  await page.waitForFunction(() => window.__bsViewer.status().time > 0, { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  const a = await page.evaluate(() => ({ st: window.__bsViewer.status(), sc: window.__bsViewer.scope() }));
  await sleep(1500);
  const b = await page.evaluate(() => ({ st: window.__bsViewer.status(), sc: window.__bsViewer.scope() }));
  const moved = b.st.time > a.st.time;
  const changing = b.sc.traces.some(t => isFinite(t.min) && isFinite(t.max) && t.max - t.min > 1e-9);
  const hasProbes = b.st.probes > 0;
  const ok = moved && changing && !b.st.halted;
  return { ok, detail: `${label}: engine ${b.st.engine}/${b.st.thread}, t ${a.st.time.toExponential(2)} -> ${b.st.time.toExponential(2)}, traces ${b.sc.traces.length}, n ${b.sc.n}, changing ${changing}, probes ${hasProbes}, halted ${b.st.halted}`, st: b.st };
}

const srv = await serveDir(dir);
console.log('serving', dir, 'at', srv.url);
const { browser, page, errors, takeErrors } = await launch({ width: 1500, height: 900 });
try {
  for (const [id, rel] of CASES) {
    const doc = JSON.parse(fs.readFileSync(path.join(root, 'examples', rel), 'utf8'));
    const payload = await encodeDoc(doc);
    await page.goto(srv.url + 'index.html#c=' + payload, { waitUntil: 'load', timeout: 60000 });
    // a new hash on the same page is a hash change; always start from a clean page
    await page.reload({ waitUntil: 'load' });
    const r = await runs(page, id);
    check(`share link opens and runs: ${id} (${rel}, link ${payload.length + 3} chars)`, r.ok, r.detail);
    const errs = takeErrors();
    check(`no console errors: ${id}`, errs.length === 0, errs.join(' | ').slice(0, 300));
    await page.screenshot({ path: path.join(shots, `viewer-${id}.png`) });
  }

  // the viewer from a sub-folder of a host (relative paths): .../dist-viewer/index.html next to other folders
  {
    const parent = await serveDir(path.dirname(dir));
    const doc = JSON.parse(fs.readFileSync(path.join(root, 'examples', CASES[1][1]), 'utf8'));
    await page.goto('about:blank');
    await page.goto(parent.url + path.basename(dir) + '/index.html#c=' + await encodeDoc(doc), { waitUntil: 'load', timeout: 60000 });
    const r = await runs(page, 'sub-folder');
    check('the viewer runs from a sub-folder of a host', r.ok, r.detail);
    check('no console errors from a sub-folder', takeErrors().length === 0);
    parent.close();
  }

  // bad links: a message, no crash
  const good = await encodeDoc(JSON.parse(fs.readFileSync(path.join(root, 'examples', CASES[0][1]), 'utf8')));
  for (const [id, hash, want] of [
    ['cut', '#c=' + good.slice(0, Math.floor(good.length / 2)), /cut|damaged|checksum/],
    ['changed', '#c=' + good.slice(0, 40) + (good[40] === 'A' ? 'B' : 'A') + good.slice(41), /damaged|checksum|cut/],
    ['empty', '#c=', /no circuit/],
    ['garbage', '#c=%%%', /characters that are not part/],
    ['nonsense', '#hello', /no circuit in it/],
  ]) {
    await page.goto(srv.url + 'index.html' + hash, { waitUntil: 'load' });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__bsViewer, { timeout: 15000 });
    await page.waitForFunction(() => ['error', 'ready'].includes(window.__bsViewer.status().state), { timeout: 15000 }).catch(() => {});
    const st = await page.evaluate(() => window.__bsViewer.status());
    const shown = await page.evaluate(() => document.querySelector('.vmsg.err')?.textContent ?? '');
    check(`bad link (${id}) says what is wrong`, st.state === 'error' && want.test(st.message ?? '') && /did not open/.test(shown), `${st.state}: ${st.message}`);
    check(`bad link (${id}) leaves no console errors`, takeErrors().length === 0);
    if (id === 'cut') await page.screenshot({ path: path.join(shots, 'viewer-bad-link.png') });
  }

  // no hash: the empty page offers to open a file
  await page.goto(srv.url + 'index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__bsViewer, { timeout: 15000 });
  const empty = await page.evaluate(() => document.querySelector('.vmsg')?.textContent ?? '');
  check('page without a link offers Open file', /Open a circuit/.test(empty) && /Open file/.test(empty), empty.slice(0, 80));
  await page.screenshot({ path: path.join(shots, 'viewer-empty.png') });
  check('no console errors on the empty page', takeErrors().length === 0);

  // exported Interactive HTML files from file://
  const htmls = args.flatMap((a, i) => (args[i - 1] === '--html' ? [a] : []));
  for (const h of htmls) {
    const url = 'file:///' + path.resolve(h).replace(/\\/g, '/');
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    const r = await runs(page, path.basename(h));
    check(`exported HTML runs from file://: ${path.basename(h)}`, r.ok, r.detail);
    const errs = takeErrors();
    check(`no console errors (file://): ${path.basename(h)}`, errs.length === 0, errs.join(' | ').slice(0, 300));
    await page.screenshot({ path: path.join(shots, `file-${path.basename(h).replace(/\W+/g, '_')}.png`) });
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
if (has('--json')) fs.writeFileSync(path.join(shots, 'viewer-share-results.json'), JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
