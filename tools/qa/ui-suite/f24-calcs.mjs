// B3-24: all calculators in the real window: opened from its command, a title and inputs, a result is shown, changing an input changes
// the result, the Place button puts the circuit on the sheet as ONE undo step, and Undo takes it away again. (B3-05, the maths of
// every calculator against its closed form, is a node test: ui/tests/calc-*.test.mjs.)
import { check, blankDoc, sleep } from './core.mjs';

// calculators that work out a number (a trace width, a dB value) and have no circuit to place
const NO_CIRCUIT = new Set(['calc.crystal', 'calc.db', 'calc.trace', 'calc.thermal', 'calc.via', 'calc.wire']);

check({ id: 'B3-24', tier: 'prerelease', prio: 'P1', family: 'b3-24', timeout: 300000 }, async t => {
  const cmds = (await t.ev(() => window.__bs.commands())).filter(c => /^calc\./.test(c.id) && c.id !== 'tools.calc');
  t.ok(cmds.length >= 15, 'the calculators are registered', String(cmds.length));
  for (const c of cmds) {
    await t.reset(); await t.openDoc(blankDoc());
    await t.run(c.id);
    const view = await t.waitFor(() => !!document.querySelector('.calc-view'), [], 6000);
    if (!view) { t.sub(`B3-24/${c.id}`, false, 'the calculator did not open'); continue; }
    const info = await t.ev(() => ({ title: document.querySelector('.calc-view h2')?.textContent ?? '', inputs: document.querySelectorAll('.calc-view input').length, text: document.querySelector('.calc-view')?.innerText.length ?? 0 }));
    const problems = [];
    if (!info.title) problems.push('no title');
    if (!info.inputs) problems.push('no input field');
    // change the numeric inputs one by one until the view changes (an input the calculator solves for is rewritten at once)
    const before = await t.ev(() => document.querySelector('.calc-view').innerText);
    const n = await t.ev(() => [...document.querySelectorAll('.calc-view input')].filter(x => /^[-+0-9.eE]+$/.test(x.value) && x.type !== 'checkbox' && x.type !== 'range').length);
    let moved = n === 0;
    for (let k = 0; k < Math.min(n, 6) && !moved; k++) {
      await t.ev(k => {
        const i = [...document.querySelectorAll('.calc-view input')].filter(x => /^[-+0-9.eE]+$/.test(x.value) && x.type !== 'checkbox' && x.type !== 'range')[k];
        const v = parseFloat(i.value);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, String(v === 0 ? 1 : v * 1.5));
        i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); i.blur();
      }, k);
      await sleep(200);
      moved = (await t.ev(() => document.querySelector('.calc-view').innerText)) !== before;
    }
    if (!moved) problems.push('changing the inputs did not change the view');
    // Place: one undo step
    const n0 = await t.ev(() => window.__bsState.C.doc.peek().parts.length);
    const placed = await t.ev(() => { const b = [...document.querySelectorAll('.calc-actions button')].find(x => /^Place/.test(x.textContent.trim())); b?.click(); return !!b; });
    if (!placed) { if (!NO_CIRCUIT.has(c.id)) problems.push('no Place button'); }
    else {
      await sleep(500);
      const n1 = await t.ev(() => window.__bsState.C.doc.peek().parts.length);
      if (n1 <= n0) problems.push('Place put no part on the sheet');
      await t.ev(() => window.__bsState.C.undo()); await sleep(200);
      const n2 = await t.ev(() => window.__bsState.C.doc.peek().parts.length);
      if (n2 !== n0) problems.push(`one Undo left ${n2 - n0} part(s) of the ${n1 - n0} placed`);
    }
    t.sub(`B3-24/${c.id}`, !problems.length, `${info.title}: ${problems.join('; ')}`);
    await t.press('Escape');
  }
});
