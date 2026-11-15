// The Analysis toolbar row with a run made with the Newton predictor, at the window minimum 1024x640 and the default 1600x1000,
// with both side panels shown and with them hidden. Checks: every item of the row lies inside the row and the window, the
// predictor chip shows its whole text (no ellipsis), and the layout audit (tools/ui-audit/checks.js) finds nothing in the row.
//   python tools/qa/real-exe.py --exe <harness exe> --scratch <dir> [--identifier I --port P] -- node tools/qa/an-toolbar-exe.mjs
// Screenshots go to $BS_SHOTS (default target/qa) as an-toolbar-<size>-<panels>.png (the whole window and the row alone).
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './lib.mjs';
import { open } from './qa-target.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const CHECKS = fs.readFileSync(path.join(root, 'tools', 'ui-audit', 'checks.js'), 'utf8');
const SHOTS = process.env.BS_SHOTS || 'target/qa';
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { page, boot, close } = await open({ width: 1600, height: 1000 });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
await boot();
// BS_CSS=<file>: extra CSS put in the page first (to try a layout before a build)
if (process.env.BS_CSS) await page.addStyleTag({ content: fs.readFileSync(process.env.BS_CSS, 'utf8') });
const noToasts = async () => { for (let i = 0; i < 40 && await ev(() => !!document.querySelector('.toasts .toast')); i++) { await ev(() => document.querySelectorAll('.toasts .toast').forEach(t => t.click())); await sleep(150); } };

const DIVIDER = {
  bsc: 1, name: 'divider', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, start: 'rest', simulate: { stop: 2e-3 } },
  parts: [
    { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } },
    { id: 'R1', type: 'res', pins: [[0, 0], [8, 0]], p: { r: 1000 } },
    { id: 'R2', type: 'res', pins: [[8, 0], [8, 4]], p: { r: 1000 } },
    { id: 'GND1', type: 'gnd', pins: [[0, 4]] },
  ],
  wires: [[0, 4, 8, 4]], labels: [{ name: 'OUT', at: [8, 0] }], probes: [{ label: 'V OUT', kind: 'v', at: [8, 0] }],
};
const waitIdle = async () => { for (let i = 0; i < 300 && await ev(() => window.__bs.A.analysisBusy.value); i++) await sleep(200); await sleep(600); };
const hidden = () => ev(() => [...document.querySelector('.app').classList].filter(c => c.startsWith('hide-')).map(c => c.slice(5)));
const setPanels = async show => {
  for (const [pane, cmd] of [['lib', 'view.hideLibrary'], ['side', 'view.hideInspector']]) {
    const h = (await hidden()).includes(pane);
    if (h === show) { await ev(c => window.__bs.run(c), cmd); await sleep(200); }
  }
};

// the predictor on, then a transient: the run's header gets the chip
await ev(d => window.__bs.openDocJson(d, 'divider'), DIVIDER); await sleep(800);
let pred = false;
for (let i = 0; i < 2 && !pred; i++) {
  await ev(() => window.__bs.run('sim.predictor'));
  await ev(() => window.__bs.runAnalysis('tran')); await waitIdle();
  await ev(() => window.__bs.run('view.analysis')); await sleep(600);
  pred = await ev(() => !!document.querySelector('[data-testid="predictor-note"]'));
}
check(pred, 'the run made with the predictor shows the predictor chip');

const row = () => ev(() => {
  const bar = document.querySelector('[data-testid="predictor-note"]')?.parentElement ?? document.querySelector('.an-tools');
  if (!bar) return null;
  const br = bar.getBoundingClientRect(), vw = document.documentElement.clientWidth;
  const items = [...bar.children].map(el => { const r = el.getBoundingClientRect(); return { cls: el.className || el.tagName, text: (el.textContent || '').trim().slice(0, 50), l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), sw: el.scrollWidth, cw: el.clientWidth, shown: r.width > 0 }; });
  const chip = document.querySelector('[data-testid="predictor-note"]');
  return { cls: bar.className, left: Math.round(br.left), right: Math.round(br.right), sw: bar.scrollWidth, cw: bar.clientWidth, vw, items,
    chip: chip ? { text: chip.textContent, title: chip.title, cut: chip.scrollWidth > chip.clientWidth + 1, r: Math.round(chip.getBoundingClientRect().right) } : null };
});

for (const [w, h] of [[1024, 640], [1600, 1000]]) {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 }); await sleep(300);
  for (const show of [true, false]) {
    await setPanels(show); await sleep(400);
    const tag = `${w}x${h} ${show ? 'panels shown' : 'panels hidden'}`;
    const r = await row();
    console.log(tag, JSON.stringify(r));
    await noToasts();
    const name = `an-toolbar-${w}x${h}-${show ? 'panels' : 'nopanels'}`;
    await page.screenshot({ path: path.join(SHOTS, name + '.png') });
    if (r) {
      await page.screenshot({ path: path.join(SHOTS, name + '-row.png'), clip: { x: Math.max(0, r.left), y: await ev(c => document.querySelector('.' + c.split(' ')[0]).getBoundingClientRect().top, r.cls) - 4, width: Math.min(r.vw, r.right) - Math.max(0, r.left), height: 46 } });
      check(!!r.chip && !r.chip.cut, `${tag}: the predictor chip shows its whole text`, JSON.stringify(r.chip));
      check(r.sw <= r.cw + 1, `${tag}: the row does not run past its own width`, `scroll ${r.sw} > client ${r.cw}`);
      const out = r.items.filter(i => i.shown && (i.r > r.right + 1 || i.r > r.vw + 1));
      check(!out.length, `${tag}: every item lies inside the row and the window`, JSON.stringify(out));
      check(/Newton predictor/.test(r.chip?.title ?? ''), `${tag}: the chip's tooltip has the whole note and its detail`);
    }
    const probs = await ev(src => { if (!window.__uiAuditRaw) (0, eval)(src); return window.__uiAudit([]); }, CHECKS);
    const mine = probs.filter(p => /an-tools|an-pred|an-cap|an-hint/.test(p.where));
    check(!mine.length, `${tag}: the layout audit finds nothing in the toolbar row`, JSON.stringify(mine.slice(0, 3)));
  }
}
// leave the app as found: predictor off, panels shown, default size
await setPanels(true);
if (pred) await ev(() => window.__bs.run('sim.predictor'));
await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await close();
process.exit(fails ? 1 : 0);
