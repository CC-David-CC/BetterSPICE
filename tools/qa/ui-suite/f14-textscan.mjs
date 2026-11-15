// B3-14: rendered text scan. Every view, dialog, dock tab and calculator is opened and the visible text is scanned for the
// owner's writing rules (no em dash, no semicolon between words, no exclamation mark). The static scan (ui/tests/ui-text-rules)
// reads the sources; this one reads what a user actually sees, including text built at run time.
import { check, DIVIDER, sleep } from './core.mjs';

const SCREENS = ['view.schematic', 'view.analysis', 'view.split', 'view.scope', 'view.bode', 'view.fft', 'view.logic', 'view.console', 'view.diagnostics', 'view.activity', 'view.modules',
  'help.shortcuts', 'help.about', 'sim.setup', 'file.exportPng', 'file.report', 'file.share', 'tools.wizard', 'examples.open', 'help.whatsnew', 'palette', 'tools.calc',
  'tools.symbolEditor', 'tools.myParts', 'help.tour.quick', 'help.tour.full', 'help.guide'];
// the known escapes (D36): the Export image footer and the tour's ask text
const BUG = { 'file.exportPng': 'D36', 'help.tour.full': 'D36', 'help.tour.quick': 'D36' };

check({ id: 'B3-14', tier: 'quick', prio: 'P0', family: 'b3-14', timeout: 200000 }, async t => {
  const cmds = await t.ev(() => window.__bs.commands());
  const screens = [...SCREENS, ...cmds.filter(c => /^calc\./.test(c.id) && c.id !== 'tools.calc').map(c => c.id)].filter(id => cmds.some(c => c.id === id));
  const seen = new Set();
  const scan = async () => {
    const text = await t.ev(() => document.body.innerText);
    const hits = [];
    for (const line of text.split('\n')) {
      const l = line.trim(); if (!l || seen.has(l)) continue; seen.add(l);
      // a vendor model's own attribution line (an e-mail address in it) is data from the library, not UI text
      if (/@\w+\./.test(l)) continue;
      const why = [];
      if (/—/.test(l)) why.push('em dash');
      if (/[A-Za-z0-9)\]]\s*;\s*[A-Za-z]/.test(l)) why.push('semicolon');
      if (/[A-Za-z)\]]!(\s|$)/.test(l)) why.push('exclamation mark');
      if (why.length) hits.push(`${why.join(' and ')}: "${l.slice(0, 90)}"`);
    }
    return hits;
  };
  // the base screen first (its lines are not charged to the screens after it)
  await t.reset(); await t.openDoc(DIVIDER()); await sleep(200);
  { const h = await scan(); t.sub('B3-14/base', !h.length, h.join(' | ')); }
  for (const id of screens) {
    await t.reset(); await t.openDoc(DIVIDER()); await t.ev(() => window.__bs.pause());
    await t.run(id);
    await sleep(350);
    if (id === 'help.tour.full' || id === 'help.tour.quick') await sleep(400);
    const h = await scan();
    t.sub(`B3-14/${id}`, !h.length, h.join(' | '), { bug: BUG[id] && h.length ? BUG[id] : null });
    if (id === 'help.tour.full' || id === 'help.tour.quick') {
      // Esc in a tour asks "Leave the tour?": its text is a screen of its own
      await t.press('Escape'); await sleep(300);
      const h2 = await scan();
      t.sub(`B3-14/${id}/leave-the-tour`, !h2.length, h2.join(' | '), { bug: h2.length ? 'D36' : null });
      await t.ev(() => { document.querySelector('.tut-card .btn2:not(.pri)')?.click(); }); await sleep(300);
    }
    await t.press('Escape'); await t.press('Escape');
  }
  t.note(`${screens.length + 1} screens, ${seen.size} distinct lines`);
});
