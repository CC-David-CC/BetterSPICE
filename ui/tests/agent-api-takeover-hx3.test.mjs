// Bug hunt HX3 round 2: docs/AGENT_API.md lists the error codes agents see. -32001 was documented only as "not
// authenticated", but the window also answers -32001 when the user pressed Take over. The code stays (agents rely on
// it); the doc names both and how to tell them apart (data.reason "took_over", data.retry_s), and the window sends that data.
// Run: node --test ui/tests/agent-api-takeover-hx3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bridge = fs.readFileSync(path.join(root, 'ui', 'src', 'agent', 'bridge.ts'), 'utf8');
const doc = fs.readFileSync(path.join(root, 'docs', 'AGENT_API.md'), 'utf8');

test('the Take over refusal uses -32001 with data.reason took_over and data.retry_s', () => {
  const m = /user took over: [^`]*`, data: \{ reason: 'took_over', retry_s: secs \} \}/.exec(bridge);
  assert.ok(m, 'bridge.ts took-over error');
  const line = bridge.slice(bridge.lastIndexOf('\n', m.index), m.index);
  assert.match(line, /code: -32001/);
});

test('the Errors section documents both meanings of -32001 and how to tell them apart', () => {
  const errs = doc.slice(doc.indexOf('## Errors'), doc.indexOf('\n## ', doc.indexOf('## Errors') + 5));
  const i = errs.indexOf('`-32001`');
  assert.ok(i >= 0);
  const item = errs.slice(i, errs.indexOf('`-32002`'));
  assert.match(item, /not authenticated/);
  assert.match(item, /Take over/);
  assert.match(item, /user took over:/);
  assert.match(item, /"reason": "took_over"/);
  assert.match(item, /retry_s/);
});
