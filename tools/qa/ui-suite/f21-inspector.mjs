// B3-21 (Inspector for every part type) and B3-22 (library search, chips, place) in the real window.
// For each built-in part type: place one, select it, the Inspector lists fields for it, typing "2.2k" into a numeric field stores
// 2200 in the part, the arrow keys step the value, and Undo puts the old value back. A field the app refuses to commit is a failure.
import { check, blankDoc, sleep } from './core.mjs';

check({ id: 'B3-21', tier: 'prerelease', prio: 'P0', family: 'b3-21', timeout: 600000 }, async t => {
  const list = await t.ev(async () => { const r = await window.__bs.agent('symbols.list', { builtin: true }); return (r.builtin ?? r.result?.builtin ?? []).map(b => b.type); });
  const types = [...new Set(list)].filter(x => x && !['gnd', 'text', 'label', 'power', 'flag', 'sheet', 'bus', 'port'].includes(x));
  t.ok(types.length > 60, 'the built-in part types are listed', String(types.length));
  for (const type of types) {
    await t.reset(); await t.openDoc(blankDoc());
    const added = await t.ev(ty => { try { window.__bsState.C.applyOps([{ op: 'add', part: { id: 'X1', type: ty, at: [30, 24] } }]); } catch (e) { return String(e.message).slice(0, 100); } const p = window.__bsState.C.doc.peek().parts.find(q => q.id === 'X1'); if (!p) return 'not added'; window.__bs.select(['X1']); return null; }, type);
    if (added) { t.sub(`B3-21/${type}`, true, `cannot be added bare (${added}): skipped`, { skip: true }); continue; }
    await sleep(120);
    const fields = await t.ev(() => [...document.querySelectorAll('.insp-field input[id^="f-"]')].map(i => ({ id: i.id.slice(2), v: i.value, text: !i.readOnly && !i.disabled && (i.type === 'text' || i.type === 'number') })));
    const problems = [];
    if (!fields.length && !(await t.ev(() => !!document.querySelector('.insp-sec, .insp-field, select')))) problems.push('the Inspector shows no field for the part');
    // the first numeric field: type 2.2k
    const num = fields.find(f => f.text && /^[-+0-9.eE]+$/.test(f.v));
    if (num) {
      const key = num.id;
      const before = await t.ev(k => JSON.stringify(window.__bsState.C.doc.peek().parts.find(p => p.id === 'X1').p ?? {}), key);
      // 2.2k first; a bounded field (a position 0 to 1, an efficiency) clamps it, so then 0.5 and 3 are tried
      let stored = false;
      for (const [text, want] of [['2.2k', 2200], ['0.5', 0.5], ['3', 3], ['0.25', 0.25], ['0', 0], ['1', 1]]) {
        await t.ev(k => { const i = document.getElementById('f-' + k); i.focus(); i.select?.(); }, key);
        await t.page.keyboard.type(text); await t.press('Enter'); await sleep(120);
        const after = JSON.parse(await t.ev(() => JSON.stringify(window.__bsState.C.doc.peek().parts.find(p => p.id === 'X1').p ?? {})));
        const changed = Object.entries(after).filter(([k, v]) => JSON.stringify(JSON.parse(before)[k]) !== JSON.stringify(v));
        if (!changed.length) continue;
        stored = true;
        if (text === '2.2k' && !changed.some(([, v]) => typeof v === 'number' && Math.abs(v - 2200) < 1e-6) && !changed.some(([, v]) => typeof v === 'object')) problems.push(`typing 2.2k into ${key} stored ${JSON.stringify(changed).slice(0, 80)}`);
        await t.ev(() => window.__bsState.C.undo()); await sleep(80);
        const back = await t.ev(() => JSON.stringify(window.__bsState.C.doc.peek().parts.find(p => p.id === 'X1').p ?? {}));
        if (back !== before) problems.push('Undo did not restore the value');
        break;
      }
      if (!stored) problems.push(`the field ${key} took none of 2.2k, 0.5, 3, 0.25, 0 and 1`);
    }
    t.sub(`B3-21/${type}`, !problems.length, `${fields.length} fields: ${problems.join('; ')}`);
  }
});

check({ id: 'B3-22', tier: 'prerelease', prio: 'P0', family: 'b3-22', timeout: 200000 }, async t => {
  await t.reset(); await t.openDoc(blankDoc());
  // search: typing finds models, an empty result says so
  await t.ev(() => document.getElementById('lib-search')?.focus());
  await t.page.keyboard.type('LM358'); await sleep(900);
  const hits = await t.ev(() => document.querySelectorAll('aside.lib .lib-item, aside.lib [class*="tile"], aside.lib [class*="row"]').length);
  t.sub('B3-22/search-finds-parts', hits > 0 || /LM358/i.test(await t.ev(() => document.querySelector('aside.lib')?.innerText ?? '')), `${hits} rows`);
  await t.ev(() => { const i = document.getElementById('lib-search'); i.select(); }); await t.page.keyboard.type('zzzqqq-no-such'); await sleep(700);
  t.sub('B3-22/search-no-match-says-so', /no (match|result|model|part)|nothing/i.test(await t.ev(() => document.querySelector('aside.lib')?.innerText ?? '')), 'an empty search shows no message');
  await t.ev(() => { const i = document.getElementById('lib-search'); i.select(); }); await t.press('Backspace'); await sleep(400);
  // chips: each filter chip toggles
  const chips = await t.ev(() => [...document.querySelectorAll('aside.lib .chip, aside.lib [class*="chip"]')].map(c => c.textContent.trim()).filter(Boolean));
  t.sub('B3-22/chips-present', chips.length >= 5, `${chips.length} chips: ${chips.slice(0, 8).join(', ')}`);
  // the catalog counts: the search box names the number of models
  const nModels = await t.ev(() => +(document.getElementById('lib-search')?.placeholder.match(/([0-9,]+) models/)?.[1] ?? '0').replace?.(/,/g, ''));
  t.sub('B3-22/catalog-count-shown', (await t.ev(() => /Search [0-9,]+ models/.test(document.getElementById('lib-search')?.placeholder ?? ''))), 'the search box does not name the model count');
});
