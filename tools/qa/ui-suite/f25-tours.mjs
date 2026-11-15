// B3-25: the Quick tour in the real window. Every step is reached by its own button: a Try-it step is done with "Do it for me" and
// waits for the app state its check reads, a read step with Next. Leaving the tour puts the user's circuit and settings back as they
// were, and the practice circuit closes. (The Full tour's 11 chapters are the same machinery: B3-04 reads their data.)
import { check, DIVIDER, sleep } from './core.mjs';

check({ id: 'B3-25', tier: 'prerelease', prio: 'P1', family: 'b3-25', timeout: 240000 }, async t => {
  await t.reset(); await t.openDoc(DIVIDER());
  const mine = await t.rootJson();
  const theme = (await t.ev(() => window.__bs.uiState())).theme;
  await t.run('help.tour.quick');
  const up = await t.waitFor(() => !!document.querySelector('.tut-card'), [], 8000);
  if (!up) { t.sub('B3-25/quick-starts', false, 'the tour card did not appear'); return; }
  t.sub('B3-25/quick-starts', true);
  const seen = [];
  for (let i = 0; i < 14; i++) {
    const card = await t.waitFor(() => { const c = document.querySelector('.tut-card'); return c && c.querySelector('.tut-t') ? { title: c.querySelector('.tut-t').textContent, doIt: !![...c.querySelectorAll('button')].find(b => b.textContent.trim() === 'Do it for me'), next: !!c.querySelector('[data-next]') } : null; }, [], 5000);
    if (!card) break;
    seen.push(card.title);
    if (card.doIt) await t.ev(() => { [...document.querySelectorAll('.tut-card button')].find(b => b.textContent.trim() === 'Do it for me')?.click(); });
    const ready = await t.waitFor(() => !!document.querySelector('.tut-card [data-next]'), [], 8000);
    if (!ready) { t.sub(`B3-25/step-${i + 1}`, false, `"${card.title}" never offered Next${card.doIt ? ' after Do it for me' : ''}`); break; }
    const last = await t.ev(() => /Finish|Done/.test(document.querySelector('.tut-card [data-next]')?.textContent ?? ''));
    await t.ev(() => document.querySelector('.tut-card [data-next]')?.click());
    t.sub(`B3-25/step-${i + 1}`, true, card.title);
    await sleep(200);
    if (last || !(await t.ev(() => !!document.querySelector('.tut-card')))) break;
  }
  t.sub('B3-25/quick-has-eight-steps', seen.length === 8, `${seen.length} steps: ${seen.join(' | ')}`);
  // leaving: the practice circuit closes and the user's own circuit and settings are back
  await sleep(400);
  if (await t.ev(() => !!document.querySelector('.tut-card'))) { await t.press('Escape'); await sleep(200); await t.ev(() => { [...document.querySelectorAll('.tut-card button')].find(b => /Leave/.test(b.textContent))?.click(); }); await sleep(400); }
  const back = await t.rootJson();
  t.sub('B3-25/own-circuit-restored', JSON.stringify(back.parts) === JSON.stringify(mine.parts) && back.name === mine.name, `parts ${back.parts?.map(p => p.id).join(',')}, name ${back.name}`);
  t.sub('B3-25/settings-restored', (await t.ev(() => window.__bs.uiState())).theme === theme, 'the theme changed');
});
