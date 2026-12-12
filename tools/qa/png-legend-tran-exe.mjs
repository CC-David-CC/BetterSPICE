// The Transient plot's PNG export carries the legend. Since the 1.2.0 pane headers (U3) the transient chips sit in the
// pane headers, not in the legend strip, and the PNG lost its legend: the band above the plot was 0 px for every run.
// The PNG is caught at toBlob (no file is written): its height minus the plot canvas height is the legend band, which
// must hold one entry per plotted trace (HX2-7 rule: 22 px rows, entries 16 px + text + 14 px wide).
// Usage: node tools/qa/png-legend-tran-exe.mjs --url http://localhost:5173/   (or through tools/qa/real-exe.py)
import { sleep } from './lib.mjs';
import { open } from './qa-target.mjs';
const { page, boot, close } = await open({ width: 1600, height: 1000 });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
await boot();
for (const [file, kind] of [['basics/rc-charge.bsc', 'tran'], ['transformers/flyback-custom-transformer.bsc', 'tran']]) {
  await ev(async f => { window.__bsState.S.pause(); await window.__bs.openExamplePath(f); window.__bs.run('view.analysis'); }, file);
  await sleep(600);
  await ev(async k => { await window.__bs.runAnalysis(k); const A = window.__bs.A; const t0 = performance.now(); while (A.analysisBusy.value && performance.now() - t0 < 60000) await new Promise(r => setTimeout(r, 50)); }, kind);
  await sleep(1000);
  const info = await ev(() => {
    const host = document.querySelector('main.analysis'), cv = host.querySelector('canvas[aria-label="Waveform plot"]');
    const chips = [...host.querySelectorAll('.wave-legend .lg:not(.off), .wave-pane-head .lg:not(.off)')];
    const names = chips.map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim());
    window.__qaPng = null;
    const orig = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function () { window.__qaPng = { w: this.width, h: this.height }; HTMLCanvasElement.prototype.toBlob = orig; };
    host.querySelector('button[title="Save the plot as a PNG image"]').click();
    const dpr = cv.width / Math.max(1, cv.clientWidth);
    const g = document.createElement('canvas').getContext('2d'); g.font = `${11 * dpr}px Barlow, sans-serif`;
    const total = names.reduce((a, n) => a + 30 * dpr + g.measureText(n).width, 0);
    return { names, cvH: cv.height, cvW: cv.width, dpr, png: window.__qaPng, minRows: names.length ? Math.ceil(total / (cv.width - 16 * dpr)) : 0 };
  });
  const band = info.png ? info.png.h - info.cvH : -1, rows = band / (22 * info.dpr);
  check(info.names.length > 0, `${file}: the plot shows trace chips`, JSON.stringify(info.names));
  check(!!info.png && rows + 0.01 >= info.minRows && info.minRows > 0, `${file}: the PNG legend holds every plotted trace`, `band ${band} px = ${rows.toFixed(1)} rows, ${info.minRows} needed for ${info.names.length} traces`);
}
console.log(bad ? 'FAIL' : 'PASS'); await close(); process.exit(bad ? 1 : 0);
