// V5 (1.0.0): display scaling on the real desktop exe. Windows gives an app on a 125 % or 150 % display a WebView2
// rasterization scale of 1.25 or 1.5; the hidden test desktop is always at 100 %, so a harness exe (cargo feature
// test-dialogs) takes BSPICE_TEST_SCALE and sets that scale on its WebView2 controller (src-tauri/src/testdialog.rs).
// The window gets the size it has on such a screen through its own saved placement (window.json, seeded with --seed).
// One start per screen:
//
//   python tools/qa/dpi-scale-exe.py --exe <harness exe> [--screens 1.25:1920x1080,1.5:1920x1080,1.25:2560x1440,1.5:2560x1440]
//
// tools/qa/dpi-scale-exe.py seeds the window to the screen's work area (the taskbar is 48 px at 100 %, scaled) and runs this
// with BS_DPI_SCALE / BS_DPI_SCREEN / BS_DPI_WINDOW. Checks, at that scale:
//   * the page really is scaled: devicePixelRatio is the scale, CSS width = window width / scale
//   * nothing is cut off, overlaps or is clipped (tools/ui-audit/checks.js, the B3-15 audit) on the main window, the menus,
//     the palette, Examples, Keyboard shortcuts, About, a transient in the Analysis view, the scope dock and the Inspector
//   * every visible canvas (schematic, scope, plots) draws at the device resolution, so lines and text are sharp
//   * a click lands where it is drawn: a click on R1's body in the schematic selects R1
// Prints PASS / FAIL lines, ends with ALL PASS or "n FAILED". Screenshots: <scratch>/dpi-<scale>-<screen>-<scene>.png
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, SCRATCH, root } from './real-exe-lib.mjs';

const SCALE = Number(process.env.BS_DPI_SCALE), SCREEN = process.env.BS_DPI_SCREEN ?? '';
const WIN = (process.env.BS_DPI_WINDOW ?? '').split('x').map(Number);
if (!(SCALE > 0) || WIN.length !== 2) { console.log('run through tools/qa/dpi-scale-exe.py'); process.exit(2); }
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const tag = `${SCALE * 100} % on ${SCREEN}`;
const CHECKS = fs.readFileSync(path.join(root, 'tools', 'ui-audit', 'checks.js'), 'utf8');
const ALLOW = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'ui-audit', 'allow.json'), 'utf8'));

const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState?.C && document.body.innerText.length > 200, { timeout: 90000 });
await sleep(2500);
await ev(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Not now')?.click());
await sleep(500);
const shot = n => page.screenshot({ path: path.join(SCRATCH, `dpi-${SCALE}-${SCREEN}-${n}.png`) }).catch(() => {});

const m = await ev(() => ({ dpr: devicePixelRatio, w: innerWidth, h: innerHeight, ow: outerWidth }));
check(Math.abs(m.dpr - SCALE) < 0.01, `${tag}: the page runs at devicePixelRatio ${SCALE}`, JSON.stringify(m));
check(Math.abs(m.w - WIN[0] / SCALE) <= 2, `${tag}: CSS width = window width / scale (${WIN[0]} / ${SCALE} = ${(WIN[0] / SCALE).toFixed(0)})`, `${m.w} x ${m.h} CSS px`);

const DIVIDER = { bsc: 1, name: 'dpi divider', parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 10 } }, { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 1000 } },
  { id: 'R2', type: 'res', pins: [[16, 10], [16, 14]], p: { r: 1000 } }, { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[16, 14, 10, 14]], labels: [], probes: [{ kind: 'v', at: [16, 10], label: 'OUT' }] };
const reset = async () => {
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await ev(() => window.__bs.run('view.schematic'));
  await ev(d => window.__bs.openDocJson(d, 'dpi divider'), DIVIDER);
  await sleep(1200);
  await ev(() => window.__bs.pause());
};
const SCENES = [
  ['main', null], ['menu-file', 'menu:File'], ['menu-view', 'menu:View'], ['menu-simulate', 'menu:Simulate'], ['menu-help', 'menu:Help'],
  ['palette', 'cmd:palette'], ['examples', 'cmd:examples.open'], ['shortcuts', 'cmd:help.shortcuts'], ['about', 'cmd:help.about'],
  ['inspector-res', 'sel:R1'], ['analysis-tran', 'an:tran'], ['dock-diagnostics', 'fn:demoDiags'],
];
for (const [name, step] of SCENES) {
  try {
    await reset();
    if (step) {
      const [kind, a] = step.split(':');
      if (kind === 'menu') await ev(x => document.querySelector(`[data-menu="${x}"]`)?.click(), a);
      else if (kind === 'cmd') await ev(x => window.__bs.run(x), a);
      else if (kind === 'sel') await ev(x => window.__bs.select([x]), a);
      else if (kind === 'fn') await ev(x => window.__bs[x](), a);
      else if (kind === 'an') { await ev(x => window.__bs.runAnalysis(x), a); await sleep(1500); }
    }
    await sleep(600);
    const probs = await ev((src, allow) => { if (!window.__uiAuditRaw) (0, eval)(src); window.__uiAuditAllow = allow; return window.__uiAudit(); }, CHECKS, ALLOW);
    // N02 (known): at the window minimum the status bar runs out of room once ngspice is found
    const real = probs.filter(p => !/footer\.status/.test(p.where));
    check(!real.length, `${tag}: ${name}: nothing cut off, clipped or overlapping`, real.slice(0, 3).map(p => `[${p.kind}] ${p.where} "${String(p.text).slice(0, 40)}"${p.detail ? ' (' + p.detail + ')' : ''}`).join(' | ') + (real.length > 3 ? ` and ${real.length - 3} more` : ''));
    // canvases at device resolution (a canvas left at its CSS size is drawn blurred by the scale)
    const blurry = await ev(dpr => [...document.querySelectorAll('canvas')].filter(c => { const r = c.getBoundingClientRect(); const cs = getComputedStyle(c); return r.width > 40 && r.height > 20 && cs.visibility !== 'hidden' && cs.display !== 'none'; })
      .map(c => { const r = c.getBoundingClientRect(); return { cls: c.className || c.parentElement?.className || 'canvas', css: `${r.width.toFixed(0)}x${r.height.toFixed(0)}`, px: `${c.width}x${c.height}`, ok: Math.abs(c.width - r.width * dpr) <= Math.max(2, dpr * 2) && Math.abs(c.height - r.height * dpr) <= Math.max(2, dpr * 2) }; })
      .filter(c => !c.ok), SCALE);
    check(!blurry.length, `${tag}: ${name}: every canvas draws at the device resolution`, JSON.stringify(blurry.slice(0, 3)));
    if (['main', 'about', 'analysis-tran', 'menu-file'].includes(name)) await shot(name);
  } catch (e) { check(false, `${tag}: ${name}: scene failed`, String(e.message).slice(0, 160)); }
}
// a click lands where it is drawn: the screen point of R1's middle, from the editor's own view transform
await reset();
await ev(() => window.__bs.select([]));
// the Analysis scene left the Analysis view in front: back to the schematic
await ev(() => window.__bs.run('view.schematic'));
await sleep(500);
await ev(() => window.__bsEditor.fit(false));
await sleep(600);
const pt = await ev(() => {
  const E = window.__bsEditor, C = window.__bsState.C, G = 20;
  const p = C.doc.peek().parts.find(x => x.id === 'R1');
  if (!E?.canvas || !p) return null;
  const r = E.canvas.getBoundingClientRect();
  const wx = (p.pins[0][0] + p.pins[1][0]) / 2, wy = (p.pins[0][1] + p.pins[1][1]) / 2;
  return { x: r.left + E.ox + wx * G * E.scale, y: r.top + E.oy + wy * G * E.scale };
});
if (!pt) console.log('SKIP the click on R1: the editor hook has no world-to-screen transform here');
else {
  await page.mouse.click(pt.x, pt.y);
  await sleep(500);
  const sel = await ev(() => window.__bsState.C.selection.peek());
  check(Array.isArray(sel) && sel.includes('R1'), `${tag}: a click on R1's body selects R1`, `${JSON.stringify(pt)} -> ${JSON.stringify(sel)}`);
}
check(!log.errors.length, `${tag}: no page errors`, log.errors.slice(0, 3).join(' | '));
await browser.disconnect().catch(() => {});
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
