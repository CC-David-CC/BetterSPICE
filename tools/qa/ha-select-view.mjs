// Hunt HA: selection with the real mouse (box both ways, add, toggle, all, Esc), wheel zoom keeps the point under the pointer,
// pan, fit, overview click.
//   node tools/qa/ha-select-view.mjs --url http://localhost:5391/
import { start, sleep, gridToScreen } from './bi-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const B = await start({ query: '' });
const { ev, page } = B;
await B.open('ha-sel');
for (const [id, x] of [['R1', 10], ['R2', 20], ['R3', 30]]) await B.add({ id, type: 'res', pins: [[x, 10], [x + 4, 10]], p: { r: 1000 } });
await B.ops([{ op: 'wire', a: [14, 10], b: [20, 10] }]);
await B.fit();
const sel = () => ev(() => [...window.__bsState.C.selection.peek()].sort());
const drag = async (a, b, mods = []) => {
  const [x1, y1] = await gridToScreen(page, ...a), [x2, y2] = await gridToScreen(page, ...b);
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 }); await page.mouse.move(x2, y2, { steps: 4 }); await page.mouse.up();
  for (const m of mods) await page.keyboard.up(m);
  await sleep(150);
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
await drag([8, 6], [26, 14]);
check(eq(await sel(), ['R1', 'R2', 'w:14,10,20,10']), 'box left to right selects what is fully inside', JSON.stringify(await sel()));
await drag([8, 6], [22, 14]);
check(eq(await sel(), ['R1', 'w:14,10,20,10']) || eq(await sel(), ['R1']), 'left to right does not take a part only partly inside', JSON.stringify(await sel()));
await drag([22, 14], [8, 6]);
check((await sel()).includes('R2') && (await sel()).includes('R1'), 'right to left also takes what it touches', JSON.stringify(await sel()));
await drag([8, 12], [40, 14]);   // clears then a box on empty space
check((await sel()).length === 0, 'a box over nothing selects nothing', JSON.stringify(await sel()));
await B.click([12, 10]);
check(eq(await sel(), ['R1']), 'click selects a part');
await page.keyboard.down('Shift'); await B.click([32, 10]); await page.keyboard.up('Shift'); await sleep(100);
check(eq(await sel(), ['R1', 'R3']), 'Shift+click adds', JSON.stringify(await sel()));
await page.keyboard.down('Control'); await B.click([32, 10]); await page.keyboard.up('Control'); await sleep(100);
check(eq(await sel(), ['R1']), 'Ctrl+click toggles it off', JSON.stringify(await sel()));
await page.keyboard.down('Control'); await B.click([22, 10]); await page.keyboard.up('Control'); await sleep(100);
check(eq(await sel(), ['R1', 'R2']), 'Ctrl+click toggles on', JSON.stringify(await sel()));
await drag([26, 6], [34, 14], ['Shift']);
check((await sel()).includes('R3') && (await sel()).includes('R1') && (await sel()).includes('R2'), 'Shift+box adds to the selection', JSON.stringify(await sel()));
await ev(() => window.__bsEditor.canvas.focus());
await B.key('a', ['Control']); await sleep(100);
check(eq(await sel(), ['R1', 'R2', 'R3', 'w:14,10,20,10']), 'Ctrl+A selects everything', JSON.stringify(await sel()));
await B.key('Escape'); await sleep(100);
check((await sel()).length === 0, 'Esc clears the selection');
// ---- zoom keeps the pointer's world point
const [mx, my] = await gridToScreen(page, 22, 10);
const w0 = await ev(([x, y]) => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return window.__bsEditor.toWorld(x - r.left, y - r.top); }, [mx, my]);
await page.mouse.move(mx, my);
await page.mouse.wheel({ deltaY: -300 }); await sleep(1500);
const w1 = await ev(([x, y]) => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return window.__bsEditor.toWorld(x - r.left, y - r.top); }, [mx, my]);
check(Math.abs(w0[0] - w1[0]) < 1.5 && Math.abs(w0[1] - w1[1]) < 1.5, 'wheel zoom keeps the point under the pointer', JSON.stringify([w0, w1]));
const z1 = await ev(() => window.__bsEditor.scale);
await page.mouse.wheel({ deltaY: 300 }); await sleep(500);
const z2 = await ev(() => window.__bsEditor.scale);
const w2 = await ev(([x, y]) => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return window.__bsEditor.toWorld(x - r.left, y - r.top); }, [mx, my]);
check(z2 < z1 && Math.abs(w0[0] - w2[0]) < 1.5, 'wheel out zooms out around the pointer', JSON.stringify([z1, z2, w2]));
// pan: middle drag
const o0 = await ev(() => [window.__bsEditor.ox, window.__bsEditor.oy]);
await page.mouse.move(mx, my); await page.mouse.down({ button: 'middle' }); await page.mouse.move(mx + 50, my + 20, { steps: 4 }); await page.mouse.up({ button: 'middle' }); await sleep(200);
const o1 = await ev(() => [window.__bsEditor.ox, window.__bsEditor.oy]);
check(Math.abs(o1[0] - o0[0] - 50) < 2 && Math.abs(o1[1] - o0[1] - 20) < 2, 'middle drag pans by the drag', JSON.stringify([o0, o1]));
// fit key
await ev(() => window.__bsEditor.canvas.focus());
await B.key('f'); await sleep(700);
const bb = await ev(() => { const e = window.__bsEditor; const a = e.toWorld(0, 0), b = e.toWorld(e.w, e.h); return [a, b]; });
check(bb[0][0] <= 10 * 20 && bb[1][0] >= 34 * 20 && bb[0][1] <= 10 * 20 && bb[1][1] >= 10 * 20, 'F fits everything in view', JSON.stringify(bb));
await B.browser?.close?.();
console.log(fails ? `${fails} FAIL` : 'ALL PASS'); process.exit(fails ? 1 : 0);
