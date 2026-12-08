// View > Interface size (P26): the whole interface at 100 / 120 / 150 % in a 1920 x 1080 window, web and desktop.
//   web:      the slider in View > Interface size… (CSS zoom on <html>, ui/src/shell/uiZoom.ts)
//   desktop:  the webview zoom, emulated (Emulation.setDeviceMetricsOverride: 1920/z x 1080/z CSS px, deviceScaleFactor z)
// Checks at each size: the page is exactly the window (no scroll, nothing cut off); the inspector, dock and status bar
// are inside the window; a click on R1 of rc-charge selects it (the Inspector shows R1); a right-click on R1 opens its
// menu at the mouse; the schematic and scope canvases fill their boxes with a sharp backing store (screen px * dpr);
// the View menu opens under its button; text is larger by the size (menu bar and status bar heights).
//   node tools/qa/interface-size.mjs --dir ui/dist [--shots D:/somewhere] [--mode web|desktop|both] [--plain-zoom]
// --plain-zoom (for the code before P26, which has no web slider): sets `html { zoom }` by hand, to show what a bare
// CSS zoom does without the rest of the work.
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, serveDir, opt, has, root } from './lib.mjs';

const DIR = path.resolve(opt('--dir', path.join(root, 'ui', 'dist')));
const SHOTS = opt('--shots', '');
const MODE = opt('--mode', 'both');
const PLAIN = has('--plain-zoom');
const W = 1920, H = 1080;
const doc = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'basics', 'rc-charge.bsc'), 'utf8'));

const H0 = await launch({ width: W, height: H });
const { page, boot, ev, takeErrors } = H0;
let manual404 = true;
page.on('response', r => { if (r.status() >= 400 && !/BetterSPICE-User-Manual\.pdf$/.test(r.url())) { manual404 = false; console.log('HTTP', r.status(), r.url()); } });
const srv = await serveDir(DIR);
const cdp = await page.createCDPSession();
const shot = async name => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };
const results = [];
let fails = 0;
const check = (where, name, ok, info = '') => { results.push({ where, name, ok, info }); if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${where} ${name}${info ? ' :: ' + info : ''}`); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

await boot('', srv.url);
await ev(d => window.__bsState.C.openDoc(d), doc);
await sleep(700);
await ev(() => window.__bsState.S.play?.());
await sleep(1500);

/** web: the size through the slider (keyboard: Home, then one Right per 10 %), or a bare CSS zoom with --plain-zoom */
async function setWeb(pct) {
  if (PLAIN) {
    await ev(z => { let s = document.getElementById('qa-plain-zoom'); if (!s) { s = document.createElement('style'); s.id = 'qa-plain-zoom'; document.head.appendChild(s); } s.textContent = z === 1 ? '' : `html { zoom: ${z} }`; window.dispatchEvent(new Event('resize')); }, pct / 100);
    await sleep(800);
    return true;
  }
  await ev(() => window.__bs.run('view.interfaceSize'));
  await sleep(300);
  const has = await ev(() => !!document.querySelector('[data-testid="uisize-range"]'));
  if (!has) return false;
  await page.focus('[data-testid="uisize-range"]');
  await page.keyboard.press('Home');
  for (let p = 90; p < pct; p += 10) await page.keyboard.press('ArrowRight');
  await sleep(500);
  await page.keyboard.press('Escape');
  await sleep(600);
  return true;
}

async function measure() {
  return ev(() => {
    const de = document.documentElement, R = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const E = window.__bsEditor, cr = R(E.canvas), hr = R(E.host);
    const sc = document.querySelector('.scope canvas[aria-label="Waveform plot"]');
    return {
      iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, zoom: +(de.currentCSSZoom ?? 1),
      sw: de.scrollWidth, sh: de.scrollHeight, cw: de.clientWidth, ch: de.clientHeight,
      side: R(document.querySelector('.side')), dock: R(document.querySelector('.app > .scope, .scope')), status: R(document.querySelector('.status')),
      menu: R(document.querySelector('.menu')), app: R(document.querySelector('.app')), lib: R(document.querySelector('.lib, .library, aside.lib')),
      ed: { cr, hr, bw: E.canvas.width, bh: E.canvas.height, w: E.w, h: E.h },
      scope: sc ? { r: R(sc), host: R(sc.parentElement), bw: sc.width, bh: sc.height } : null,
      mbtnH: R(document.querySelector('.mbtn'))?.h, mbtnFont: parseFloat(getComputedStyle(document.querySelector('.mbtn')).fontSize),
    };
  });
}

async function checks(where, z) {
  const m = await measure();
  const inside = r => r && r.w > 0 && r.h > 0 && r.l >= -1 && r.t >= -1 && r.r <= m.iw + 1 && r.b <= m.ih + 1;
  check(where, 'page is the window (no scroll, the app frame is the window)', m.sw <= m.cw + 1 && m.sh <= m.ch + 1 && m.app && near(m.app.l, 0, 1) && near(m.app.t, 0, 1) && near(m.app.w, m.iw, 2) && near(m.app.h, m.ih, 2), `scroll ${m.sw}x${m.sh}, client ${m.cw}x${m.ch}, app ${JSON.stringify(m.app)}, zoom ${m.zoom}, window ${m.iw}x${m.ih}`);
  check(where, 'inspector inside the window', inside(m.side), JSON.stringify(m.side));
  check(where, 'dock inside the window', inside(m.dock), JSON.stringify(m.dock));
  check(where, 'status bar inside the window', inside(m.status) && near(m.status.b, m.ih, 2), JSON.stringify(m.status));
  // text size: the menu bar is 34 CSS px high, the status bar 26: on screen they grow by the size
  check(where, `menu bar and status bar ${z * 100} % high`, near(m.menu.h, 34 * z, 1.5) && near(m.status.h, 26 * z, 1.5), `menu ${m.menu.h.toFixed(1)}, status ${m.status.h.toFixed(1)}`);
  const e = m.ed;
  check(where, 'schematic canvas fills its box', near(e.cr.l, e.hr.l, 1) && near(e.cr.t, e.hr.t, 1) && near(e.cr.w, e.hr.w, 1.5) && near(e.cr.h, e.hr.h, 1.5), `canvas ${e.cr.w.toFixed(1)}x${e.cr.h.toFixed(1)} host ${e.hr.w.toFixed(1)}x${e.hr.h.toFixed(1)}`);
  check(where, 'schematic canvas sharp (backing = screen px * dpr)', near(e.bw, e.cr.w * m.dpr, 2) && near(e.bh, e.cr.h * m.dpr, 2), `backing ${e.bw}x${e.bh}, screen ${(e.cr.w * m.dpr).toFixed(0)}x${(e.cr.h * m.dpr).toFixed(0)}`);
  if (m.scope) {
    const s = m.scope;
    check(where, 'scope canvas fills its box', near(s.r.w, s.host.w, 1.5) && near(s.r.h, s.host.h, 1.5) && near(s.r.l, s.host.l, 1) && near(s.r.t, s.host.t, 1), `canvas ${s.r.w.toFixed(1)}x${s.r.h.toFixed(1)} box ${s.host.w.toFixed(1)}x${s.host.h.toFixed(1)}`);
    check(where, 'scope canvas sharp (backing = screen px * dpr)', near(s.bw, s.r.w * m.dpr, 2) && near(s.bh, s.r.h * m.dpr, 2), `backing ${s.bw}x${s.bh}, screen ${(s.r.w * m.dpr).toFixed(0)}x${(s.r.h * m.dpr).toFixed(0)}`);
  } else check(where, 'scope canvas present', false, 'no Waveform plot canvas in the dock');

  // the sheet overview (minimap): a W x H CSS px box, its backing store at screen px * dpr
  await ev(() => document.querySelector('.bs-maptoggle')?.click());
  await sleep(400);
  const mm = await ev(() => { const c = document.querySelector('.bs-minimap canvas'); if (!c) return null; const r = c.getBoundingClientRect(); const out = { rw: r.width, rh: r.height, bw: c.width, bh: c.height, dpr: devicePixelRatio }; document.querySelector('.bs-minimap button')?.click(); return out; });
  check(where, 'overview (minimap) sharp, not stretched', !!mm && near(mm.bw, mm.rw * mm.dpr, 2) && near(mm.bh, mm.rh * mm.dpr, 2), JSON.stringify(mm));
  await sleep(200);
  // click on R1 (the middle of its pins), with the real mouse
  await ev(() => { window.__bs.run('view.fit'); window.__bs.select([]); });
  await sleep(500);
  const at = await ev(() => {
    const E = window.__bsEditor, r = E.canvas.getBoundingClientRect(), p = window.__bsState.C.doc.peek().parts.find(q => q.id === 'R1');
    const gx = (p.pins[0][0] + p.pins[1][0]) / 2, gy = (p.pins[0][1] + p.pins[1][1]) / 2;
    return [r.left + E.ox + gx * 20 * E.scale, r.top + E.oy + gy * 20 * E.scale];
  });
  await page.mouse.click(at[0], at[1]);
  await sleep(400);
  const sel = await ev(() => ({ sel: [...window.__bsState.C.selection.peek()], insp: document.querySelector('.side')?.textContent ?? '' }));
  check(where, 'click on R1 selects R1 (Inspector shows it)', sel.sel.length === 1 && sel.sel[0] === 'R1' && /R1/.test(sel.insp), `at ${at.map(Math.round)}, selection ${JSON.stringify(sel.sel)}`);
  // right-click on R1: its menu at the mouse
  await page.mouse.click(at[0], at[1], { button: 'right' });
  await sleep(400);
  const menu = await ev(() => { const m = document.querySelector('.bs-menu'); if (!m) return null; const r = m.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, head: m.querySelector('.bs-menu-head')?.textContent }; });
  // (the menu's corner is at the mouse, or moved up / left just enough to stay inside the canvas)
  const menuOk = menu && menu.head === 'R1' && ((near(menu.l, at[0], 2) || (menu.l < at[0] && menu.l + menu.w > at[0])) && (near(menu.t, at[1], 2) || (menu.t < at[1] && menu.t + menu.h > at[1])));
  check(where, 'right-click on R1 opens its menu at the mouse', !!menuOk, menu ? `menu at ${Math.round(menu.l)},${Math.round(menu.t)} (${Math.round(menu.w)}x${Math.round(menu.h)}), mouse ${at.map(Math.round)}, head ${menu.head}` : 'no menu');
  await page.keyboard.press('Escape');
  await sleep(200);
  // the View menu under its button, inside the window
  await page.click('[data-menu="View"]');
  await sleep(300);
  const vm = await ev(() => { const b = document.querySelector('[data-menu="View"]').getBoundingClientRect(), d = document.querySelector('.mwrap .drop').getBoundingClientRect(); return { bl: b.left, bb: b.bottom, dl: d.left, dt: d.top, dr: d.right, db: d.bottom }; });
  check(where, 'View menu opens under its button, inside the window', near(vm.dl, vm.bl, 2) && vm.dt >= vm.bb - 2 && vm.dt <= vm.bb + 10 * z && vm.dr <= m.iw + 1 && vm.db <= m.ih + 1, JSON.stringify(vm));
  await page.keyboard.press('Escape');
  await ev(() => { window.__bs.select([]); });
  await sleep(200);
  return m;
}

async function views(tag) {
  for (const mode of ['schematic', 'split', 'analysis']) {
    await ev(v => window.__bs.run('view.' + v), mode);
    await sleep(700);
    if (mode !== 'schematic') { await ev(() => [...document.querySelectorAll('button')].find(b => /Run transient/.test(b.textContent) && b.getBoundingClientRect().width)?.click()); await sleep(2500); }
    await shot(`${tag}-${mode}`);
    if (mode !== 'schematic') {
      const ok = await ev(() => { const de = document.documentElement; return de.scrollWidth <= de.clientWidth + 1 && de.scrollHeight <= de.clientHeight + 1; });
      check(tag, `${mode} view: page is the window`, ok);
      const plot = await ev(() => { const c = [...document.querySelectorAll('.split-an canvas[aria-label="Waveform plot"], .an canvas[aria-label="Waveform plot"], canvas[aria-label="Waveform plot"]')].find(c => c.getBoundingClientRect().width > 50 && !c.closest('.scope')); if (!c) return null; const r = c.getBoundingClientRect(), p = c.parentElement.getBoundingClientRect(); return { rw: r.width, rh: r.height, pw: p.width, ph: p.height, bw: c.width, bh: c.height, dpr: devicePixelRatio }; });
      if (plot) check(tag, `${mode} view: plot fills its box and is sharp`, near(plot.rw, plot.pw, 1.5) && near(plot.rh, plot.ph, 1.5) && near(plot.bw, plot.rw * plot.dpr, 2) && near(plot.bh, plot.rh * plot.dpr, 2), JSON.stringify(plot));
      else check(tag, `${mode} view: plot present`, false, 'no plot canvas');
    }
  }
  await ev(() => window.__bs.run('view.schematic'));
  await sleep(600);
}

if (MODE === 'web' || MODE === 'both') {
  for (const pct of [150, 120, 100]) {
    const tag = `web-${pct}`;
    const ok = await setWeb(pct);
    check(tag, 'View > Interface size… has the slider', ok);
    if (!ok) continue;
    await checks(tag, pct / 100);
    await views(tag);
  }
  if (!PLAIN && await ev(() => window.__bs.commands().some(c => c.id === 'view.interfaceSize'))) {
    // the slider applies on release: dragged to the right end, the size changes only when the button is let go
    await ev(() => window.__bs.run('view.interfaceSize'));
    await sleep(300);
    const r = await ev(() => { const e = document.querySelector('[data-testid="uisize-range"]').getBoundingClientRect(); return { l: e.left, r: e.right, y: e.top + e.height / 2 }; });
    await page.mouse.move(r.l + 4, r.y); await page.mouse.down();
    await page.mouse.move(r.r + 30, r.y, { steps: 8 });
    await sleep(200);
    const mid = await ev(() => ({ val: document.querySelector('[data-testid="uisize-val"]').textContent, zoom: +(document.documentElement.currentCSSZoom ?? 1) }));
    await shot('web-slider-dragging');
    await page.mouse.up();
    await sleep(700);
    const after = await ev(() => ({ val: document.querySelector('[data-testid="uisize-val"]').textContent, zoom: +(document.documentElement.currentCSSZoom ?? 1) }));
    check('web', 'slider: readout follows the drag, size applied on release', /150/.test(mid.val) && near(mid.zoom, 1, 0.01) && /150/.test(after.val) && near(after.zoom, 1.5, 0.01), `while dragging ${JSON.stringify(mid)}, after ${JSON.stringify(after)}`);
    await shot('web-150-slider-open');
    // a window too small for 150 % (1280 x 800: 853 CSS px wide) shows 120 % and says so; full size brings 150 % back
    await page.setViewport({ width: 1280, height: 800 });
    await sleep(900);
    const small = await ev(() => ({ zoom: +(document.documentElement.currentCSSZoom ?? 1), warn: document.querySelector('[data-testid="uisize-warn"]')?.textContent ?? '', sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    await shot('web-150-in-1280x800-window');
    await page.setViewport({ width: W, height: H });
    await sleep(900);
    const big = await ev(() => ({ zoom: +(document.documentElement.currentCSSZoom ?? 1), warn: !!document.querySelector('[data-testid="uisize-warn"]') }));
    check('web', 'window too small: 150 % steps down to 120 % with one line saying so, and comes back', near(small.zoom, 1.2, 0.01) && /too small for 150 %/.test(small.warn) && small.sw <= small.cw + 1 && near(big.zoom, 1.5, 0.01) && !big.warn, `small ${JSON.stringify(small)}, back ${JSON.stringify(big)}`);
    await page.click('[data-testid="uisize-reset"]');
    await sleep(700);
    const reset = await ev(() => ({ val: document.querySelector('[data-testid="uisize-val"]').textContent, zoom: +(document.documentElement.currentCSSZoom ?? 1) }));
    check('web', 'Reset to 100 % button', /100/.test(reset.val) && near(reset.zoom, 1, 0.01), JSON.stringify(reset));
    await ev(() => window.__bs.run('view.interfaceSize')); // (opened again for the 100 % picture of the dialog)
    await sleep(300);
    await shot('web-100-slider-open');
    await page.keyboard.press('Escape');
    await sleep(300);
  } else await setWeb(100);
}

if (MODE === 'desktop' || MODE === 'both') {
  for (const pct of [150, 120, 100]) {
    const z = pct / 100, tag = `desktop-${pct}`;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(W / z), height: Math.round(H / z), deviceScaleFactor: z, mobile: false });
    await sleep(900);
    // (the emulated window is W/z CSS px: the CSS checks see the window itself, and text grows through the device scale)
    const m = await measure();
    check(tag, 'emulated webview zoom', near(m.dpr, z, 0.01) && near(m.iw, W / z, 1), `dpr ${m.dpr}, window ${m.iw}x${m.ih}`);
    await checksDesktop(tag, z);
    await views(tag);
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');
}

/** the desktop path: everything is CSS px there; screen size = CSS px * dpr. The same checks, with z = 1 for layout. */
async function checksDesktop(tag, z) {
  const m = await checks(tag, 1);
  // (text size on the screen: CSS px times the device scale)
  check(tag, `menu bar ${pct(z)} on the screen`, near(m.menu.h * m.dpr, 34 * z, 1.5), `menu ${m.menu.h} CSS px x dpr ${m.dpr}`);
}
function pct(z) { return `${Math.round(z * 100)} %`; }

// (the built UI has no user manual PDF beside it: the Help pane's probe for it is a 404 in every run, not this work's)
const errs = takeErrors().filter(e => !/status of 404/.test(e) || !manual404);
check('all', 'no page errors', errs.length === 0, errs.slice(0, 5).join(' | '));
fs.writeFileSync(path.join(root, 'target', 'qa', 'interface-size.json'), JSON.stringify({ dir: DIR, plain: PLAIN, results }, null, 1));
console.log(`\n${results.length - fails} passed, ${fails} failed`);
await H0.browser.close();
srv.close();
process.exit(fails ? 1 : 0);
