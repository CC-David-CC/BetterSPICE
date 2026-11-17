// B3-15: layout audit in the real webview. tools/ui-audit/checks.js (clipped, overlapping and cut text) runs on a set of scenes at
// several window sizes; the viewport is set through the devtools metrics override, so the window itself does not move. The known
// false positive (the "200 ms" field, D37) is on the audit's allow list (tools/ui-audit/allow.json).
// quick: 2 sizes; prerelease: 6 more (the window minimum 1024x640 is in quick, 1024x800, a 1366x768 laptop, the default, full HD, 1280x720 at 150 %, 2560x1440 at 200 %).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { check, DIVIDER, sleep, root } from './core.mjs';

const CHECKS = readFileSync(path.join(root, 'tools', 'ui-audit', 'checks.js'), 'utf8');
const ALLOW = JSON.parse(readFileSync(path.join(root, 'tools', 'ui-audit', 'allow.json'), 'utf8'));
const SIZES = [[1600, 1000, 1], [1024, 640, 1], [1024, 800, 1], [1366, 768, 1], [1920, 1080, 1], [1280, 720, 1.5], [2560, 1440, 2]];

// [name, a step run in the page, (command id | function name of __bs, args)]
export const SCENES = [
  ['main', null],
  ['menu-file', 'menu:File'], ['menu-view', 'menu:View'], ['menu-place', 'menu:Place'], ['menu-simulate', 'menu:Simulate'], ['menu-help', 'menu:Help'],
  ['palette', 'cmd:palette'], ['examples', 'cmd:examples.open'], ['inspector-res', 'sel:R1'],
  ['dock-bode', 'cmd:view.bode'], ['dock-fft', 'cmd:view.fft'], ['dock-logic', 'cmd:view.logic'], ['dock-console', 'fn:demoConsole'], ['dock-diagnostics', 'fn:demoDiags'],
  ['analysis-tran', 'an:tran'], ['analysis-pred', 'pred:tran'], ['analysis-ac', 'an:ac'], ['setup-tran', 'fn:setup:tran'], ['wizard', 'cmd:tools.wizard'], ['export-image', 'cmd:file.exportPng'],
  ['shortcuts', 'cmd:help.shortcuts'], ['about', 'cmd:help.about'], ['light', 'cmd:view.theme.light'],
];

export async function scene(t, sc) {
  const [, step] = sc;
  await t.reset(); await t.openDoc(DIVIDER()); await t.ev(() => window.__bs.pause());
  if (!step) return;
  const [kind, a, b] = step.split(':');
  if (kind === 'menu') await t.ev(m => document.querySelector(`[data-menu="${m}"]`)?.click(), a);
  else if (kind === 'cmd') await t.run(a);
  else if (kind === 'sel') await t.ev(i => window.__bs.select([i]), a);
  else if (kind === 'fn') await t.ev((f, x) => window.__bs[f](x), a, b);
  else if (kind === 'an') await t.ev(k => window.__bs.runAnalysis(k), a);
  else if (kind === 'pred') {
    // a run made with the Newton predictor (its chip in the legend strip): the setting is the viewer's, so it may already be on
    for (let i = 0; i < 2; i++) {
      await t.run('sim.predictor');
      await t.ev(k => window.__bs.runAnalysis(k), a);
      if (await t.ev(() => !!document.querySelector('[data-testid="predictor-note"]'))) break;
    }
    // the toast the setting gives covers the toolbar: closed (a click dismisses it)
    await t.ev(() => document.querySelectorAll('.toasts .toast').forEach(x => x.click()));
  }
  await sleep(250);
}

/** After the scene: the predictor goes off again, so later scenes and checks run exact. */
export async function unscene(t, sc) {
  if (!sc[1]?.startsWith('pred:')) return;
  if (await t.ev(() => !!document.querySelector('[data-testid="predictor-note"]'))) await t.run('sim.predictor');
  await t.ev(() => document.querySelectorAll('.toasts .toast').forEach(x => x.click()));
}

async function audit(t, tierSizes) {
  for (const [w, h, dpr] of tierSizes) {
    await t.page.setViewport({ width: w, height: h, deviceScaleFactor: dpr });
    await sleep(150);
    for (const sc of SCENES) {
      const tag = `B3-15/${w}x${h}${dpr !== 1 ? '@' + dpr : ''}/${sc[0]}`;
      try {
        await scene(t, sc);
        const probs = await t.ev((src, allow) => { if (!window.__uiAuditRaw) (0, eval)(src); window.__uiAuditAllow = allow; return window.__uiAudit(); }, CHECKS, ALLOW);
        // the predictor scene must show its chip, or it checked nothing
        if (sc[1]?.startsWith('pred:') && !(await t.ev(() => !!document.querySelector('[data-testid="predictor-note"]')))) probs.push({ kind: 'scene', where: 'predictor', text: 'no Newton predictor chip after a run with the predictor on' });
        await unscene(t, sc);
        // N02: at the window minimum the status bar runs out of room once ngspice is found (its longer text pushes Diagnostics under the F1 badge)
        const n02 = probs.length && probs.every(p => /footer\.status/.test(p.where));
        t.sub(tag, !probs.length, probs.slice(0, 3).map(p => `[${p.kind}] ${p.where} "${p.text}"${p.detail ? ' (' + p.detail + ')' : ''}`).join(' | ') + (probs.length > 3 ? ` and ${probs.length - 3} more` : ''), { bug: n02 ? 'N02' : (probs.length && probs.every(p => p.kind === 'ellipsis' && /an-cap/.test(p.where)) ? 'N03' : null) });
      } catch (e) { t.sub(tag, false, 'scene failed: ' + String(e.message).slice(0, 150)); }
    }
  }
  await t.page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
}

check({ id: 'B3-15', tier: 'quick', prio: 'P1', family: 'b3-15', timeout: 300000 }, async t => { await audit(t, SIZES.slice(0, 2)); });
check({ id: 'B3-15x', tier: 'prerelease', prio: 'P1', family: 'b3-15', timeout: 600000 }, async t => { await audit(t, SIZES.slice(2)); });
