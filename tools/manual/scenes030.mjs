// Manual screenshots for the 0.3.0 features: tolerance and measurements, reference, energy view, probes V+I, FFT readouts,
// Fit Y, Part Wizard curves, key figures, long-run notice, diagnostics, share dialog. They follow the QA scripts in tools/qa
// (tolerance.mjs, energy.mjs, probe-quantity.mjs, wizard-curves.mjs, key-figures.mjs), so a failing scene means the manual
// and the app have drifted. capture.mjs passes in its step helpers.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function makeScenes(h) {
  const { ev, wait, sleep, ex, pause, run, key, dock, warm, analysis, clipSel, clipBox, HP, RC_DOC, select, outDir } = h;
  const TMP = 'D:/BetterSPICE-temp/manual-tmp';
  // The desktop app's report commands, stood in (as in tools/qa/report-progress.mjs): the dialog then offers all ten
  // sections, and the builder sits in its tolerance step, run 38 of 200, for the progress picture. The report never finishes.
  const desktopReport = ev(() => {
    const st = { busy: false, stage: '', step: 0, steps: 0, runsDone: 0, runs: 0, fraction: 0, cancelling: false };
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: (cmd) => {
        if (cmd === 'report') { Object.assign(st, { busy: true, step: 3, steps: 4, stage: 'Tolerance analysis', runsDone: 37, runs: 200, fraction: (2 + 37 / 200) / 4 }); return new Promise(() => {}); }
        if (cmd === 'report_progress') return Promise.resolve({ ...st });
        return Promise.resolve(null);
      },
    };
  });
  const clk = (sel, text) => ev((s, t) => { const el = [...document.querySelectorAll(s)].find(e => !t || e.textContent.trim().startsWith(t)); if (!el) throw new Error('no ' + s + ' ' + (t ?? '')); el.click(); }, sel, text);
  const setSel = (sel, v) => ev((s, val) => { const e = document.querySelector(s); e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, sel, v);
  const idle = async page => { for (let i = 0; i < 900; i++) { if (!(await page.evaluate(() => window.__bs.A?.analysisBusy.value))) return; await sleep(100); } };
  const typeIn = (sel, text) => async page => { await page.focus(sel); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); await page.type(sel, text); await sleep(300); };
  const RCLP = 'filters/rc-low-pass.bsc';
  const addBw = [clk('.ms-h button', 'Add measurement'), wait(250), setSel('.ms-ed select', 'bw3db'), wait(200),
    ev(() => { const l = [...document.querySelectorAll('.ms-ed label')]; const set = (n, v) => { const i = l.find(x => x.textContent.startsWith(n))?.querySelector('input'); if (i) { i.focus(); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } }; set('Signal', 'V out'); set('Lowest allowed', '1.5k'); set('Highest allowed', '1.7k'); }),
    wait(200), clk('.ms-ed button', 'Add'), wait(400)];
  const acPlusMeas = [...ex(RCLP), pause, run('analysis.view'), wait(400), clk('main.analysis [role=tab]', 'AC sweep'), clk('main.analysis button', 'Run AC sweep'), idle, wait(400), ...addBw];
  const tolRun = (n, mode) => [clk('main.analysis [role=tab]', 'Tolerance'), key('F6'), wait(400), setSel('#s-base', 'ac'), ...(mode ? [setSel('#s-mode', mode)] : []), typeIn('#s-runs', String(n)), clk('.setup .dlg-f button', 'Run tolerance'), idle, wait(700)];
  const energyOn = [ev(() => { window.__bs.energy.view.value = true; }), ev(() => { const S = window.__bsState.S; window.__sp0 = S.speed.peek(); S.setSpeed(window.__sp0 * 15); }), wait(4500), ev(() => window.__bsState.S.setSpeed(window.__sp0)), wait(2500)];
  const dockClip = page => page.evaluate(() => ({ x: 0, y: Math.round(innerHeight * 0.55), width: innerWidth, height: Math.round(innerHeight * 0.45) - 26 }));
  const area = clipBox(280, 84, 1000, 890);
  const IMG = 'D:/BetterSPICE-temp/agents/docs030/tmp/coss-graph.png';

  return [
    { name: 'meas-ac', steps: acPlusMeas, clip: area },
    { name: 'setup-tol', steps: [page => page.setViewport({ width: 1600, height: 1500, deviceScaleFactor: 1.5 }), ...ex(RCLP), pause, ev(() => window.__bs.setup('tol')), wait(800)], clip: clipSel('.dlg', 0) },
    { name: 'tol-ac', steps: [...acPlusMeas, ...tolRun(200), typeIn('input[aria-label="Lowest allowed value"]', '1.55k'), typeIn('input[aria-label="Highest allowed value"]', '1.65k')], clip: area },
    { name: 'tol-worst', steps: [...acPlusMeas, ...tolRun(50, 'worst')], clip: area },
    { name: 'ref-kept', steps: [...ex('basics/rc-charge.bsc'), pause, run('analysis.view'), wait(400), clk('main.analysis [role=tab]', 'Transient'), clk('main.analysis button', 'Run transient'), idle, wait(400), clk('main.analysis button', 'Keep as reference'), wait(300),
      ev(() => { const c = window.__bs.firstPartOfType(['cap']); window.__bsState.C.applyOps({ op: 'set', id: c, key: 'c', value: 3.3e-6 }, 'user', { summary: 'Changed the capacitor' }); }), clk('main.analysis button', 'Run transient'), idle, wait(600),
      async page => { await page.mouse.move(720, 430); await sleep(400); }], clip: area },
    { name: 'energy-view', steps: [...ex('switching-converters/buck-12v-to-5v.bsc'), ...energyOn, ev(() => { const p = document.querySelector('.en-panel'); if (p && p.getBoundingClientRect().height < 80) p.querySelector('header .en-x')?.click(); }), wait(800)], clip: page => page.evaluate(() => { const r = document.querySelector('main.canvas').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }) },
    { name: 'probe-vi', steps: [ev(d => window.__bs.openDocJson(d, 'rc.bsc'), RC_DOC), wait(700), ev(() => { window.__bsState.C.applyOps({ op: 'probe', probe: { label: 'R1 both', at: [16, 8], quantity: 'vi' } }); window.__bsState.C.select(['p:R1 both']); }), run('view.scope'), warm(0.004), wait(1000)] },
    { name: 'fft-readouts', steps: [...ex('oscillators/wien-bridge-diode-limited.bsc'), warm(0.06), run('view.fft'), wait(1500), async page => {
      const r = await page.evaluate(() => { const b = [...document.querySelectorAll('canvas')].filter(c => c.getBoundingClientRect().top > innerHeight * 0.55).pop()?.getBoundingClientRect(); return b ? [b.left + b.width / 2, b.top + b.height / 2] : [640, 860]; });
      await page.mouse.click(r[0], r[1]);
      for (const k of ['p', 'h', 'd']) { await page.keyboard.press(k); await sleep(250); }
      await page.mouse.move(r[0] - 200, r[1]); await sleep(700); }] },
    { name: 'fit-y', steps: [...ex(HP), warm(0.06), dock('none'), run('view.scope'), wait(1200), pause, wait(500), async page => {
      const y = Math.round(1000 * 0.84);
      for (let i = 0; i < 3; i++) { await page.mouse.move(780, y); await page.mouse.wheel({ deltaY: -300 }); await sleep(300); }
      await sleep(600); }], clip: page => page.evaluate(() => ({ x: 280, y: Math.round(innerHeight * 0.55), width: 1000, height: Math.round(innerHeight * 0.45) - 26 })) },
    { name: 'console-filter', steps: [ev(() => window.__bs.demoConsole()), wait(1000)], clip: dockClip },
    { name: 'diag-tab', steps: [ev(() => window.__bs.demoDiags()), wait(1000)], clip: dockClip },
    { name: 'key-figures', steps: [...ex(HP), pause, ev(() => { const u = window.__bs.firstPartOfType(['opamp']); if (u) window.__bs.model(u, 'library'); }), wait(1500), async page => {
      await page.type('.md-list input', 'LM358'); await sleep(900);
      await page.evaluate(() => { const b = [...document.querySelectorAll('.md-list .mrow')].find(x => /^LM358\b/.test(x.textContent)); b?.click(); });
      for (let k = 0; k < 40 && !(await page.evaluate(() => !!document.querySelector('.md-prev [data-kf] .kf-row'))); k++) await sleep(150);
      await sleep(500); }] },
    { name: 'wizard-curves', seq: async (page, snap) => {
      const dlg = '[role="dialog"][aria-label="Part wizard"]';
      const btn = async (re, scope = dlg) => {
        const r = await page.evaluate((scope, src) => { const re = new RegExp(src); const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; }; const b = [...document.querySelectorAll(`${scope} button, ${scope} label.btn2`)].filter(vis).find(b => re.test((b.innerText || '').trim()) || re.test(b.getAttribute('aria-label') || '')); if (!b) return 'missing'; b.click(); return 'ok'; }, scope, re.source);
        if (r !== 'ok') throw new Error('button ' + re + ' ' + r);
        await sleep(300);
      };
      const box = l => `${dlg} .cv[aria-label="${l}"]`;
      await page.evaluate(() => localStorage.removeItem('bs.partWizard.v1'));
      if (!(await page.evaluate(() => window.__bs.wizStart('transistor.nmos', 5)))) throw new Error('wizStart');
      await page.evaluate(() => window.__bs.wizFill({ skipCurves: true }));
      await page.evaluate(() => { const s = window.__bs.wizState(); window.__bs.wizSet({ identity: { ...s.identity, mpn: 'DEMO-NMOS-60V', manufacturer: 'Example' }, values: { ...s.values, rds_on: { typ: '22m', max: '28m', cond: { vgs: '10', id: '20', tj: '25' } }, vgs_th: { min: '2', typ: '3', max: '4', cond: { id: '250u' } }, vgs_max: { max: '20' }, ciss: { typ: '1.8n' }, coss: { typ: '420p' }, crss: { typ: '30p' }, id_max: { max: '60' }, id_pulse: { max: '240' }, vds_max: { max: '60' }, pin_count: { typ: '3' } } }); });
      await sleep(600);
      const labels = await page.evaluate(d => [...document.querySelectorAll(`${d} .cv`)].map(e => e.getAttribute('aria-label')), dlg);
      console.log('  curve editors:', labels.join(' | '));
      const TL = labels.find(l => /temperature/i.test(l)) ?? labels[0];
      await page.evaluate((sel, text) => { const grid = document.querySelector(`${sel} .cv-grid`); const dt = new DataTransfer(); dt.setData('text/plain', text); grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, box(TL), 'Tj (°C)\tRDS(on) (mΩ)\n-50\t14\n0\t18\n25\t22\n75\t30\n125\t40\n150\t45\n');
      await sleep(600);
      await page.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'start' }), box(TL)); await sleep(400);
      await snap('wizard-curves-paste', clipSel(dlg, 0));
      // a synthetic datasheet-style graph, digitized by clicking two ticks on each axis and following the red line
      const C0 = 3e-9, VJ = 1.5, M = 0.45;
      const G = { w: 700, h: 420, x0: 80, x1: 660, y0: 380, y1: 40, vmin: 0.1, vmax: 100, cmin: 1e-11, cmax: 1e-8 };
      const px = v => G.x0 + (Math.log10(v / G.vmin) / Math.log10(G.vmax / G.vmin)) * (G.x1 - G.x0), py = c => G.y0 - (Math.log10(c / G.cmin) / Math.log10(G.cmax / G.cmin)) * (G.y0 - G.y1);
      const png = await page.evaluate((G, C0, VJ, M) => {
        const cv = document.createElement('canvas'); cv.width = G.w; cv.height = G.h; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, G.w, G.h);
        const X = v => G.x0 + (Math.log10(v / G.vmin) / Math.log10(G.vmax / G.vmin)) * (G.x1 - G.x0), Y = c => G.y0 - (Math.log10(c / G.cmin) / Math.log10(G.cmax / G.cmin)) * (G.y0 - G.y1);
        g.strokeStyle = '#c8c8c8'; g.lineWidth = 1; g.fillStyle = '#555'; g.font = '11px sans-serif';
        for (const v of [0.1, 1, 10, 100]) { g.beginPath(); g.moveTo(X(v), G.y1); g.lineTo(X(v), G.y0); g.stroke(); g.fillText(v + ' V', X(v) - 10, G.y0 + 16); }
        for (const c of [1e-11, 1e-10, 1e-9, 1e-8]) { g.beginPath(); g.moveTo(G.x0, Y(c)); g.lineTo(G.x1, Y(c)); g.stroke(); g.fillText(String(Math.round(c * 1e12)) + ' pF', 20, Y(c) + 4); }
        g.strokeStyle = '#000'; g.strokeRect(G.x0, G.y1, G.x1 - G.x0, G.y0 - G.y1); g.lineWidth = 3;
        g.strokeStyle = '#d02020'; g.beginPath(); for (let i = 0; i <= 200; i++) { const v = G.vmin * Math.pow(G.vmax / G.vmin, i / 200), c = C0 / Math.pow(1 + v / VJ, M); i ? g.lineTo(X(v), Y(c)) : g.moveTo(X(v), Y(c)); } g.stroke();
        g.strokeStyle = '#2040d0'; g.beginPath(); for (let i = 0; i <= 200; i++) { const v = G.vmin * Math.pow(G.vmax / G.vmin, i / 200), c = 2.2e-9 / Math.pow(1 + v / 40, 0.1); i ? g.lineTo(X(v), Y(c)) : g.moveTo(X(v), Y(c)); } g.stroke();
        return cv.toDataURL('image/png').split(',')[1];
      }, G, C0, VJ, M);
      mkdirSync(path.dirname(IMG), { recursive: true }); writeFileSync(IMG, Buffer.from(png, 'base64'));
      const CL = labels.find(l => /Output capacitance/i.test(l)) ?? labels[0];
      await page.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'start' }), box(CL)); await sleep(300);
      await btn(/^Digitize an image/, box(CL));
      const fi = await page.$(`${box(CL)} input[type=file]`); await fi.uploadFile(IMG);
      await page.waitForSelector(`${box(CL)} .dig-ov`, { timeout: 8000 }); await sleep(400);
      const clickImg = async (ix, iy) => {
        const r = await page.evaluate(sel => { const s = document.querySelector(`${sel} .dig-ov`); s.scrollIntoView({ block: 'center' }); const b = s.getBoundingClientRect(); const vb = s.viewBox.baseVal; return { l: b.left, t: b.top, w: b.width, h: b.height, vw: vb.width, vh: vb.height }; }, box(CL));
        await page.mouse.click(r.l + ix * r.w / r.vw, r.t + iy * r.h / r.vh); await sleep(200);
      };
      const setVal = async (sel, v) => { await page.evaluate((sel, v) => { const el = document.querySelector(sel); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v); await sleep(120); };
      console.log('  digitizer controls:', (await page.evaluate(sel => [...document.querySelectorAll(`${sel} .dig-cal *`)].map(e => e.tagName + (e.className ? '.' + e.className : '') + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label') + ']' : '')).slice(0, 30).join(' '), box(CL))));
      const aria = (l, v) => page.evaluate((sel, l, v) => { const el = document.querySelector(`${sel} [aria-label="${l}"]`); if (!el) return false; const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; }, box(CL), l, v);
      const truth = v => C0 / Math.pow(1 + v / VJ, M);
      await clickImg(px(0.1), 200); await clickImg(px(100), 200);
      await aria('x axis point 1 value', '0.1'); await aria('x axis point 2 value', '100'); await aria('x axis scale of the image', 'log'); await sleep(300);
      await btn(/^2 Y axis/, box(CL));
      await clickImg(300, py(1e-11)); await clickImg(300, py(1e-8));
      await aria('y axis point 1 value', '10p'); await aria('y axis point 2 value', '10n'); await aria('y axis scale of the image', 'log'); await sleep(300);
      await btn(/^Pick colour/, box(CL));
      await clickImg(px(1), py(truth(1)));
      await btn(/^Trace the colour/, box(CL)); await sleep(600);
      await page.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'start' }), box(CL)); await sleep(300);
      await snap('wizard-curves-digitize', clipSel(dlg, 0));
    } },
    { name: 'mcu-live', steps: [...ex('digital-control/mcu-pot-pwm-fan.bsc'), warm(0.4), select(['U1']), wait(600), ev(() => { [...document.querySelectorAll('.insp-tabs button')].find(x => x.textContent === 'Code')?.click(); const m = document.querySelector('.meas-panel'); if (m) m.style.display = 'none'; }), wait(800),
      async page => { for (let i = 0; i < 3; i++) { await page.mouse.move(580, 430); await page.mouse.wheel({ deltaY: -300 }); await sleep(300); } await page.mouse.move(5, 500); await sleep(1500); }] },
    { name: 'report', seq: async (page, snap) => {
      // the circuit with a measurement and a tolerance run is saved, then `bspice report` writes the page, which is photographed
      for (const st of [...acPlusMeas, ...tolRun(60)]) await st(page);
      const text = await page.evaluate(() => window.__bsState.C.serialize());
      const dir = TMP;
      const bsc = path.join(dir, 'report', 'rc-low-pass.bsc'), out = path.join(dir, 'report', 'rc-low-pass.html');
      mkdirSync(path.dirname(bsc), { recursive: true }); writeFileSync(bsc, text);
      const exe = process.env.BSPICE_EXE ?? 'D:/BetterSPICE-temp/agents/P2/target-win/release/bspice.exe';
      const env = { ...process.env, BSPICE_PORT: '1', BSPICE_AGENT_TOKEN: path.join(dir, 'agent-token'), TMP: dir, TEMP: dir };
      await new Promise((res, rej) => execFile(exe, ['report', path.basename(bsc), '--html', path.basename(out), '--sections', 'summary,parts,ac,tol', '--run-missing', '--theme', 'light'], { cwd: path.dirname(bsc), env, timeout: 240000 }, (e, so, se) => e ? rej(new Error(String(se || e).slice(0, 300))) : res()));
      const rp = await page.browser().newPage();
      await rp.setViewport({ width: 1100, height: 1000, deviceScaleFactor: 1.5 });
      await rp.goto(pathToFileURL(out).href, { waitUntil: 'load', timeout: 60000 });
      await rp.evaluate(() => document.fonts.ready);
      const ids = await rp.$$eval('section.sec', x => x.map(e => e.id));
      console.log('  report sections:', ids.join(' '));
      for (const id of ids.filter(x => x === 'summary' || x === 'tol')) {
        const el = await rp.$('#' + id); if (!el) continue;
        const b = await el.boundingBox();
        await rp.screenshot({ path: path.join(outDir, 'report-' + id + '.jpg'), type: 'jpeg', quality: 88, clip: { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, 1500) }, captureBeyondViewport: true });
        console.log('✓ report-' + id);
      }
      await rp.close();
    } },
    { name: 'report-dialog', steps: [...acPlusMeas, desktopReport, run('file.report'), wait(800)], clip: clipSel('.dlg.report', 0) },
    { name: 'report-progress', steps: [...acPlusMeas, desktopReport, run('file.report'), wait(800), clk('.dlg.report .dlg-f button', 'Generate'), wait(14000)],
      clip: page => page.evaluate(() => { const r = document.querySelector('.rep-prog').getBoundingClientRect(); const x = Math.max(0, r.left - 20), y = Math.max(0, r.top - 20); return { x, y, width: Math.min(innerWidth - x, r.width + 40), height: Math.min(innerHeight - y, r.bottom - y + 6) }; }) },
    { name: 'mcu-code-run', steps: [...ex('digital-control/mcu-pot-pwm-fan.bsc'), warm(0.4), select(['U1']), wait(600), ev(() => { [...document.querySelectorAll('.insp-tabs button')].find(x => x.textContent === 'Code')?.click(); const m = document.querySelector('.meas-panel'); if (m) m.style.display = 'none'; }), wait(1200),
      ev(() => { const c = document.querySelector('.code-tab'); c?.scrollIntoView({ block: 'start' }); }), wait(800)], clip: clipSel('aside.side', 0) },
    { name: 'long-run-notice', steps: [...ex(HP), pause, ev(() => { window.__bs.setAnalysisParam('tran', 'stop', '20'); window.__bs.setAnalysisParam('tran', 'maxStep', '100n'); }), run('analysis.view'), wait(500), ev(() => { window.__bs.runAnalysis('tran'); }), wait(7000)], clip: area },
    { name: 'share-dialog', steps: [...ex(HP), pause, ev(() => { try { localStorage.removeItem('bs.viewerUrl'); } catch { /* */ } }), run('file.share'), wait(900)] },
  ];
}
