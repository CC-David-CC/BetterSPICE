// The MCP App page's data (ui/src/viewer/mcp/view.ts): where the view sits in a tool result and how a plot becomes
// panes. Run: node --test ui/tests/mcp-app-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payloadOf, panesOf, META_KEY } from '../src/viewer/mcp/view.ts';

const view = { v: 1, tool: 'simulate', circuit: { name: 'rc', parts: [] }, plot: null, values: null };

test('the view is read from _meta, else from structuredContent', () => {
  assert.equal(payloadOf({ _meta: { [META_KEY]: view } }), view);
  assert.equal(payloadOf({ structuredContent: view }), view);
  assert.equal(payloadOf({ content: [{ type: 'text', text: '{}' }] }), null);
  assert.equal(payloadOf({ _meta: { [META_KEY]: { v: 1 } } }), null);
  assert.equal(payloadOf(null), null);
});

test('a plot gets one pane per unit and null is a gap', () => {
  const { x, panes } = panesOf({ analysis: 'tran', xUnit: 's', x: [0, 1, 2], series: [
    { name: 'V(a)', unit: 'V', y: [0, 1, null] }, { name: 'I(R1)', unit: 'A', y: [0, 2, 3] }, { name: 'V(b)', unit: 'V', y: [1, 1, 1] },
  ] });
  assert.deepEqual([...x], [0, 1, 2]);
  assert.deepEqual(panes.map(p => p.yLabel), ['V', 'A']);
  assert.deepEqual(panes[0].series.map(s => s.name), ['V(a)', 'V(b)']);
  assert.ok(Number.isNaN(panes[0].series[0].values[2]));
});
