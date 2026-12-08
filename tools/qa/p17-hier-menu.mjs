// P17: File > "Export SPICE netlist with sheets as subcircuits…" is off without sheets (with the reason), on with sheets,
// and writes a .cir with .subckt and X lines; the flat command still writes the flat deck. Screenshot of the File menu.
//   node tools/qa/p17-hier-menu.mjs --url http://localhost:5173/
import { launch, sleep, OUT } from './lib.mjs';
import path from 'node:path';
const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
await boot();
await ev(() => { window.__bs.pause(); window.__blobs = []; window.__clicked = []; const o = URL.createObjectURL.bind(URL); URL.createObjectURL = b => { b.text().then(t => window.__blobs.push(t)); return o(b); }; HTMLAnchorElement.prototype.click = function () { window.__clicked.push(this.download); }; });
const cmd = () => ev(async () => { const m = await import('/src/shell/commands.ts'); const c = m.allCommands().find(x => x.id === 'file.exportNetlistHier'); return c && { enabled: c.enabled ? !!c.enabled() : true, hint: c.disabledHint }; });
const c0 = await cmd();
check(c0 && c0.enabled === false, 'off for a circuit without sheets', JSON.stringify(c0));
await ev(async () => { await window.__bs.openExamplePath('combinational-logic/alu-slice-1bit.bsc'); });
await sleep(800);
const c1 = await cmd();
check(c1 && c1.enabled !== false, 'on for a circuit with sheets', JSON.stringify(c1));
await ev(() => window.__bs.run('file.exportNetlistHier'));
await sleep(2500);
const r = await ev(() => ({ t: window.__blobs[0], name: window.__clicked[0], toast: document.querySelector('.toast')?.textContent }));
check(!!r.t && /^\.subckt /m.test(r.t) && /^X/m.test(r.t), 'hier export has .subckt and X lines', `${r.name} ${(r.t || '').split('\n').length} lines | ${(r.toast || '').slice(0, 120)}`);
await ev(() => { window.__blobs = []; return window.__bs.run('file.exportNetlist'); });
await sleep(1500);
const f = await ev(() => window.__blobs[0]);
check(!!f && !/^\.subckt /m.test(f), 'flat export unchanged: no .subckt');
// the File menu picture
const btn = await page.evaluateHandle(() => [...document.querySelectorAll('.menu .mbtn')].find(b => /^File$/.test(b.innerText.trim())));
await btn.click(); await sleep(500);
await page.screenshot({ path: path.join(OUT, 'p17-file-menu.png') });
console.log('screenshot', path.join(OUT, 'p17-file-menu.png'));
if (errors.length) { bad++; console.log('page errors', errors); }
console.log(bad ? `${bad} failed` : 'ALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);
