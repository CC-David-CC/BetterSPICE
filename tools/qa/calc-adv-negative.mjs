// Every Advanced calculator, every editable number field, typed -5: the field either takes it (temperatures, dB levels,
// tempcos, a reactance, the negative rail: printed so the list can be read) or refuses it with a message on the field and
// keeps its old value. A field that drops the value without a word, or takes a negative it should not, is a failure.
//   node tools/qa/calc-adv-negative.mjs --url http://localhost:5174/ [--only calc.buck]
import { launch, sleep, opt } from './lib.mjs';
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
const only = opt('--only', '');
const ids = (await ev(() => window.__bs.commands())).map(c => c.id).filter(i => /^calc\./.test(i) && (!only || i === only));
let bad = 0, nf = 0, took = [], refused = 0;
for (const id of ids) {
  await ev(() => window.__bsState.C.newTab()); takeErrors();
  await ev(id => window.__bs.run(id), id); await sleep(900);
  const has = await ev(() => { const b = [...document.querySelectorAll('.calc-view button')].find(x => x.textContent.trim() === 'Advanced'); if (!b) return false; b.click(); return true; });
  if (!has) { await page.keyboard.press('Escape'); continue; }
  await sleep(600);
  const fields = await ev(() => [...document.querySelectorAll('.adv-fld')].filter(f => f.getBoundingClientRect().width > 0 && !f.querySelector('input')?.readOnly)
    .map((f, i) => ({ i, label: f.querySelector('label')?.textContent?.trim() ?? '', unit: f.querySelector('.u')?.textContent ?? '', v: f.querySelector('input').value })));
  const issues = [];
  for (const f of fields) {
    nf++;
    const sel = await ev(i => { const e = [...document.querySelectorAll('.adv-fld')].filter(f => f.getBoundingClientRect().width > 0 && !f.querySelector('input')?.readOnly)[i]?.querySelector('input'); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.focus(); return true; }, f.i);
    if (!sel) continue;
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
    await page.keyboard.sendCharacter('-5'); await page.keyboard.press('Tab'); await sleep(60);
    const after = await ev(i => { const f = [...document.querySelectorAll('.adv-fld')].filter(f => f.getBoundingClientRect().width > 0 && !f.querySelector('input')?.readOnly)[i]; return f ? { v: f.querySelector('input').value, msg: f.querySelector('.msg')?.textContent ?? '' } : null; }, f.i);
    if (!after) continue;
    if (after.v === '-5') {
      took.push(`${id} ${f.label} [${f.unit}]`);
      // put the old value back
      await ev(i => { const e = [...document.querySelectorAll('.adv-fld')].filter(f => f.getBoundingClientRect().width > 0 && !f.querySelector('input')?.readOnly)[i]?.querySelector('input'); e?.focus(); }, f.i);
      await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
      if (f.v) await page.keyboard.sendCharacter(f.v); await page.keyboard.press('Tab'); await sleep(40);
    } else if (/cannot be negative/.test(after.msg) && after.v === f.v) refused++;
    else if (after.v !== f.v || !after.msg) issues.push(`${f.label} [${f.unit}]: shows "${after.v}" (was "${f.v}"), message "${after.msg}"`);
    else refused++;
  }
  const errs = takeErrors().filter(e => !/404/.test(e));
  for (const e of errs) issues.push('console: ' + e.slice(0, 120));
  console.log(`${issues.length ? 'FAIL' : 'ok  '} ${id} (${fields.length} fields)${issues.length ? '\n   ' + issues.slice(0, 8).join('\n   ') : ''}`);
  if (issues.length) bad++;
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await sleep(150);
}
console.log(`\n${nf} fields, ${refused} refused with a message, ${took.length} took the negative:`);
for (const t of took) console.log('  took  ' + t);
await browser.close();
process.exit(bad ? 1 : 0);
