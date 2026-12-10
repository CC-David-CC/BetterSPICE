// File > Export bill of materials: the dialog's helpers (panels/export/bom.ts) turn the JSON of the desktop `bom_build` command
// (the one BOM of crates/bs-cli/src/bom.rs) into columns, the left-out counts and the one warning line. Nothing here builds a BOM.
// Run: node --test ui/tests/export-bom.test.mjs
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { shownColumns, cells, leftOutText, warningOf, bomError, HEAD } = await import('../src/panels/export/bom.ts');

const row = (d, o = {}) => ({ designators: d, quantity: d.length, type: 'res', value: '1 kΩ', partNumber: '', manufacturer: '', package: '', tolerance: '', notes: [], ...o });

test('a column that is empty in every row is hidden', () => {
  const rows = [row(['R1']), row(['U1'], { partNumber: 'LM5116', manufacturer: 'Texas Instruments' })];
  assert.deepEqual(shownColumns(rows).map(i => HEAD[i]), ['Qty', 'Designators', 'Type', 'Value', 'Part number', 'Manufacturer']);
  assert.deepEqual(shownColumns([]), []);
});

test('designators are comma-separated, notes joined with a semicolon', () => {
  const c = cells(row(['C1', 'C2'], { notes: ['a', 'b'] }));
  assert.equal(c[0], '2'); assert.equal(c[1], 'C1, C2'); assert.equal(c[8], 'a; b');
});

test('left-out counts by reason, biggest first', () => {
  const ex = [{ type: 'gnd', quantity: 10, reason: '' }, { type: 'vdc', quantity: 2, reason: '' }, { type: 'vpulse', quantity: 1, reason: '' }];
  assert.equal(leftOutText(ex), '10 grounds, 3 sources');
  assert.equal(leftOutText([{ type: 'gnd', quantity: 1, reason: '' }]), '1 ground');
  assert.equal(leftOutText([]), '');
});

test('one warning line naming the parts with no part chosen, none when all have one', () => {
  assert.equal(warningOf([row(['M2'], { notes: ['no part chosen'] }), row(['M3', 'M4'], { notes: ['no part chosen'] })]), 'M2, M3, M4: no part chosen');
  assert.equal(warningOf([row(['R1'])]), '');
});

test('a rejection reads as its message and fix', () => {
  assert.equal(bomError([{ message: 'Bad sheet.', fix: 'Open it.' }]), 'Bad sheet. Open it.');
  assert.equal(bomError(new Error('x')), 'x');
});
