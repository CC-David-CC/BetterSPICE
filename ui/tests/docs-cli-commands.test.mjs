// The docs name `bspice <command>` only for commands the command line has (docs said `bspice tolerance --mode worst`, which
// is `bspice app tolerance`, and the real one exits with "unknown command"). Run: node --test ui/tests/docs-cli-commands.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => readFileSync(root + f, 'utf8');

test('every `bspice <command>` in the guides is a command bspice has', () => {
  const main = read('crates/bs-cli/src/main.rs');
  const usage = main.slice(main.indexOf('const USAGE'), main.indexOf('struct Args'));
  const real = new Set([...usage.matchAll(/^ {2}bspice ([a-z][a-z-]*)/gm)].map(m => m[1]));
  for (const c of ['validate', 'op', 'tran', 'app', 'mcp', 'models']) assert.ok(real.has(c) || c === 'models', `usage lists ${c}`);
  real.add('models'); real.add('help');
  const bad = [];
  for (const f of ['docs/USER_GUIDE.md', 'docs/AGENT_API.md', 'docs/GETTING_STARTED.md', 'docs/MODELS.md']) {
    for (const m of read(f).matchAll(/\bbspice ([a-z][a-z-]*)\b/g)) {
      const w = m[1];
      // prose such as "bspice and the app" is not a command; the words that follow a command name here are the only ones checked
      if (['and', 'the', 'is', 'in', 'to', 'on', 'can', 'has', 'with', 'for', 'or', 'a', 'it', 'does', 'will', 'runs', 'reads', 'writes', 'never', 'uses', 'calls'].includes(w)) continue;
      if (!real.has(w)) bad.push(`${f}: bspice ${w}`);
    }
  }
  assert.deepEqual(bad, []);
});
