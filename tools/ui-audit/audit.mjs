#!/usr/bin/env node
// BetterSPICE UI audit: opens every view, menu and dialog at 1920x1080 and 1440x900 and reports
// clipped text, overlapping text and text cut by the viewport. Exit 1 if anything is found.
//
//   node tools/ui-audit/audit.mjs                 builds ui/ and serves it with `vite preview`
//   node tools/ui-audit/audit.mjs http://localhost:5173/   audits a running server
//   options: --no-shots (skip PNGs)  --only=<scenario substring>  --sizes=1920x1080,1440x900
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const uiDir = path.join(root, 'ui');
const require = createRequire(path.join(uiDir, 'package.json'));
const puppeteer = require('puppeteer-core');

const args = process.argv.slice(2);
const flag = n => args.find(a => a.startsWith(`--${n}`));
const urlArg = args.find(a => /^https?:/.test(a));
const shots = !flag('no-shots');
const only = flag('only')?.split('=')[1];
const sizes = (flag('sizes')?.split('=')[1] ?? '1920x1080,1440x900').split(',').map(s => s.split('x').map(Number));
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const shotDir = path.join(root, 'ui-mockups', 'screenshots', 'app');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function startPreview() {
  console.log('building ui …');
  execSync('npx vite build', { cwd: uiDir, stdio: 'inherit', shell: true });
  const port = 4179;
  const p = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: uiDir, shell: true, stdio: 'pipe' });
  const url = `http://localhost:${port}/`;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(url); if (r.ok) return { url, stop: () => killTree(p) }; } catch { /* not yet */ }
    await sleep(250);
  }
  killTree(p);
  throw new Error('vite preview did not start');
}
function killTree(p) {
  try { if (process.platform === 'win32') execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: 'ignore' }); else p.kill(); } catch { /* gone */ }
}

// Each scenario: name + steps run in the page (via window.__bs hooks or DOM) after a fresh load.
const bs = (fn, ...a) => page => page.evaluate(fn, ...a);
const click = sel => async page => { await page.waitForSelector(sel, { timeout: 3000 }); await page.click(sel); };
const key = k => async page => { const parts = k.split('+'); const last = parts.pop(); for (const m of parts) await page.keyboard.down(m); await page.keyboard.press(last); for (const m of parts.reverse()) await page.keyboard.up(m); };

const MENUS = ['File', 'Edit', 'View', 'Place', 'Simulate', 'Analysis', 'Tools', 'Examples', 'Help'];
const SCENARIOS = [
  { name: 'main', steps: [] },
  ...MENUS.map(m => ({ name: `menu-${m.toLowerCase()}`, steps: [click(`[data-menu="${m}"]`)] })),
  { name: 'toolbar-more', steps: [async page => { const b = await page.$('.tool-more .tb'); if (b) await b.click(); }] },
  { name: 'palette', steps: [key('Control+k')] },
  { name: 'palette-query', steps: [key('Control+k'), page => page.keyboard.type('mos')] },
  { name: 'examples', steps: [key('e')] },
  { name: 'example-open', steps: [key('e'), async page => { await sleep(300); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await sleep(800); }] },
  { name: 'examples-search', steps: [key('e'), page => page.keyboard.type('buck')] },
  { name: 'library-search', steps: [click('#lib-search'), page => page.keyboard.type('lm')] },
  { name: 'library-50k-idle', query: 'bigcatalog=50000', steps: [] },
  { name: 'library-50k', query: 'bigcatalog=50000', steps: [click('#lib-search'), page => page.keyboard.type('lm')] },
  { name: 'library-showall', steps: [click('.sub .more')] },
  { name: 'library-all-open', steps: [bs(() => window.__bs.openAllCategories())] },
  { name: 'inspector-res', steps: [bs(() => window.__bs.select(['RL']))] },
  { name: 'inspector-reg', steps: [bs(() => window.__bs.select(['U1']))] },
  { name: 'inspector-tline', steps: [bs(() => window.__bs.addTline('tline', 'microstrip')), async () => sleep(600)] },
  { name: 'inspector-tline-diff', steps: [bs(() => window.__bs.addTline('tline_diff', 'microstrip')), async () => sleep(600)] },
  { name: 'example-tline-lvds', steps: [bs(() => window.__bs.openExamplePath('transmission-lines/lvds-diff-pair.bsc')), async () => sleep(1500), bs(() => window.__bs.select(['T1'])), async () => sleep(600)] },
  { name: 'example-tline-loads', steps: [bs(() => window.__bs.openExamplePath('transmission-lines/tline-unmatched-loads.bsc')), async () => sleep(1500), bs(() => window.__bs.select(['T2'])), async () => sleep(600)] },
  { name: 'inspector-ctrl-params', steps: [bs(() => window.__bs.addCtrl())] },
  { name: 'inspector-ctrl-code', steps: [bs(() => window.__bs.addCtrl()), click('.insp-tabs button:nth-child(2)')] },
  { name: 'dock-bode', steps: [bs(() => window.__bs.run('view.bode'))] },
  { name: 'dock-fft', steps: [bs(() => window.__bs.run('view.fft'))] },
  { name: 'dock-cursors', steps: [click('.scope-h .r .tb:nth-child(3)')] },
  { name: 'dock-logic', steps: [bs(() => window.__bs.run('view.logic'))] },
  { name: 'dock-console', steps: [bs(() => window.__bs.demoConsole())] },
  { name: 'dock-diagnostics', steps: [bs(() => window.__bs.demoDiags())] },
  { name: 'dock-activity', steps: [bs(() => window.__bs.demoActivity())] },
  { name: 'ai-presence', steps: [bs(() => window.__bs.presence())] },
  { name: 'analysis-empty', steps: [bs(() => window.__bs.run('view.analysis'))] },
  { name: 'analysis-tran', steps: [bs(() => window.__bs.runAnalysis('tran'))] },
  { name: 'analysis-tran-cursors', steps: [bs(() => window.__bs.runAnalysis('tran')), click('.an-tools .tb:nth-child(1)')] },
  { name: 'analysis-ac', steps: [bs(() => window.__bs.runAnalysis('ac'))] },
  { name: 'analysis-op', steps: [bs(() => window.__bs.runAnalysis('op'))] },
  { name: 'analysis-step', steps: [bs(() => window.__bs.runAnalysis('step'))] },
  { name: 'analysis-fft', steps: [bs(() => window.__bs.runAnalysis('fft'))] },
  { name: 'split-crossprobe', steps: [bs(() => window.__bs.runAnalysis('tran')), bs(() => window.__bs.run('view.split')), bs(() => window.__bs.crossProbe()), async () => sleep(5000)] },
  { name: 'split', steps: [bs(() => window.__bs.runAnalysis('tran')), bs(() => window.__bs.run('view.split'))] },
  ...['tran', 'ac', 'dc', 'op', 'step', 'fft'].map(k => ({ name: `setup-${k}`, steps: [bs(k2 => window.__bs.setup(k2), k)] })),
  { name: 'wizard-types', steps: [bs(() => { window.__bs.wizard(0); })] },
  ...[0, 1, 2, 3, 4, 5, 6].map(i => ({ name: `wizard-step${i + 1}`, steps: [bs(n => window.__bs.wizard(n), i)] })),
  ...[['D1', 'library'], ['D1', 'quick'], ['U1', 'advanced'], ['RL', 'quick'], ['C1', 'library']].map(([id, tab]) => ({ name: `model-${id}-${tab}`, steps: [bs((i, t) => window.__bs.model(i, t), id, tab)] })),
  { name: 'export-image', steps: [bs(() => window.__bs.run('file.exportPng'))] },
  { name: 'import-report', steps: [bs(() => window.__bs.importDemo())] },
  { name: 'shortcuts', steps: [bs(() => window.__bs.run('help.shortcuts'))] },
  { name: 'about', steps: [bs(() => window.__bs.run('help.about'))] },
  { name: 'tabs', steps: [bs(() => window.__bs.run('file.new')), bs(() => window.__bs.run('file.new'))] },
  { name: 'light', steps: [bs(() => window.__bs.run('view.theme')), bs(() => window.__bs.select(['C1']))] },
];

async function main() {
  const server = urlArg ? { url: urlArg, stop: () => {} } : await startPreview();
  const checks = readFileSync(path.join(here, 'checks.js'), 'utf8');
  const allow = JSON.parse(readFileSync(path.join(here, 'allow.json'), 'utf8'));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });
  if (shots) mkdirSync(shotDir, { recursive: true });
  let total = 0;
  const errors = [];
  try {
    let page = await browser.newPage();
    const fresh = async () => { try { await page.close(); } catch { /* gone */ } page = await browser.newPage(); page.on('pageerror', e => errors.push(`page error: ${e.message}`)); };
    page.on('pageerror', e => errors.push(`page error: ${e.message}`));
    for (const [w, h] of sizes) {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
      for (const sc of SCENARIOS) {
        if (only && !sc.name.includes(only)) continue;
        try {
        await page.goto(server.url + '?audit=1' + (sc.query ? '&' + sc.query : ''), { waitUntil: 'networkidle0' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => !!window.__bs, { timeout: 5000 });
        await page.evaluate(() => window.__bs.pause());
        for (const st of sc.steps) { await st(page); await sleep(120); }
        await sleep(350);
        await page.evaluate(checks);
        await page.evaluate(a => { window.__uiAuditAllow = a; }, allow);
        const probs = await page.evaluate(() => window.__uiAudit());
        const tag = `${w}x${h} ${sc.name}`;
        if (probs.length) {
          total += probs.length;
          console.log(`\n✗ ${tag}: ${probs.length} problem(s)`);
          for (const p of probs) console.log(`   [${p.kind}] ${p.where}  “${p.text}”${p.detail ? '  (' + p.detail + ')' : ''}`);
        } else console.log(`✓ ${tag}`);
        if (shots) await page.screenshot({ path: path.join(shotDir, `${w}x${h}-${sc.name}.png`) });
        } catch (e) {
          errors.push(`${w}x${h} ${sc.name}: scenario failed: ${e.message}`);
          console.log(`! ${w}x${h} ${sc.name}: ${e.message}`);
          await fresh(); await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
        }
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }
  for (const e of errors) console.log(e);
  console.log(`\n${total === 0 && !errors.length ? 'PASS' : 'FAIL'}: ${total} problem(s), ${errors.length} page error(s)`);
  process.exit(total || errors.length ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(2); });
