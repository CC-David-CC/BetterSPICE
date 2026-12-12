// File > Generate report: the section list, what the session has run, and the options the builder is given.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const o = await import('../src/panels/report/options.ts');

test('sections are in page order with the ids the Rust builder takes', () => {
  assert.deepEqual(o.REPORT_SECTIONS.map(s => s.id), ['summary', 'parts', 'tran', 'ac', 'dc', 'step', 'tol', 'spectrum', 'derate', 'diagnostics', 'appendix']);
});

test('a transient result also makes the spectrum available', () => {
  assert.deepEqual(o.sessionRan(['tran']), ['tran', 'fft']);
  assert.deepEqual(o.sessionRan(['ac', 'tol', 'op']), ['ac', 'tol']);
  assert.deepEqual(o.sessionRan([]), []);
});

test('selected sections without a result are listed, unselected ones are not', () => {
  const c = { sections: ['summary', 'ac', 'tol'], runMissing: false };
  assert.deepEqual(o.missingSections(c, ['ac']).map(s => s.id), ['tol']);
  assert.deepEqual(o.missingSections({ sections: ['summary', 'parts'], runMissing: false }, []).map(s => s.id), []);
});

test('options: all sections are left out of the call, a pick is sent in page order', () => {
  const all = o.reportOptions(o.defaultChoice(), ['tran'], 'dark');
  assert.equal(all.sections, undefined);
  assert.equal(all.theme, 'dark');
  assert.deepEqual(all.ran, ['tran']);
  const some = o.reportOptions({ sections: ['tol', 'summary'], runMissing: true }, [], 'light', { fftWindow: 'blackman' });
  assert.deepEqual(some.sections, ['summary', 'tol']);
  assert.equal(some.runMissing, true);
  assert.equal(some.fftWindow, 'blackman');
});

test('the reference is cut to a few points and NaN becomes null', () => {
  const x = Float64Array.from({ length: 5000 }, (_, i) => i / 5000);
  const v = Float64Array.from(x, (t, i) => (i === 10 ? NaN : Math.sin(t * 6)));
  const r = o.referenceJson({ kind: 'tran', label: 'Transient 20 ms', x, series: [{ name: 'V out', values: v }], bode: [] }, 100);
  assert.equal(r.x.length, 100);
  assert.equal(r.series[0].values.length, 100);
  assert.equal(r.x[0], 0);
  assert.ok(Math.abs(r.x[99] - 4999 / 5000) < 1e-12, 'the last point is kept');
  const ac = o.referenceJson({ kind: 'ac', label: 'AC', x: [1, 10, 100], series: [], bode: [{ name: 'V out', magDb: [0, -1, -20] }] });
  assert.deepEqual(ac.series[0].values, [0, -1, -20]);
  assert.equal(o.referenceJson(null), undefined);
  assert.equal(o.referenceJson({ kind: 'tran', label: '', x: [0], series: [{ name: 'a', values: [1] }], bode: [] }), undefined);
});

test('the summary line says what happens to a section with no result', () => {
  const c = { sections: ['summary', 'tol'], runMissing: false };
  assert.match(o.choiceSummary(c, []), /Tolerance have no result yet/);
  assert.match(o.choiceSummary({ ...c, runMissing: true }, []), /Tolerance will be run/);
  assert.equal(o.choiceSummary({ sections: [], runMissing: false }, []), 'Tick at least one section.');
  assert.equal(o.choiceSummary({ sections: ['summary'], runMissing: false }, []), '1 of 11 sections.');
});

test('a plain browser can only carry out the sections of the short report, and says so', () => {
  assert.deepEqual(o.BROWSER_SECTIONS, ['parts', 'tran', 'diagnostics']);
  const all = o.defaultChoice();
  assert.deepEqual(o.choiceFor(all, true), all);
  assert.deepEqual(o.choiceFor(all, false).sections, ['parts', 'tran', 'diagnostics']);
  assert.deepEqual(o.choiceFor({ sections: ['summary', 'tol', 'tran'], runMissing: true }, false), { sections: ['tran'], runMissing: false });
  assert.deepEqual(o.choiceFor({ sections: ['summary', 'tol'], runMissing: false }, false).sections, []);
  assert.match(o.choiceSummary(all, [], false), /^3 of 3 sections\. The other sections need the desktop app/);
  assert.equal(o.choiceSummary({ sections: ['summary'], runMissing: false }, [], false), 'Tick at least one section.');
  assert.equal(o.choiceSummary({ sections: ['summary'], runMissing: false }, []), '1 of 11 sections.');
});

test('the report takes the look chosen in the dialog, else the app theme', async () => {
  const o = await import('../src/panels/report/options.ts');
  const ch = o.defaultChoice();
  assert.equal(o.reportOptions(ch, [], 'dark').theme, 'dark');
  assert.equal(o.reportOptions({ ...ch, look: 'light' }, [], 'dark').theme, 'light');
  assert.equal(o.choiceFor({ ...ch, look: 'light' }, false).look, 'light');
});
