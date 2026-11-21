// HX2-7 (1.0.0 hunt): the plot's PNG export carries the whole legend. A parameter step of 12 values on the RC charge
// example has 36 traces; the PNG drew the legend on one line and cut it after 10 entries (the window shows all 36 on 6
// lines). The legend band must hold every entry: its height (PNG height - plot canvas height) is at least as many
// 22 px rows as the entries need at the canvas width. Against a built UI: node tools/qa/hx2-png-legend.mjs --url http://localhost:4402/
import fs from 'node:fs';
import path from 'node:path';
import { launch, URL0, OUT } from './lib.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DL = path.join(OUT, 'hx2-png-legend');
fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
const { browser, page, boot } = await launch({ width: 1600, height: 1000 });
const fails = [];
try {
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
  await boot('', URL0);
  await page.evaluate(async f => { await window.__bs.openExamplePath(f); window.__bs.run('view.analysis'); }, 'basics/rc-charge.bsc');
  await sleep(800);
  await page.evaluate(async () => { const A = window.__bs.A; A.setParam('step', 'mode', 'param'); A.setParam('step', 'param', 'R1.r'); A.setParam('step', 'values', '100, 220, 330, 470, 680, 1k, 1.5k, 2.2k, 3.3k, 4.7k, 6.8k, 10k'); A.setParam('step', 'base', 'tran'); A.analysisKind.value = 'step'; await A.runCurrentAnalysis(); });
  await sleep(1200);
  const info = await page.evaluate(() => {
    const cv = document.querySelector('canvas[aria-label="Waveform plot"]'), dpr = cv.width / Math.max(1, cv.clientWidth);
    const names = [...document.querySelectorAll('.wave-legend .lg:not(.off)')].map(e => e.textContent ?? '');
    const g = document.createElement('canvas').getContext('2d'); g.font = `${11 * dpr}px Barlow, sans-serif`;
    // the entries' total width at 16 + text + 14 px each: rows needed at least that over the width
    const total = names.reduce((a, n) => a + 30 * dpr + g.measureText(n).width, 0);
    return { cvH: cv.height, cvW: cv.width, dpr, n: names.length, minRows: Math.ceil(total / (cv.width - 16 * dpr)) };
  });
  await page.evaluate(() => document.querySelector('button[title="Save the plot as a PNG image"]')?.click());
  let file = null;
  for (let i = 0; i < 40 && !file; i++) { await sleep(250); file = fs.readdirSync(DL).find(f => f.endsWith('.png')); }
  if (!file) fails.push('no PNG was saved');
  else {
    const b = fs.readFileSync(path.join(DL, file)), h = b.readUInt32BE(20);
    const band = h - info.cvH, rows = band / (22 * info.dpr);
    console.log(`${info.n} legend entries; PNG ${b.readUInt32BE(16)} x ${h}, plot ${info.cvW} x ${info.cvH}: legend band ${band} px = ${rows.toFixed(1)} rows, at least ${info.minRows} needed`);
    if (rows + 0.01 < info.minRows) fails.push(`HX2-7: the PNG legend has ${rows.toFixed(1)} rows for ${info.n} entries that need at least ${info.minRows}`);
  }
} finally { await browser.close(); }
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
