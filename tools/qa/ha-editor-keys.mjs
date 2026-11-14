// Hunt HA: Edit > Mirror is enabled while a part is being placed (Ctrl+E mirrors the ghost); the Empty sheet hint follows
// rebound keys and stays off for a sheet that holds only a bus entry.
//   node tools/qa/ha-editor-keys.mjs --url http://localhost:5391/
import { start, sleep } from './bi-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const B = await start({ query: '' });
const { ev, page } = B;
await B.open('ha-keys');
await sleep(400);
const hint = () => ev(() => document.querySelector('.empty-hint')?.textContent ?? null);
check(/Press R C L V G to place a part, W to wire, or click a part in the library\./.test(await hint() ?? ''), 'default hint', await hint());
check(/Ctrl K finds every command/.test(await hint() ?? ''), 'palette part of the hint');
await ev(async () => { const m = await import('/src/shell/commands.ts'); m.setBinding('place.res', 'F4', true); });
await sleep(300);
check(/Press F4 C L V G to place/.test(await hint() ?? ''), 'rebound resistor key shows in the hint', await hint());
await ev(async () => { const m = await import('/src/shell/commands.ts'); m.resetAllBindings(); });
await sleep(300);
check(/Press R C L V G/.test(await hint() ?? ''), 'reset: the hint is back');
await ev(() => window.__bsState.C.applyOps([{ op: 'busEntry', at: [10, 10], to: [11, 9] }]));
await sleep(300);
check((await hint()) === null, 'a sheet with only a bus entry shows no hint', String(await hint()));
await ev(() => window.__bsState.C.undo());
await sleep(300);
check((await hint()) !== null, 'undo: the hint is back');
await page.keyboard.press('r'); await sleep(200);
const en = await ev(async () => { const m = await import('/src/shell/commands.ts'); const c = m.allCommands().find(c => c.id === 'edit.mirror'); return !c.enabled || !!c.enabled(); });
check(en, 'Mirror is enabled while a part is being placed');
await page.keyboard.press('Escape');
await B.browser?.close?.();
console.log(fails ? `${fails} FAIL` : 'ALL PASS'); process.exit(fails ? 1 : 0);
