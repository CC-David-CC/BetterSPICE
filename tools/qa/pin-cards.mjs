// Pinned live values cards (P27, ui/src/editor/pinCards.ts) in a real browser, with the real mouse and keyboard:
//   1. O over three parts of examples/oscillators/555-astable.bsc (U1, C1, R1) pins a card on each, with a leader line;
//      no undo step is added
//   2. each card is dragged by its title row to a new spot: it lands where it was dropped and part.card holds the new
//      offset (grid units from the part's centre)
//   3. the part C1 is dragged on the schematic: its card keeps its offset and moves on screen by the same amount
//   4. pan and zoom: the card stays on the same schematic point
//   5. fold to one line and back with the chevron, unpin with the cross (and pin again from the right-click menu)
//   6. save (the .bsc text) and open it again: the three cards come back at their places, folded state kept
//   7. delete C1 (card gone), Undo (card back at its place); copy and paste U1: the copy has a card too
//   8. Export image with "Pinned live values" on draws the cards (SVG has the card text), off by default (none)
//   node tools/qa/pin-cards.mjs [--url http://localhost:5175/ | --dir ui/dist] [--shots D:/somewhere] [--theme light]
//   desktop app: python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> -- node tools/qa/pin-cards.mjs --shots <dir>
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, serveDir, opt, root } from './lib.mjs';
import { connect } from './real-exe-lib.mjs';

const SHOTS = opt('--shots', '');
const DIR = opt('--dir', '');
const THEME = opt('--theme', '');
const doc = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'oscillators', '555-astable.bsc'), 'utf8'));

// the desktop exe (BS_CDP from real-exe.py) or headless Chrome on a dev server or a built UI folder
const EXE = !!process.env.BS_CDP;
const H0 = EXE ? await connect() : await launch({ width: 1600, height: 900 });
const { page, ev } = H0;
const takeErrors = EXE ? () => H0.log.errors.filter(e => !/favicon|WebSocket|ERR_CONNECTION_REFUSED/.test(e)) : H0.takeErrors;
const boot = EXE ? async () => {
  await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
  await sleep(1500);
} : H0.boot;
const srv = DIR ? await serveDir(path.resolve(DIR)) : null;
let fails = 0;
const check = (name, ok, info = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? ' :: ' + info : ''}`); };
const shot = async name => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;

await boot('', srv ? srv.url : opt('--url', 'http://localhost:5175/'));
if (THEME) { await ev(t => window.__bs.run('view.theme.' + t), THEME); await sleep(500); }
await ev(d => window.__bsState.C.openDoc(d, '555-astable'), doc);
await sleep(800);
await ev(() => { window.__bsEditor.fit(false); window.__bsState.S.play?.(); });
await sleep(2500);

/** screen centre of a part's body (page px) */
const partAt = id => ev(id => {
  const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(), g = e.ensureGeo().byId.get(id);
  return g ? [r.left + e.ox + (g.box[0] + g.box[2]) / 2 * e.scale, r.top + e.oy + (g.box[1] + g.box[3]) / 2 * e.scale] : null;
}, id);
const cardBox = id => ev(id => { const el = document.querySelector(`.bs-pc[data-pc="${id}"]`); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, text: el.innerText, line: el.classList.contains('line') }; }, id);
const stored = () => ev(() => Object.fromEntries(window.__bsState.C.doc.peek().parts.filter(p => p.card).map(p => [p.id, p.card])));
const leaders = () => ev(() => document.querySelectorAll('.bs-pc-lead line').length);
const ctrl = async k => { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); };
const canUndo = () => ev(() => window.__bsState.C.canUndo.peek());

// 1. pin three parts with O over each
const undoBefore = await canUndo();
for (const id of ['U1', 'C1', 'R1']) {
  const p = await partAt(id);
  await page.mouse.move(p[0], p[1]);
  await sleep(150);
  await page.keyboard.press('o');
  await sleep(250);
}
// the schematic area on the page: drop spots and "mouse away" are placed in it
const area = await ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const away = async () => { await page.mouse.move(area.x + area.w - 5, area.y + area.h - 5); await sleep(300); };
await away();
await sleep(500);
let st = await stored();
check('O pins three cards', ['U1', 'C1', 'R1'].every(id => st[id]), JSON.stringify(st));
check('three cards on screen', (await ev(() => document.querySelectorAll('.bs-pc').length)) === 3);
check('a leader line per card', (await leaders()) === 3, String(await leaders()));
check('pinning adds no undo step', (await canUndo()) === undoBefore);
const u1 = await cardBox('U1');
check('U1 card shows Output and the pin table', /Output/.test(u1?.text ?? '') && /PINS/.test(u1?.text ?? '') && /TRIG/.test(u1?.text ?? ''), (u1?.text ?? '').replace(/\s+/g, ' ').slice(0, 120));
check('C1 card shows Energy', /Energy/.test((await cardBox('C1'))?.text ?? ''));
await shot('01-pinned');

// 2. drag each card by its title row
const at = (fx, fy) => [Math.round(area.x + area.w * fx), Math.round(area.y + area.h * fy)];
const targets = { U1: at(0.78, 0.05), C1: at(0.1, 0.6), R1: at(0.8, 0.85) };
for (const [id, [tx, ty]] of Object.entries(targets)) {
  const b = await cardBox(id);
  const gx = b.x + 40, gy = b.y + 12; // on the title row, left of the buttons
  await page.mouse.move(gx, gy); await page.mouse.down();
  for (let k = 1; k <= 8; k++) { await page.mouse.move(gx + (tx - b.x) * k / 8, gy + (ty - b.y) * k / 8); await sleep(20); }
  await page.mouse.up();
  await sleep(300);
  const a = await cardBox(id);
  check(`${id} card lands where it was dropped`, near(a.x, tx, 2) && near(a.y, ty, 2), `${Math.round(a.x)},${Math.round(a.y)} for ${tx},${ty}`);
}
const st2 = await stored();
check('each drag changed the stored offset', ['U1', 'C1', 'R1'].every(id => st2[id].dx !== st[id].dx || st2[id].dy !== st[id].dy), JSON.stringify(st2));
check('dragging adds no undo step', (await canUndo()) === undoBefore);
await shot('02-dragged');

// 3. move the part C1: the card follows with its offset
const c1Before = await cardBox('C1'), c1p = await partAt('C1');
await page.mouse.move(c1p[0], c1p[1]); await page.mouse.down();
const step = await ev(() => 20 * window.__bsEditor.scale);
for (let k = 1; k <= 6; k++) { await page.mouse.move(c1p[0] + step * 3 * k / 6, c1p[1] + step * 2 * k / 6); await sleep(25); }
await page.mouse.up();
await sleep(500);
const c1p2 = await partAt('C1'), c1After = await cardBox('C1');
const pdx = c1p2[0] - c1p[0], pdy = c1p2[1] - c1p[1];
check('C1 moved on the schematic', Math.abs(pdx) > 5 || Math.abs(pdy) > 5, `${pdx.toFixed(1)},${pdy.toFixed(1)}`);
check('C1 card moved with it by the same amount', near(c1After.x - c1Before.x, pdx, 1.5) && near(c1After.y - c1Before.y, pdy, 1.5), `card ${(c1After.x - c1Before.x).toFixed(1)},${(c1After.y - c1Before.y).toFixed(1)} part ${pdx.toFixed(1)},${pdy.toFixed(1)}`);
const st3 = await stored();
check('the offset is kept through the part move', st3.C1.dx === st2.C1.dx && st3.C1.dy === st2.C1.dy);
await shot('03-part-moved');
// Undo of the move (the move is a circuit edit): the part goes back and the card with it, offset unchanged
await ev(() => window.__bsState.C.select([]));
await ctrl('z'); await sleep(500);
const c1p3 = await partAt('C1'), c1Back = await cardBox('C1');
check('Undo of the move takes part and card back', near(c1p3[0], c1p[0], 1) && near(c1p3[1], c1p[1], 1) && near(c1Back.x, c1Before.x, 1.5) && near(c1Back.y, c1Before.y, 1.5));

// 4. pan and zoom keep the card on its schematic point (the offset times the zoom)
const rel = async id => { const b = await cardBox(id), p = await partAt(id), s = await ev(() => window.__bsEditor.scale); return [(b.x - p[0]) / s, (b.y - p[1]) / s]; };
const r0 = await rel('U1');
await page.mouse.move(area.x + area.w / 2, area.y + area.h / 2);
await page.mouse.wheel({ deltaY: -240 });
await sleep(500);
const r1 = await rel('U1');
check('zoom keeps the card on its schematic point', near(r0[0], r1[0], 2) && near(r0[1], r1[1], 2), `${r0.map(Math.round)} vs ${r1.map(Math.round)}`);
await ev(() => window.__bsEditor.fit(false));
await sleep(400);

// 5. fold, open, unpin, pin from the menu
const foldBtn = async id => { const b = await ev(id => { const r = document.querySelector(`.bs-pc[data-pc="${id}"] [data-act="fold"]`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, id); await page.mouse.click(b[0], b[1]); await sleep(300); };
await foldBtn('R1');
check('the chevron folds the card to one line', (await cardBox('R1')).line && (await stored()).R1.fold === true);
check('the one-line card shows V, I and P', /V[\s\S]*I[\s\S]*P/.test((await cardBox('R1')).text));
await shot('04-folded');
await foldBtn('R1'); await foldBtn('R1'); // open and fold again: R1 stays folded for the save
const xb = await ev(() => { const r = document.querySelector('.bs-pc[data-pc="C1"] [data-act="close"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
const c1Card = (await stored()).C1;
await page.mouse.click(xb[0], xb[1]); await sleep(300);
check('the cross unpins the card', !(await stored()).C1 && !(await cardBox('C1')));
const c1m = await partAt('C1');
await page.mouse.click(c1m[0], c1m[1], { button: 'right' }); await sleep(300);
const item = await ev(() => [...document.querySelectorAll('.bs-menu [role="menuitem"]')].map(x => x.textContent.trim()).find(t => /^Pin live values/.test(t)) ?? null);
check('the right-click menu offers Pin live values with O', !!item && /O$/.test(item), String(item));
const mi = await ev(() => { const el = [...document.querySelectorAll('.bs-menu [role="menuitem"]')].find(x => /^Pin live values/.test(x.textContent.trim())); const r = el?.getBoundingClientRect(); return r ? [r.left + 20, r.top + r.height / 2] : null; });
if (mi) await page.mouse.click(mi[0], mi[1]);
await sleep(400);
check('the menu item pins the card again', !!(await stored()).C1);
// back to the place it had (one set op: the same as a drag)
await ev(c => window.__bsState.C.applyOps({ op: 'set', id: 'C1', key: 'card', value: c }, 'user', { view: true }), c1Card);
await sleep(300);

// 6. save and open again
const before = await stored();
const text = await ev(() => window.__bsState.C.serialize(window.__bsState.C.root.peek(), true));
check('the saved .bsc holds the cards', /"card": \{/.test(text) && JSON.parse(text).parts.filter(p => p.card).length === 3);
await ev(() => window.__bsState.C.openDoc({ bsc: 1, name: 'blank', parts: [], wires: [], labels: [], probes: [] }, 'blank'));
await sleep(500);
check('another document: no cards', (await ev(() => document.querySelectorAll('.bs-pc').length)) === 0);
await ev(t => window.__bsState.C.openDoc(JSON.parse(t), '555-astable'), text);
await sleep(1200);
const after = await stored();
check('reopened: the three cards are back with their offsets and fold', JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
check('reopened: three cards on screen', (await ev(() => document.querySelectorAll('.bs-pc').length)) === 3);
await shot('05-reopened');

// 7. delete and undo, copy and paste
const c1Saved = after.C1;
await ev(() => window.__bsState.C.select(['C1']));
await page.keyboard.press('Delete'); await sleep(400);
check('delete takes the card along', !(await cardBox('C1')) && !(await stored()).C1);
await ctrl('z'); await sleep(500);
const und = (await stored()).C1;
check('Undo brings the card back at its place', !!und && und.dx === c1Saved.dx && und.dy === c1Saved.dy && !!(await cardBox('C1')), JSON.stringify(und));
await ev(() => window.__bsState.C.select(['U1']));
await ctrl('c'); await sleep(150);
await page.mouse.move(area.x + area.w * 0.15, area.y + area.h * 0.3);
await ctrl('v'); await sleep(600);
const pasted = await ev(() => window.__bsState.C.doc.peek().parts.filter(p => p.type === 'timer555' && p.id !== 'U1').map(p => [p.id, p.card ?? null]));
check('a pasted copy of U1 has its own card', pasted.length === 1 && !!pasted[0][1], JSON.stringify(pasted));
await ctrl('z'); await sleep(400);

// 8. export
const svgOff = await ev(() => window.__bsState.exportSvg({}));
const svgOn = await ev(() => window.__bsState.exportSvg({ pinCards: true }));
check('Export image leaves the cards out by default', !/>PINS</.test(svgOff));
check('Export image with Pinned live values draws them', />PINS</.test(svgOn) && />Energy</.test(svgOn));

const errs = takeErrors();
check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
if (EXE) H0.browser.disconnect(); else await H0.browser.close();
srv?.close();
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
process.exit(fails ? 1 : 0);
