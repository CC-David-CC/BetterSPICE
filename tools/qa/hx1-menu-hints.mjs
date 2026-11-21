// Hunt HX1-7: the right-click menus name the keys as they are bound now. After Help > Keyboard shortcuts rebinds a key,
// the canvas menu said "Place resistor R" (R then did nothing) and the part menu "Calculate… Ctrl Shift C".
//   node tools/qa/hx1-menu-hints.mjs --url http://localhost:5173/   (a dev server: it rebinds through /src/shell/commands.ts)
import { launch, sleep, opt, gridToScreen } from './lib.mjs';

const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const menuAt = async ([x, y]) => {
  await page.mouse.click(x, y, { button: 'right' });
  await sleep(400);
  const items = await ev(() => [...document.querySelectorAll('.bs-menu button')].map(b => b.innerText.replace(/\s+/g, ' ').trim()));
  await page.keyboard.press('Escape'); await sleep(200);
  return items;
};
const empty = [330, 680];
const partAt = async id => { const p = await ev(i => window.__bsState.C.doc.peek().parts.find(q => q.id === i).pins, id); return gridToScreen(page, (p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2); };
const want = (keys) => [`Place resistor ${keys[0]}`, `Place capacitor ${keys[1]}`, `Place DC source ${keys[2]}`, `Place ground ${keys[3]}`, `Wire ${keys[4]}`, `Net label ${keys[5]}`, `Fit view ${keys[6]}`];

for (const [name, binds] of [['default keys', null], ['rebound keys', { 'place.res': 'Alt+Shift+1', 'place.cap': 'Alt+Shift+2', 'place.vdc': 'Alt+Shift+3', 'tool.gnd': 'Alt+Shift+4', 'tool.wire': 'Alt+Shift+5', 'tool.label': 'Alt+Shift+6', 'view.fit': 'Alt+Shift+7', 'tools.calc': 'Alt+Shift+8' }]]) {
  await boot();
  await ev(() => { localStorage.clear(); window.__bs.pause(); });
  if (binds) await ev(async b => { const m = await import('/src/shell/commands.ts'); for (const [id, k] of Object.entries(b)) m.setBinding(id, k, true); }, binds);
  await sleep(300);
  const keys = binds ? Object.values(binds).map(k => k.replace(/\+/g, ' ')) : ['R', 'C', 'V', 'G', 'W', 'N', 'F', 'Ctrl Shift C'];
  const canvas = await menuAt(empty);
  check(want(keys).every(w => canvas.includes(w)), `${name}: the canvas menu names the bound keys`, JSON.stringify(canvas));
  const part = await menuAt(await partAt('RL'));
  check(part.includes(`Calculate… ${keys[7]}`), `${name}: the part menu's Calculate names its key`, JSON.stringify(part.filter(t => /Calculate/.test(t))));
}
await ev(() => localStorage.clear());
if (errors.length) { bad++; console.log('page errors', errors); }
console.log(bad ? `${bad} failed` : 'ALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);
