// QA: a sample of hotkeys pressed on the canvas like a user, checking the effect of each.
//   node tools/qa/keys.mjs [--url …]
import { launch, sleep, gridToScreen, uiState, writeJson } from './lib.mjs';
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
const res = [];
const check = (n, ok, d = '') => { res.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${d}`); };
const press = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods.reverse()) await page.keyboard.up(m); await sleep(300); };
await boot();
const [x, y] = await ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return [r.left + 80, r.top + 80]; });
await page.mouse.click(x, y); await press('Escape');
const n0 = (await uiState(page)).parts;
const run0 = await ev(() => window.__bsState.S.running.peek());
await press('r', ['Control']); check('Ctrl+R toggles run/pause', (await ev(() => window.__bsState.S.running.peek())) !== run0);
for (const [k, type] of [['r', 'res'], ['c', 'cap'], ['d', 'diode'], ['q', 'npn'], ['u', 'opamp'], ['v', 'vdc'], ['g', 'gnd']]) {
  await press(k); await page.mouse.move(x + 3, y); await page.mouse.move(x, y); await page.mouse.click(x, y); await sleep(150); await press('Escape');
  const last = await ev(n => { const d = window.__bsState.C.doc.peek(); return d.parts.length > n ? d.parts[d.parts.length - 1]?.type : 'nothing placed'; }, n0);
  check(`${k.toUpperCase()} places ${type}`, last === type, `got ${last}`);
  await press('z', ['Control']);
}
check('Ctrl+Z undid every placement', (await uiState(page)).parts === n0, `${(await uiState(page)).parts} vs ${n0}`);
// every other placement key of the editor key table (docs/HOTKEYS.md), with Shift variants
for (const [k, mods, types] of [['l', [], ['ind']], ['d', ['Shift'], ['led']], ['q', ['Shift'], ['pnp']], ['m', [], ['nmos']], ['m', ['Shift'], ['pmos']], ['j', [], ['njf']],
  ['k', [], ['relay']], ['k', ['Shift'], ['relay_latch']], ['s', [], ['switch']], ['a', [], ['vsin']], ['i', [], ['idc']], ['x', [], ['subckt']], ['f', ['Shift'], ['fuse']]]) {
  await press(k, [...mods]); await page.mouse.move(x + 3, y); await page.mouse.move(x, y); await page.mouse.click(x, y); await sleep(150); await press('Escape'); await press('Escape');
  const last = await ev(n => { const d = window.__bsState.C.doc.peek(); return d.parts.length > n ? d.parts[d.parts.length - 1]?.type : 'nothing placed'; }, n0);
  check(`${mods.length ? mods.join('+') + '+' : ''}${k.toUpperCase()} places ${types.join('/')}`, types.includes(last), `got ${last}`);
  if (last !== 'nothing placed') await press('z', ['Control']);
}
// tool keys: the active tool changes, Esc goes back to select
for (const [k, mods, kind] of [['w', [], 'wire'], ['w', ['Shift'], 'bus'], ['e', ['Shift'], 'busEntry'], ['p', [], 'probe'], ['n', [], 'label'], ['n', ['Shift'], 'global'], ['g', ['Shift'], 'power'], ['t', [], 'graphic'], ['l', ['Shift'], 'graphic'], ['r', ['Shift'], 'graphic']]) {
  await page.mouse.move(x, y);
  await press(k, [...mods]);
  const t = await ev(() => window.__bsState.C.tool.peek().kind);
  await press('Escape'); await press('Escape');
  const back = await ev(() => window.__bsState.C.tool.peek().kind);
  check(`${mods.length ? mods.join('+') + '+' : ''}${k.toUpperCase()} starts the ${kind} tool, Esc leaves it`, t === kind && back === 'select', `${t} -> ${back}`);
}
{
  const v0 = await ev(() => JSON.stringify(window.__bsState.C.view.peek()));
  await ev(() => { const C = window.__bsState.C; C.view.value = { ...C.view.peek(), zoom: 3, cx: 200, cy: 200 }; });
  await sleep(200); await page.mouse.move(x, y); await press('f'); await sleep(500);
  check('F fits the view', (await ev(() => JSON.stringify(window.__bsState.C.view.peek()))) !== JSON.stringify({ zoom: 3, cx: 200, cy: 200 }), v0);
  await ev(() => window.__bsState.S.pause());
  const t0 = await ev(() => window.__bsState.S.time.peek());
  await press('.'); check('. steps the simulation', (await ev(() => window.__bsState.S.time.peek())) > t0);
}
await press('e'); check('E opens examples', (await uiState(page)).dlg.length > 0, (await uiState(page)).dlg.join()); await press('Escape');
check('Esc closes it', !(await uiState(page)).dlg.length);
await press('k', ['Control']); check('Ctrl+K opens the palette', (await uiState(page)).dlg.length > 0); await press('Escape');
await press('?'); check('? opens shortcuts', (await uiState(page)).dlg.length > 0, (await uiState(page)).dlg.join()); await press('Escape');
await press('2', ['Control']); check('Ctrl+2 analysis view', (await uiState(page)).mode === 'Analysis'); await press('1', ['Control']);
await ev(() => window.__bsState.C.select(['RL']));
await press('Delete'); check('Del deletes the selection', !(await ev(() => window.__bsState.C.doc.peek().parts.some(p => p.id === 'RL'))));
await press('z', ['Control']); check('Ctrl+Z restores it', await ev(() => window.__bsState.C.doc.peek().parts.some(p => p.id === 'RL')));
await press('F9'); await sleep(1500); check('F9 operating point switches to the analysis view', (await uiState(page)).mode !== 'Schematic', (await uiState(page)).mode);
await ev(() => window.__bsState.C.select([])); await page.mouse.move(x, y);
await press('m', ['Control']);
check('Ctrl+M with nothing selected says to select a part', /Select a part first/.test(await ev(() => document.getElementById('toast')?.textContent ?? '')), await ev(() => document.getElementById('toast')?.textContent ?? ''));
const errs = takeErrors().filter(e => !/404/.test(e)); check('no page errors', !errs.length, errs.join(' | '));
writeJson('keys', res);
await browser.close();
