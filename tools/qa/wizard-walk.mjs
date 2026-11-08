// QA: every part type of the Part Wizard through every step, in the built UI (headless, no window).
//   cd ui && npm run build; node tools/qa/wizard-walk.mjs [--only kind,kind] [--shots dir]
// For each of the part types in parts/templates/index.json: start the type, visit all 8 steps empty, fill every field and
// every curve with values that pass, visit all 8 steps again, read the Checks card, and collect page errors, text with
// "undefined" / "NaN" / "[object" in it, and failing checks. Results in target/qa/wizard-walk.json.
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, serveDir, root, opt } from './lib.mjs';

const index = JSON.parse(fs.readFileSync(path.join(root, 'parts/templates/index.json'), 'utf8'));
const only = opt('--only', '') ? opt('--only', '').split(',') : null;
// --dump <dir>: write the part each type builds as <kind>.bspart (crates/bs-parts/tests/walk.rs validates them with the Rust reader)
const dumpDir = opt('--dump', '');
if (dumpDir) fs.mkdirSync(dumpDir, { recursive: true });
const kinds = index.map(e => e.kind).filter(k => !only || only.includes(k));
const STEPS = ['Part type', 'Identity', 'Electrical', 'Pins and package', 'Thermal', 'Curves', 'Model and verify', 'Save'];
// noise the page makes without any wizard in it
const IGNORE = /Failed to load resource|favicon|WebSocket|47800/;

const srv = await serveDir(path.join(root, 'ui', 'dist'));
const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1700, height: 1000 });
await boot('', srv.url);
await ev(() => window.__bs.run('tools.wizard'));
await sleep(1200);
const dlg = '[role="dialog"][aria-label="Part wizard"]';
const tab = async n => { await page.evaluate((d, n) => document.querySelectorAll(`${d} .steps [role=tab]`)[n]?.click(), dlg, n); await sleep(40); };
const dirty = () => page.evaluate(d => {
  const el = document.querySelector(d);
  if (!el) return ['dialog is gone'];
  const txt = el.innerText;
  const bad = [];
  for (const m of txt.matchAll(/.{0,30}(undefined|NaN|\[object|Infinity).{0,30}/g)) bad.push(m[0].replace(/\s+/g, ' '));
  return bad;
}, dlg);
const checks = () => page.evaluate(() => window.__bs.wizChecks());

const results = [];
let fails = 0;
const t0 = Date.now();
for (const kind of kinds) {
  const r = { kind, errors: [], dirty: [], failing: [], warn: 0, steps: 0, curves: 0, ok: true };
  takeErrors();
  try {
    const started = await page.evaluate(k => window.__bs.wizStart(k, 1), kind);
    if (!started) { r.errors.push('wizStart: no such template'); r.ok = false; results.push(r); fails++; continue; }
    await sleep(60);
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1) { await page.evaluate(k => { if (k === 'generic.device') window.__bs.wizSet({ device: 'res' }); window.__bs.wizFill(); }, kind); await sleep(60); }
      for (let n = 0; n < STEPS.length; n++) {
        await tab(n);
        const on = await page.evaluate(d => document.querySelector(`${d} .steps [role=tab][aria-selected=true]`)?.textContent ?? '', dlg);
        if (!on.includes(STEPS[n])) { r.errors.push(`step ${n} did not open (on "${on}")`); continue; }
        r.steps++;
        for (const d of await dirty()) r.dirty.push(`pass ${pass} step ${n}: ${d}`);
      }
    }
    // the curves step has an editor per curve; the editors are there
    await tab(5);
    r.curves = await page.evaluate(d => document.querySelectorAll(`${d} .cv`).length, dlg);
    const want = index.find(e => e.kind === kind) && JSON.parse(fs.readFileSync(path.join(root, 'parts/templates', index.find(e => e.kind === kind).file), 'utf8')).curves?.length;
    if ((want ?? 0) !== r.curves) r.errors.push(`curves step shows ${r.curves} editors, template has ${want}`);
    const cs = await checks();
    r.failing = cs.filter(c => c.level === 'error').map(c => c.text);
    r.warn = cs.filter(c => c.level === 'warn').length;
    // the part builds, and the file loads back as it will be saved
    const bs = await page.evaluate(() => window.__bs.wizBuild());
    if (!bs || bs.kind !== kind) r.errors.push('wizBuild gave ' + (bs?.kind ?? 'nothing'));
    else if (dumpDir) fs.writeFileSync(path.join(dumpDir, kind + '.bspart'), JSON.stringify(bs, null, 2));
    if (!cs.some(c => /Loads back/.test(c.text))) r.errors.push('"Loads back" check missing');
    // a curve of the template is in the file, with its units
    if (want) { const n = Object.keys(bs.curves ?? {}).length; if (n !== want) r.errors.push(`file has ${n} curves, template ${want}`); }
  } catch (e) { r.errors.push('exception: ' + (e.message ?? e)); }
  for (const e of takeErrors()) if (!IGNORE.test(e)) r.errors.push(e);
  r.ok = !r.errors.length && !r.dirty.length && !r.failing.length;
  if (!r.ok) fails++;
  results.push(r);
  if (!r.ok) console.log(`FAIL  ${kind}: ${[...r.errors, ...r.dirty.slice(0, 3), ...r.failing.slice(0, 3)].join(' | ')}`);
}
const sum = { types: results.length, ok: results.filter(r => r.ok).length, steps: results.reduce((a, r) => a + r.steps, 0), curveEditors: results.reduce((a, r) => a + r.curves, 0), seconds: Math.round((Date.now() - t0) / 1000) };
console.log(JSON.stringify(sum));
writeJson('wizard-walk', { sum, results });
await browser.close(); srv.close();
console.log(fails ? `${fails} part types FAILED` : 'all part types passed');
process.exit(fails ? 1 : 0);
