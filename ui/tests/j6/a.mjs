// J6 group A: the node tests of this group's ports (see ../js-fallback-j6.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsEngine, wasm, noWasm, P, doc, example, jsRun, wasmRun, at, worstAt, assertClose, rising, falling, since, withSet, VT } from './harness.mjs';

test('harness: a divider in both engines', { skip: noWasm }, () => {
  const d = doc('div', 1e-6, [P('V1', 'vdc', [[0, 0], [0, 10]], { v: 5 }), P('R1', 'res', [[0, 0], [4, 0]], { r: 1000 }), P('R2', 'res', [[4, 0], [4, 10]], { r: 1000 }), P('G1', 'gnd', [[0, 10]])], [[0, 10, 4, 10]], [['A', [4, 0]]]);
  const j = jsRun(d, 1e-4, ['A'], [['R1', 0]]), w = wasmRun(d, 1e-4, ['A'], [['R1', 0]]);
  assertClose(j.rows, w.rows, ['A', 'I(R1)'], 1e-12);
  assert.ok(Math.abs(at(j.rows, 5e-5) - 2.5) < 1e-12);
});
