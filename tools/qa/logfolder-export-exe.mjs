// Two desktop-only paths in the real exe (0.8.3 checks):
//  1. Help > Open log folder runs the file manager on the app's config folder (the folder holding the log). An
//     explorer.exe stand-in placed next to the exe records its arguments, so no window opens on the desktop:
//     Windows looks in the app's own folder before System32 when a program name has no path.
//  2. File > Export SPICE netlist of a circuit with no ground says the real cause (UX-5), not "The vendor models could
//     not be read".
//   python tools/qa/real-exe.py --exe <harness> --scratch <S> --identifier <id> --port <p> --env BSPICE_PORT=1 \
//     --env BSPICE_TEST_DIALOG_FILE=<S>/q.txt -- node tools/qa/logfolder-export-exe.mjs --calls <exe dir>/explorer-calls.txt --q <S>/q.txt --out <S>/x.cir
import { existsSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const calls = arg('--calls'), q = arg('--q'), out = arg('--out');
const { browser, page, ev } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(2500);
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const toasts = () => ev(() => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()));

// 1. Open log folder
if (existsSync(calls)) rmSync(calls);
const menu = await ev(() => { const c = window.__bs.commandObjects().find(c => c.id === 'help.logFolder'); return c ? { label: c.label, menu: c.menuPath, enabled: typeof c.enabled === 'function' ? c.enabled() : c.enabled !== false } : null; });
check(!!menu && menu.enabled !== false && menu.menu === 'Help/Open log folder', 'Help > Open log folder is in the menu and enabled in the window', JSON.stringify(menu));
await ev(() => window.__bs.run('help.logFolder'));
for (let i = 0; i < 20 && !existsSync(calls); i++) await sleep(250);
const got = existsSync(calls) ? readFileSync(calls, 'utf8').trim() : '';
check(!!got, 'the file manager was started', got);
const dir = got.split(' | ')[0];
check(!!dir && existsSync(dir) && statSync(dir).isDirectory(), 'with a folder that exists', dir);
const info = await ev(() => window.__TAURI_INTERNALS__.invoke('app_info')).catch(e => ({ err: String(e) }));
const logFile = info?.logFile ?? '';
check(!!logFile && !!dir && logFile.toLowerCase().startsWith(dir.toLowerCase().replace(/[\\/]+$/, '')), 'the folder is the one that holds the log', logFile || JSON.stringify(info));
const t1 = await toasts();
check(!t1.some(t => /not|fail|cannot/i.test(t)), 'no error toast', JSON.stringify(t1));

// 2. Export SPICE netlist with no ground
writeFileSync(q, out + '\n');
const opened = await ev(() => {
  window.__bsState.S.pause?.();
  return window.__bs.openDocJson({ bsc: 1, name: 'noground', sim: {}, parts: [{ id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[0, 0], [0, 4]], p: { r: 1000 } }], wires: [], labels: [], probes: [] }, 'noground.bsc');
});
await sleep(1200);
const doc = await ev(() => { const r = window.__bsState.C.root.peek(); return { parts: r.parts.map(p => p.type), gnd: r.parts.some(p => p.type === 'gnd') }; });
check(opened && doc.parts.length === 2 && !doc.gnd, 'a circuit with no ground is open', JSON.stringify(doc));
await ev(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); });
await ev(() => window.__bs.run('file.exportNetlist'));
let t2 = [];
for (let i = 0; i < 30; i++) { await sleep(300); t2 = await toasts(); if (t2.some(t => /Netlist export|Exported/.test(t))) break; }
const msg = t2.find(t => /Netlist export|Exported/.test(t)) ?? '';
check(/no ground/i.test(msg) && !/vendor models/i.test(msg), 'the export names the missing ground, not the vendor models', msg);
check(!existsSync(out), 'no netlist file was written');
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
