// P13: the Assign model preview and the library hover card show the symbol a model draws (approved screens sym-assign and
// sym-library). The desktop's model_symbol answer is stubbed (the browser has no .asy files): the LT5400 symbol from
// D:/BetterSPICE-temp/agents/ps13/lt5400-sym.json (made by `P13_DUMP=<file> cargo test -p bs-import --test modelsym`).
//   node tools/qa/p13-preview.mjs --url http://localhost:5173/ [--sym <lt5400-sym.json>]
import fs from 'node:fs';
import { launch, opt, sleep } from './lib.mjs';
const dump = JSON.parse(fs.readFileSync(opt('--sym', 'D:/BetterSPICE-temp/agents/ps13/lt5400-sym.json'), 'utf8'));
const { page, boot, ev, takeErrors } = await launch({ width: 2000, height: 1100 });
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
await boot();
const pins = [[21, 13], [21, 15], [21, 17], [21, 19], [27, 19], [27, 17], [27, 15], [27, 13], [24, 21]];
const doc = { bsc: 1, name: 'LT5400', parts: [{ id: 'U1', type: 'subckt', pins, p: { title: 'LT5400-1', model: 'LT5400-1', pinout: '1:l 2:l 3:l 4:l 5:r 6:r 7:r 8:r 9:b' } }], wires: [], labels: [], probes: [], graphics: [] };
await ev(d => window.__bs.openDocJson(d, 'p13.bsc'), doc); await sleep(1200);
await ev(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Not now'); b && b.click(); window.__bs.pause(); });
// the browser has no model_symbol: no block at all
await ev(() => { window.__bs.select(['U1']); }); await sleep(400);
await ev(() => [...document.querySelectorAll('button')].find(e => /^Assign model/.test(e.textContent.trim())).click()); await sleep(2000);
check(await ev(() => !document.querySelector('[data-model-symbol]')), 'no desktop, no symbol block');
await ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); await sleep(400);
// the desktop's answer
await ev(d => { window.__TAURI_INTERNALS__ = { invoke: async cmd => cmd === 'model_symbol' ? { symbol: d.symbol, symPins: d.symPins, source: 'C:/lib/sym/LT5400.asy', matched: 4 } : null, transformCallback: () => 0 }; }, dump);
await ev(() => window.__bs.select(['U1'])); await sleep(500);
await ev(() => [...document.querySelectorAll('button')].find(e => /^Assign model/.test(e.textContent.trim())).click()); await sleep(1500);
await page.keyboard.type('LT5400'); await sleep(1500);
await ev(() => { const r = [...document.querySelectorAll('.mrow')].find(x => /LT5400-2/.test(x.textContent)); r && r.click(); }); await sleep(1500);
const a = await ev(() => { const b = document.querySelector('.md-prev [data-model-symbol]'); return b && { svg: !!b.querySelector('svg'), text: b.textContent }; });
check(!!a && a.svg, 'Assign model: the LT5400 symbol is drawn', a?.text?.slice(0, 80));
check(!!a && /LTspice LT5400\.asy/.test(a.text) && /same grid points/.test(a.text), 'Assign model: names the .asy and says the wires stay');
await ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); await sleep(500);
await ev(() => document.querySelector('.lib input')?.focus());
await page.keyboard.type('LT5400'); await sleep(1500);
const row = await page.evaluateHandle(() => [...document.querySelectorAll('.mrow')].find(x => /LT5400-1/.test(x.textContent)));
await row.hover(); await sleep(1800);
const h = await ev(() => { const c = document.querySelector('.kf-card [data-model-symbol]'); return c && { svg: !!c.querySelector('svg'), rows: [...c.querySelectorAll('tr')].map(r => r.textContent) }; });
check(!!h && h.svg, 'Library card: the symbol is drawn');
check(!!h && h.rows.join('|') === 'SymbolLTspice LT5400.asy|Pins9, as in the model|Drawn4 matched resistors', 'Library card: Symbol, Pins, Drawn rows', JSON.stringify(h?.rows));
const errs = takeErrors().filter(e => !/47800|WebSocket/.test(e));
if (errs.length) { bad++; console.log('errors', errs); }
console.log(bad ? bad + ' failed' : 'all passed');
process.exit(bad ? 1 : 0);
