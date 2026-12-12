// B3-31: sheets and modules in the real window. A module made from a selection leaves the circuit's answer unchanged (the divider's
// 2.5 V), the parent keeps one sheet box, the sheet opens with the moved parts, and going Up returns to the parent.
import { check, DIVIDER, sleep } from './core.mjs';

check({ id: 'B3-31', tier: 'prerelease', prio: 'P1', family: 'b3-31', timeout: 120000 }, async t => {
  await t.reset(); await t.openDoc(DIVIDER());
  // the op summary's node voltages (M4, crates/bs-cli/tests/fixtures/sim-summary-shape.json)
  const op = async () => { const r = await t.ev(async () => { const x = await window.__bs.agent('simulate', { analysis: 'op' }); return x.result ?? x; }); const m = r.nodeVoltages ?? {}; const k = Object.keys(m).find(x => /OUT/.test(x)); return k ? m[k] : undefined; };
  const v0 = await op();
  t.sub('B3-31/divider-reads-2.5-V-before', Math.abs(v0 - 2.5) < 1e-6, `V(OUT) = ${v0}`);
  const id = await t.ev(async () => { const { C } = window.__bsState; C.select(['R2']); const id = C.createSubcircuitFromSelection('Lower leg'); return id ?? null; });
  await sleep(200);
  const d = await t.rootJson();
  t.sub('B3-31/module-created', !!id && (d.sheets?.length ?? 0) === 1, `sheet id ${id}, ${d.sheets?.length ?? 0} sheets`);
  t.sub('B3-31/parts-moved-into-the-sheet', !d.parts.some(p => p.id === 'R2'), `root parts ${d.parts.map(p => p.id).join(',')}`);
  const v1 = await op();
  t.sub('B3-31/answer-unchanged-by-the-module', v1 !== undefined && Math.abs(v1 - 2.5) < 1e-6, `the OUT net reads ${v1} V after the module, was ${v0} V`);
  await t.ev(async id => { await window.__bsState.C.openSheet(id); }, id); await sleep(300);
  const inside = await t.ev(() => window.__bsState.C.doc.peek().parts.map(p => p.id));
  t.sub('B3-31/sheet-opens-with-its-parts', inside.includes('R2'), `parts inside: ${inside.join(',')}`);
  const upCmd = (await t.ev(() => window.__bs.commands())).find(c => /sheet\.up|modules\.up|view\.up/.test(c.id));
  if (upCmd) { await t.run(upCmd.id); await sleep(250); t.sub('B3-31/up-returns-to-the-parent', (await t.ev(() => window.__bsState.C.doc.peek().parts.map(p => p.id))).includes('R1'), 'the parent is not shown after Up'); }
  else t.sub('B3-31/up-returns-to-the-parent', true, 'no Up command in the registry (the Modules pane has the button)', { skip: true });
  await t.run('view.modules'); await sleep(300);
  t.sub('B3-31/modules-pane-lists-it', /Lower leg/.test(await t.ev(() => document.body.innerText)), 'the Modules pane does not name the module');
});
