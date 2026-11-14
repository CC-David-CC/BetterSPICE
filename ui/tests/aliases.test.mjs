// Alias resolution of old catalog ids (ui/src/panels/library/aliases.ts). Run: node --test ui/tests/aliases.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAlias } from '../src/panels/library/aliases.ts';

test('old ids resolve to their keeper, through chains', () => {
  const a = { dup1: 'keep1', old0: 'dup2', dup2: 'keep2' };
  assert.equal(resolveAlias('dup1', a), 'keep1');
  assert.equal(resolveAlias('old0', a), 'keep2');
  assert.equal(resolveAlias('keep1', a), 'keep1');
  assert.equal(resolveAlias('unknown', a), 'unknown');
});

test('cycles and inherited keys leave the id unchanged', () => {
  assert.equal(resolveAlias('c1', { c1: 'c2', c2: 'c1' }), 'c1');
  assert.equal(resolveAlias('toString', {}), 'toString');
  assert.equal(resolveAlias('__proto__', {}), '__proto__');
});

// Retired entries (ui/public/catalog/retired.json): a stored id, or the id of a duplicate whose keeper was retired,
// reads "retired: <reason>" instead of "not found".
import { retiredIn } from '../src/panels/library/aliases.ts';
import { retiredNotice, genericNotice, noticeSummary, nounOf, W_MODEL_RETIRED, W_LIVE_GENERIC, retiredSentence } from '../src/panels/library/noticeText.ts';

const retired = { gone: { mpn: 'OPGONE', kind: 'opamp', maker: 'Acme', reason: 'Runs (works), but the output never leaves the rail.' } };
const aliases = { dup: 'gone', dup2: 'dup', okdup: 'live' };

test('a retired keeper is found directly and through the alias chain', () => {
  assert.equal(retiredIn('gone', retired, aliases)?.viaAlias, false);
  const r = retiredIn('dup2', retired, aliases);
  assert.equal(r?.id, 'gone');
  assert.equal(r?.viaAlias, true);
  assert.equal(retiredIn('live', retired, aliases), undefined);
  assert.equal(retiredIn('okdup', retired, aliases), undefined);
  assert.equal(retiredIn('nowhere', retired, aliases), undefined);
  assert.equal(retiredIn('toString', retired, aliases), undefined);
});

test('the retired notice says retired and why, on the part', () => {
  const part = { id: 'U1', type: 'opamp', p: { modelId: 'dup', model: 'OPGONE' } };
  const d = retiredNotice(part, 'dup', retired.gone, true);
  assert.equal(d.code, W_MODEL_RETIRED);
  assert.deepEqual(d.parts, ['U1']);
  assert.match(d.message, /retired: OPGONE \(opamp, Acme\) was retired from the model catalog: Runs \(works\), but the output never leaves the rail\./);
  assert.match(d.message, /duplicate of a catalog entry that was retired/);
  // the fix does not send the user to a file only a source checkout has: it says the reason above is the explanation
  assert.match(d.fix, /Assign model/);
  assert.match(d.fix, /an install does not carry that file/);
  assert.doesNotMatch(d.fix, /are listed in library\/broken\/index\.csv\.$/);
  assert.match(retiredSentence({ mpn: 'X', kind: '', maker: '', reason: '' }), /X was retired from the model catalog: it does not run in BetterSPICE\./);
});

test('the generic-fallback notice names the device and the vendor model', () => {
  const part = { id: 'U2', type: 'opamp', p: { modelId: 'abc', model: 'LM358' } };
  const d = genericNotice(part, nounOf('opamp', 'Op-amp'));
  assert.equal(d.code, W_LIVE_GENERIC);
  assert.equal(d.message, 'U2: the live view uses a generic op-amp. Simulate uses the vendor model LM358.');
  assert.equal(nounOf('npn', 'NPN transistor'), 'NPN transistor');
  assert.equal(nounOf('diode', 'Diode'), 'diode');
  const s = noticeSummary([d, retiredNotice(part, 'x', retired.gone, false)]);
  assert.deepEqual([s.generic, s.retired], [['U2'], ['U2']]);
});
