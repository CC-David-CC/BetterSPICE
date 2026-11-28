// V1 (owner, 28 Nov): the duty cycle in % next to the period. The pulse source's Inspector has a Duty cycle field and
// slider under its width: typing 25 % sets the width, a new width moves the duty, the slider drags it (one undo step), the
// limits are the ones the edges leave. The square sources show and edit their duty in %, and the schematic label and the
// Measurements value column give it.
//   node tools/qa/v1-duty-inspector.mjs --dir <built ui dir> [--shots <dir>]
// Exit 1 on any FAIL.
import path from 'node:path';
import { launch, serveDir, sleep, OUT } from './lib.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const srv = await serveDir(opt('--dir', 'ui/dist'));
const { browser, page, boot, ev } = await launch();
const shotDir = opt('--shots', OUT);
const shot = async (n, clip) => { const p = path.join(shotDir, n + '.png'); await page.screenshot({ path: p, clip }); console.log('shot ' + p); };
const part = id => ev(id => window.__bsState.C.root.value.parts.find(p => p.id === id)?.p, id);
const insp = () => ev(() => { const r = document.querySelector('.insp, aside .inspector, [aria-label="Inspector"]') ?? document.querySelector('#fg-duty')?.closest('aside'); const b = r?.getBoundingClientRect(); return b ? { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, 900) } : null; });
const typeIn = async (sel, text) => { await page.click(sel, { clickCount: 3 }); await page.keyboard.type(text); await page.keyboard.press('Enter'); await sleep(300); };
try {
  await boot('', srv.url);
  await ev(() => window.__bs.run('file.new'));
  await sleep(500);
  await ev(() => window.__bsState.C.applyOps([
    { op: 'add', part: { id: 'V1', type: 'vpulse', at: [10, 10], p: { v1: 0, v2: 5, period: 1e-3, width: 2.5e-4, rise: 1e-5, fall: 3e-5 } } },
    { op: 'add', part: { id: 'V2', type: 'vsquare', at: [30, 10], p: { freq: 2e3, duty: 0.125 } } },
    { op: 'add', part: { id: 'G1', type: 'gnd', at: [10, 20] } }]));
  await ev(() => window.__bs.run('view.fit'));
  await ev(() => window.__bs.select(['V1']));
  await sleep(600);
  const v0 = await ev(() => document.querySelector('#fg-duty')?.value);
  check(parseFloat(v0) === 27, 'vpulse: the Duty cycle field reads 27 % (period 1 ms, width 250 µs, edges 10 µs and 30 µs)', String(v0));
  const lab = await ev(() => [...document.querySelectorAll('[data-testid="pulse-duty"] label, [data-testid="pulse-duty"] .insp-lab')].map(l => l.textContent).join('|'));
  check(/Duty cycle/.test(lab), 'the field is named Duty cycle', lab);
  const order = await ev(() => [...document.querySelectorAll('.insp-field input.input, .insp-field input.insp-in')].map(i => i.id));
  const ids = order.filter(Boolean);
  check(ids.indexOf('fg-duty') === ids.indexOf('fg-width') + 1 && ids.indexOf('fg-period') < ids.indexOf('fg-width'), 'it sits under Period and Pulse width', ids.join(','));
  await ev(() => document.querySelector('[data-testid="pulse-duty"]').scrollIntoView({ block: 'center' }));
  await sleep(200);
  await shot('v1-duty-vpulse-inspector', await insp());
  // type 50 %: width = 0.5 ms - 20 µs
  await typeIn('#fg-duty', '50');
  let p = await part('V1');
  check(Math.abs(p.width - 4.8e-4) < 1e-12, 'typing 50 % sets the width to 480 µs', String(p.width));
  // a new width moves the duty
  await typeIn('#fg-width', '100u');
  check(parseFloat(await ev(() => document.querySelector('#fg-duty').value)) === 12, 'a 100 µs width reads 12 %', await ev(() => document.querySelector('#fg-duty').value));
  // the limits: 98 % is the most (only the edges left), 99 % is refused with the reason
  await page.click('#fg-duty', { clickCount: 3 }); await page.keyboard.type('99'); await sleep(300);
  const err = await ev(() => document.querySelector('[data-testid="pulse-duty"] .pi-err')?.textContent ?? '');
  await page.keyboard.press('Enter'); await sleep(300);
  p = await part('V1');
  check(/98/.test(err) && Math.abs(p.width - 1e-4) < 1e-12, '99 % is refused (at most 98 % with these edges), the width stays', `${err} · width ${p.width}`);
  await ev(() => window.__bs.select(['V1']));
  await sleep(300);
  await ev(() => document.querySelector('[data-testid="pulse-duty"]').scrollIntoView({ block: 'center' }));
  await sleep(200);
  // the slider: to its top end, one undo step
  const undo0 = await ev(() => window.__bs.commandObjects().find(c => c.id === 'edit.undo')?.enabled?.());
  const sl = await page.$('[data-testid="pulse-duty"] input[type="range"]');
  const bb = await sl.boundingBox();
  await page.mouse.move(bb.x + bb.width * 0.25, bb.y + bb.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) { await page.mouse.move(bb.x + bb.width * (0.25 + 0.075 * k), bb.y + bb.height / 2); await sleep(40); }
  await page.mouse.up();
  await sleep(400);
  p = await part('V1');
  const dNow = (p.width + 2e-5) / 1e-3;
  check(dNow > 0.9 && p.width <= 1e-3 - 4e-5 + 1e-15, 'dragging the slider to the right end sets a width near the most the edges leave', `width ${p.width}, duty ${(dNow * 100).toFixed(2)} %`);
  const f = await ev(() => document.querySelector('#fg-duty').value);
  check(Math.abs(parseFloat(f) - dNow * 100) < 0.01, 'the field follows the slider', `${f} %`);
  await ev(() => window.__bs.run('edit.undo'));
  await sleep(300);
  p = await part('V1');
  check(Math.abs(p.width - 1e-4) < 1e-12 && undo0 !== undefined, 'one Undo puts the width back from before the drag', String(p.width));
  // the schematic label and the Measurements value column
  const lbl = await ev(() => document.querySelector('.meas, [aria-label="Measurements"]')?.textContent ?? document.body.textContent);
  check(/12 %/.test(lbl) && /12\.5 %/.test(lbl), 'Measurements: V1 · 12 %, V2 · 12.5 %', '');
  await ev(() => window.__bs.select([]));
  await sleep(300);
  await shot('v1-duty-schematic');
  // the square source: its duty in %
  await ev(() => window.__bs.select(['V2']));
  await sleep(600);
  const sq = await ev(() => document.querySelector('#fg-duty')?.value);
  check(parseFloat(sq) === 12.5, 'vsquare: Duty cycle 12.5 %', String(sq));
  await shot('v1-duty-vsquare-inspector', await insp());
} finally { await browser.close(); srv.close(); }
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
process.exit(fails ? 1 : 0);
