// Every calculator with bad numbers in every field (negative, zero, huge, 1e999, NaN, text): the drawing must stay valid SVG
// (no NaN / Infinity in d, x, y, width ..., no negative width / height, no console error), and the page text must not show
// NaN / Infinity (BRK-07: Buck, Impedance and Via drew d="-Infinity" and negative heights).
//   node tools/qa/calc-bad-svg.mjs --url http://localhost:5401/ [--only calc.buck]
import { launch, sleep, opt } from './lib.mjs';
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
const only = opt('--only', '');
// (each field in turn, and the values stay in the fields after: the later fields meet the earlier ones' bad values)
const BAD = ['', '-5', '0', 'NaN', 'Infinity', '1e999', '1e-999', '9'.repeat(300), 'abc', '1,5', '0.0000000001', '1e308', '-0.001', '-0'];
const ids = (await ev(() => window.__bs.commands())).map(c => c.id).filter(i => /^calc\./.test(i) && (!only || i === only));
const svgIssues = () => ev(() => {
  const root = document.querySelector('[role=dialog], .calc, .calc-win, .modal') ?? document.body;
  const out = [];
  const num = /^\s*-?\d|^\s*$/;
  for (const el of root.querySelectorAll('svg *')) {
    for (const a of ['d', 'points', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'transform', 'viewBox']) {
      const v = el.getAttribute(a); if (v == null) continue;
      if (/NaN|Infinity|e\+\d{3}|undefined/.test(v)) out.push(`${el.tagName} ${a}="${v.slice(0, 40)}"`);
      else if ((a === 'width' || a === 'height' || a === 'r') && /^\s*-/.test(v)) out.push(`${el.tagName} ${a}="${v}" (negative)`);
    }
  }
  const txt = root.innerText + ' ' + [...root.querySelectorAll('input')].map(i => i.value).join(' ');
  const m = txt.match(/NaN|Infinity|undefined|\[object/);
  if (m) out.push('text shows ' + m[0] + ': ...' + txt.slice(Math.max(0, m.index - 50), m.index + 20).replace(/\s+/g, ' ') + '...');
  return out;
});
let bad = 0;
for (const view of ['Simple', 'Advanced']) for (const id of ids) {
  const label = id + (view === 'Advanced' ? ' (advanced)' : '');
  await ev(() => window.__bsState.C.newTab()); takeErrors();
  await ev(id => window.__bs.run(id), id); await sleep(900);
  const hasView = await ev(v => { const b = [...document.querySelectorAll('.calc-view button')].find(x => x.textContent.trim() === v); if (!b) return false; b.click(); return true; }, view);
  if (!hasView && view === 'Advanced') { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); continue; }
  await sleep(500);
  const sel = '[role=dialog], .calc, .calc-win, .modal';
  const nf = await ev(sel => (document.querySelector(sel) ?? document.body).querySelectorAll('input[type=text], input:not([type]), input[type=number]').length, sel);
  const issues = new Set();
  for (let i = 0; i < nf; i++) for (const v of BAD) {
    const ok = await ev((sel, i) => { const e = [...(document.querySelector(sel) ?? document.body).querySelectorAll('input[type=text], input:not([type]), input[type=number]')].filter(e => e.getBoundingClientRect().width > 0)[i]; if (!e) return false; e.focus(); e.select?.(); return true; }, sel, i);
    if (!ok) break;
    try { await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); if (v) await page.keyboard.sendCharacter(v); await page.keyboard.press('Tab'); } catch {}
    await sleep(40);
    for (const s of await svgIssues()) issues.add(`field ${i} <- ${v.slice(0, 12)}: ${s}`);
    for (const e of takeErrors().filter(e => !/404/.test(e))) issues.add(`field ${i} <- ${v.slice(0, 12)}: ${e.slice(0, 120)}`);
  }
  console.log(`${issues.size ? 'FAIL' : 'ok  '} ${label} (${nf} fields)${issues.size ? '\n   ' + [...issues].slice(0, 6).join('\n   ') : ''}`);
  if (issues.size) bad++;
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await sleep(150);
}
await browser.close();
process.exit(bad ? 1 : 0);
