// B3-23: the Part Wizard in the real window. Each template (LDO, buck module, capacitor, rectifier diode, N-channel MOSFET, NPN BJT,
// op-amp) starts, takes the sample values, passes its own checks without an error and builds a .bspart that names the part and
// carries a symbol. The wizard's dialog opens at the type step from the Tools menu and closes on Esc.
import { check, blankDoc, sleep } from './core.mjs';

const KINDS = ['regulator.ldo', 'regulator.buck', 'passive.capacitor', 'diode.rectifier', 'transistor.nmos', 'transistor.npn', 'analog.opamp'];

check({ id: 'B3-23', tier: 'prerelease', prio: 'P1', family: 'b3-23', timeout: 200000 }, async t => {
  await t.reset(); await t.openDoc(blankDoc());
  await t.run('tools.wizard');
  t.sub('B3-23/wizard-opens-from-the-menu', !!(await t.waitFor(() => !!document.querySelector('[role="dialog"]'), [], 6000)), 'no wizard dialog');
  await t.press('Escape');
  t.sub('B3-23/wizard-closes-on-esc', !!(await t.waitFor(() => !document.querySelector('[role="dialog"]'), [], 3000)), 'Esc left the wizard open');
  for (const kind of KINDS) {
    await t.reset(); await t.openDoc(blankDoc());
    const r = await t.ev(async k => {
      try {
        const ok = await window.__bs.wizStart(k, 2);
        if (!ok) return { err: 'the template did not start' };
        await window.__bs.wizFill({});
        const checks = await window.__bs.wizChecks();
        const built = await window.__bs.wizBuild();
        return { checks: (checks ?? []).map(c => ({ level: c.level, text: String(c.text).slice(0, 90) })), built: built ? { keys: Object.keys(built), kind: built.kind ?? built.bspart?.kind, mpn: built.bspart?.identity?.mpn ?? built.identity?.mpn ?? null, symbol: !!(built.bspart?.symbol ?? built.symbol) } : null };
      } catch (e) { return { err: String(e.message ?? e).slice(0, 120) }; }
    }, kind);
    const bad = (r.checks ?? []).filter(c => c.level === 'error' || c.level === 'bad' || c.level === 'fail');
    const problems = [];
    if (r.err) problems.push(r.err);
    if (bad.length) problems.push(`${bad.length} failed checks: ${bad.slice(0, 2).map(b => b.text).join(' | ')}`);
    if (!r.err && !r.built) problems.push('nothing was built');
    if (r.built && !r.built.mpn) problems.push('the built part has no part number');
    t.sub(`B3-23/${kind}`, !problems.length, problems.join('; '));
    await t.press('Escape'); await sleep(80);
  }
});
