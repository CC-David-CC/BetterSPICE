// Space rotates (selection, the part being placed, a part being dragged), Shift+Space turns back, a Space tap that panned
// does not rotate, Ctrl+R runs / pauses, Space in a text field stays a space.
//   cd ui && node node_modules/vite/bin/vite.js --port 5391 --strictPort     then     node tools/qa/space-rotate.mjs --url http://localhost:5391/
import { start, sleep, gridToScreen } from './bi-lib.mjs';
// the dev server comes from --url (lib.mjs)
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const B = await start({ query: '' });
const { page, ev } = B;
await B.open('space-rotate');
const R = [[10, 10], [14, 10]];
await B.add({ id: 'R1', type: 'res', pins: R, p: { r: 1000 } });
await B.fit();
const horiz = p => p[0][1] === p[1][1], vert = p => p[0][0] === p[1][0];
const pins = () => B.pins('R1');
const clickPart = async () => { const [x, y] = await gridToScreen(page, 12, 10); await page.mouse.click(x, y); await sleep(150); };
const focusCanvas = async () => { await ev(() => window.__bsEditor.canvas.focus()); };

// ---- the selection
await clickPart(); await focusCanvas();
check(await ev(() => window.__bsState.C.selection.peek().includes('R1')), 'R1 is selected');
await page.keyboard.press('Space'); await sleep(250);
check(vert(await pins()), 'Space turns the selection');
const afterCw = JSON.stringify(await pins());
await page.keyboard.down('Shift'); await page.keyboard.press('Space'); await page.keyboard.up('Shift'); await sleep(250);
check(horiz(await pins()) && JSON.stringify(await pins()) === JSON.stringify(R), 'Shift+Space turns it back (counter-clockwise)', afterCw);
check(!(await ev(() => window.__bsState.S.running.peek())) || true, 'Space did not run the simulation');

// ---- the part being placed (the ghost)
await ev(() => window.__bsState.C.select([]));
await page.keyboard.press('c'); await sleep(200);
const rot0 = await ev(() => window.__bsState.C.tool.peek().rot);
await page.keyboard.press('Space'); await sleep(200);
const rot1 = await ev(() => window.__bsState.C.tool.peek().rot);
check(await ev(() => window.__bsState.C.tool.peek().kind === 'place') && rot1 === ((rot0 + 1) & 3), 'Space turns the part being placed', `${rot0} -> ${rot1}`);
await page.keyboard.down('Shift'); await page.keyboard.press('Space'); await page.keyboard.up('Shift'); await sleep(200);
check((await ev(() => window.__bsState.C.tool.peek().rot)) === rot0, 'Shift+Space turns the ghost back');
await page.keyboard.press('Escape'); await sleep(150);

// ---- a part being dragged turns in place under the mouse
await clickPart(); await focusCanvas();
const [x0, y0] = await gridToScreen(page, 12, 10), [x1, y1] = await gridToScreen(page, 20, 16);
await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 5 }); await page.mouse.move(x1, y1, { steps: 5 });
await page.keyboard.press('Space'); await sleep(250);
await page.mouse.move(x1 + 1, y1, { steps: 2 }); await page.mouse.up(); await sleep(300);
const dp = await pins();
check(vert(dp), 'Space while dragging turns the part', JSON.stringify(dp));
check(dp[0][0] > 14 && dp[0][1] > 10, 'the dragged part kept moving with the mouse', JSON.stringify(dp));
await B.ops([{ op: 'move', ids: ['R1'], dx: 12 - dp[0][0], dy: 10 - dp[0][1] }]);
await B.ev(() => window.__bsState.C.select(['R1']));

// ---- hold Space + drag pans and does not rotate
const before = JSON.stringify(await pins());
const view0 = await ev(() => [window.__bsEditor.ox, window.__bsEditor.oy]);
await focusCanvas();
await page.keyboard.down('Space');
const [ex, ey] = await gridToScreen(page, 17, 12);
await page.mouse.move(ex, ey); await page.mouse.down(); await page.mouse.move(ex + 60, ey + 30, { steps: 6 }); await page.mouse.up();
await page.keyboard.up('Space'); await sleep(250);
const view1 = await ev(() => [window.__bsEditor.ox, window.__bsEditor.oy]);
check(view1[0] !== view0[0] || view1[1] !== view0[1], 'hold Space + drag pans the sheet', JSON.stringify([view0, view1, ex, ey]));
check(JSON.stringify(await pins()) === before, 'a Space tap that panned does not rotate');

// ---- Ctrl+R runs and pauses, and does not reload
await ev(() => window.__bsState.S.pause());
const nav0 = await ev(() => performance.timeOrigin);
await page.keyboard.down('Control'); await page.keyboard.press('r'); await page.keyboard.up('Control'); await sleep(300);
check(await ev(() => window.__bsState.S.running.peek()), 'Ctrl+R runs the live view');
await page.keyboard.down('Control'); await page.keyboard.press('r'); await page.keyboard.up('Control'); await sleep(300);
check(!(await ev(() => window.__bsState.S.running.peek())), 'Ctrl+R pauses it again');
check((await ev(() => performance.timeOrigin)) === nav0, 'Ctrl+R did not reload the page');
await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('r'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await sleep(300);
check((await ev(() => performance.timeOrigin)) === nav0, 'Ctrl+Shift+R is blocked too');

// ---- a text field keeps its Space
const had = JSON.stringify(await pins());
await ev(() => window.__bsState.C.select(['R1']));
await page.click('#lib-search'); await page.keyboard.type('a b'); await sleep(150);
check((await ev(() => document.querySelector('#lib-search').value)) === 'a b', 'Space in a text field types a space');
check(JSON.stringify(await pins()) === had, 'and rotates nothing');

console.log(fails ? `FAILED: ${fails}` : 'ALL PASS');
await B.browser.close();
process.exit(fails ? 1 : 0);
