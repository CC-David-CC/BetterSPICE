// HX4-12: value text read as ngspice reads it, the table shared with crates/bs-engine/tests/value_text.rs
// (value-text-table.json: ngspice-47's reading of every text as a resistor, capacitor and inductor value and as any other
// parameter). ngspice reads RKM ("4k7" = 4.7 k) on R, C and L lines only. The engine read "4k7" on a resistor as 4 k.
// Run: node --test ui/tests/value-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const F = await import('../src/engine/format.ts');
const table = JSON.parse(readFileSync(new URL('./value-text-table.json', import.meta.url), 'utf8'));
const COLS = [['res', 'res', 'r'], ['cap', 'cap', 'c'], ['ind', 'ind', 'l'], ['other', 'vdc', 'v']];
const close = (a, b) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const want = (row, col) => ((row.refused ?? []).includes(col) ? null : row[col]);

test('the table covers every scale letter, R, units, signs, exponents, mil and junk', () => {
  const texts = table.rows.map(r => r.text);
  assert.ok(texts.length >= 30);
  for (const t of ['4k7', '2R2', 'R5', '1m7', '1M7', '1meg5', '2u2', '4µ7', '4n7', '3p3', '1f5', '1g5', '1t5', '2mil5', '4k7Ohm', '2V5', '10kOhm', '4.7k', '-4k7', '1e3', '1E-3', '4.7e3', '4k7k', 'k7', 'abc', '2..2'])
    assert.ok(texts.includes(t), t);
});

test('engineValue (the schematic, Inspector, Measurements and the JS fallback engine) reads every text as ngspice', () => {
  const bad = [];
  for (const row of table.rows) for (const [col, kind, key] of COLS) {
    const w = want(row, col), x = F.engineValue(row.text, kind, key);
    const ok = w === null ? !isFinite(x) : close(x, w);
    if (!ok) bad.push(`${JSON.stringify(row.text)} as ${col}: ngspice ${w}, ours ${x}`);
  }
  assert.deepEqual(bad, []);
});

test('partNum, the parameter read of the JS fallback engine (j1 num), gives the same with the part type and key', () => {
  for (const row of table.rows) for (const [col, kind, key] of COLS) {
    const w = want(row, col), x = F.partNum(row.text, NaN, kind, key);
    assert.ok(w === null ? Number.isNaN(x) : close(x, w), `${row.text} as ${col}: ${x} vs ${w}`);
  }
});

// The Inspector's typed input (parseEng) stores numbers, never text, and reads RKM in every field. Its documented
// differences from text stored in a file: "M" is mega when typed (milli in SPICE text), and it refuses some junk that
// ngspice reads as its first number. Every other text must give ngspice's resistor / capacitor value.
const TYPED_MEGA = /M(?![eE][gG])/; // an upper-case M that is not "MEG"
const TYPED_REFUSES = new Set(['1.5k7', '2V5', '4k7.5', 'R5', '-R5', '4F7', '4H7', '4k7e3', '2mil5', '3x3', '2..2', '1.2.3']);
test('parseEng (typed values) agrees with the resistor and capacitor columns, apart from typed M = mega and refused junk', () => {
  const bad = [];
  for (const row of table.rows) {
    const t = row.text, x = F.parseEng(t);
    if (TYPED_MEGA.test(t)) { if (/^\d+(\.\d+)?M$/.test(t)) assert.ok(close(x, Number(t.slice(0, -1)) * 1e6), t); continue; }
    if (TYPED_REFUSES.has(t)) { if (isFinite(x)) bad.push(`${t}: typed input should refuse, gives ${x}`); continue; }
    // f is femto in a typed value and in a capacitor value (a resistor line ignores it)
    const w = /f/i.test(t) ? row.cap : row.res;
    if (w === null ? isFinite(x) : !close(x, w)) bad.push(`${JSON.stringify(t)}: ngspice ${w}, typed ${x}`);
  }
  assert.deepEqual(bad, []);
});
