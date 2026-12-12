// The failure estimate's Rates and modes table (panels/analysis/rateTable.ts): groups by part type, the edits as part
// notes (fit, fm), the CSV import, and the setup's Property, Fails at and hours in the saved failure block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const R = await import('../src/panels/analysis/rateTable.ts');
const F = await import('../src/panels/analysis/failure.ts');

const mil = 'DSIAC Technical Inquiry, quoting MIL-HDBK-338B, film resistor: open 59 %';
const resModes = [{ mode: 'open', share: 0.59, source: mil }, { mode: 'drift', share: 0.36, factor: 1.5, source: mil }, { mode: 'short', share: 0.05, source: mil }];
const dModes = [{ mode: 'open', share: 0.4, source: 'Own estimate' }, { mode: 'short', share: 0.6, source: 'Own estimate' }];
const pm = (part, kind, modes, fit, source = 'kind') => ({ part, kind, source, fit, modes });
const generic = [pm('D1', 'diode', dModes, 4), pm('D2', 'diode', dModes, 4), pm('D3', 'diode', dModes, 4), pm('D4', 'diode', dModes, 4), pm('R2', 'res', resModes, 2), pm('RL', 'res', resModes, 2), pm('V1', 'vsin', [], undefined, 'none')];
const now = generic.map(p => (p.part === 'RL' ? { ...p, fit: 3 } : p));
const names = { diode: 'Diode', res: 'Resistor' };
const groups = R.rateGroups(now, generic, id => (id.startsWith('D') ? 'rectifier' : undefined), k => names[k] ?? k);

test('parts of one type and the same modes are one group, a part with its own rate is its own row', () => {
  assert.deepEqual(groups.map(g => [g.label, R.partList(g.parts), g.fit, g.fitSource]), [['Rectifier diode', 'D1 to D4', 4, 'Ours, generic'], ['Resistor, film', 'R2, RL', 2, 'Ours, generic']]);
  assert.deepEqual(groups[1].only, [{ part: 'RL', fit: 3 }]);
  assert.equal(groups[0].sum, 1);
  assert.equal(R.sourceText(mil), 'MIL-HDBK-338B, via DSIAC');
  assert.equal(R.sourceText('Own estimate'), 'Ours, generic');
  assert.equal(R.modeText(resModes[1], 'res'), 'drift high');
  assert.equal(R.modeText({ mode: 'stuck_hi', share: 0.3 }, 'ldo'), 'output stuck high');
  assert.equal(R.modeText({ mode: 'short', share: 0.4 }, 'switch'), 'short (stuck closed)');
  assert.equal(R.partList(['C1', 'C2']), 'C1, C2');
});

test('a share edit sets the mode list on every part of the group, a rate edit the rate, reset removes both', () => {
  const ops = R.shareOps(groups[0], 1, 0.5);
  assert.equal(ops.length, 4);
  assert.deepEqual(ops[0], { op: 'set', id: 'D1', key: 'fm', value: [dModes[0], { ...dModes[1], share: 0.5 }] });
  assert.deepEqual(R.fitOps(['RL'], 3), [{ op: 'set', id: 'RL', key: 'fit', value: 3 }]);
  assert.deepEqual(R.resetOps([{ id: 'RL', fit: 3 }, { id: 'R2' }, { id: 'D1', fm: [] }]), [{ op: 'set', id: 'RL', key: 'fit', value: null }, { op: 'set', id: 'D1', key: 'fm', value: null }]);
});

test('a rates CSV sets rates and shares by part, and counts the lines it cannot use', () => {
  const r = R.csvOps('part,mode,share,fit\nRL,,,3\nD1,short,0.7,\nX9,open,0.5,\nD1,melt,0.1,\n', now);
  assert.deepEqual(r.ops, [{ op: 'set', id: 'RL', key: 'fit', value: 3 }, { op: 'set', id: 'D1', key: 'fm', value: [dModes[0], { ...dModes[1], share: 0.7 }] }]);
  assert.equal(r.unused, 2);
});

test('Property, Fails at and a mission in hours are saved in the failure block and read back', () => {
  const parse = s => Number(s);
  const out = F.failToSaved({ base: 'op', years: '5000', yunit: 'hours', failsAt: '0.8', prop: 'LED lit', cascades: 'on', spread: '1.2' }, {}, parse);
  assert.equal(out.missionHours, 5000);
  assert.equal(out.missionUnit, 'hours');
  assert.equal(out.failsAt, 0.8);
  assert.equal(out.property, 'LED lit');
  assert.deepEqual(F.failFromSaved(out), { base: 'op', yunit: 'hours', years: '5000', spread: '1.2', failsAt: '0.8', prop: 'LED lit' });
  const y = F.failToSaved({ base: 'op', years: '10', failsAt: '1.0' }, { failsAt: 0.8, missionUnit: 'hours' }, parse);
  assert.equal(y.missionHours, 87600);
  assert.equal('failsAt' in y || 'missionUnit' in y, false, 'the defaults are not saved');
});

test('a Fails at of zero is refused at the field', async () => {
  const S = await import('../src/panels/analysis/setup-check.ts');
  assert.equal(S.refusals('fail', { failsAt: '0' }).failsAt, 'Must be above zero.');
  assert.equal(S.refusals('fail', { failsAt: '0.8' }).failsAt, undefined);
});
