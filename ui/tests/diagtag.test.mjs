// The note tag on the schematic (ui/src/editor/diagtag.ts): white text on the muted colour must read at 4.5:1.
// Run: node --test ui/tests/diagtag.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whiteContrast, noteTagFill } from '../src/editor/diagtag.ts';

test('white on the dark theme\'s muted grey is 3.5:1, the light theme\'s is fine', () => {
  assert.ok(Math.abs(whiteContrast('#888888') - 3.54) < 0.05, String(whiteContrast('#888888')));
  assert.ok(whiteContrast('#666666') > 5.5);
  assert.equal(whiteContrast('red'), null);
});

test('the note tag fill is darkened until white text reads at 4.5:1, and stays grey', () => {
  const d = noteTagFill('#888888');
  assert.ok(whiteContrast(d) >= 4.5, `${d} ${whiteContrast(d)}`);
  assert.match(d, /^#([0-9a-f]{2})\1\1$/, 'still a neutral grey: ' + d);
  assert.ok(whiteContrast(d) < 6, 'not darkened further than needed: ' + whiteContrast(d));
  // already dark enough: unchanged; unknown format: unchanged
  assert.equal(noteTagFill('#666666'), '#666666');
  assert.equal(noteTagFill('var(--muted)'), 'var(--muted)');
  assert.ok(whiteContrast(noteTagFill('rgb(136, 136, 136)')) >= 4.5);
  assert.ok(whiteContrast(noteTagFill('#aaa')) >= 4.5);
});
