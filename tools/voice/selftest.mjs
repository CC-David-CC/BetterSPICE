// Self test of the app text rules (TX) of tools/voice/lint.mjs and of the `text` area of tools/voice/check.mjs.
//
// One planted bad string per rule must be found, on the surface the rule names, and every good string must pass. Run it
// against a lint without the TX rules and every planted string is missed, so the self test fails on a lint that has no
// rules (a planted string that passes is not a test). The last part plants the same strings in a small UI and Rust
// source tree and runs them through the text inventory (tools/text/inventory.mjs) and check.mjs, so a rule that is in
// lint.mjs but not wired to the surfaces also fails.
//   node tools/voice/selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as lint from './lint.mjs';
import * as check from './check.mjs';

const rules = lint.TX_RULES ?? [];
const lintTx = lint.lintTx;
let checks = 0, failed = 0;
const ok = (pass, what, why = '') => {
  checks++;
  if (pass) console.log(`ok   ${what}`);
  else { failed++; console.log(`FAIL ${what}${why ? ` (${why})` : ''}`); }
};
const ids = (surface, text, side = 'ui') => (lintTx ? lintTx(surface, text, { side }).map(h => h.id) : []);
const noHits = (surface, text, side = 'ui') => ids(surface, text, side).length === 0;
const got = (id, surface, bad) => ids(surface, bad).includes(id);

/* ---------------------------------------------------------------- one planted bad string per rule */

const CASES = [
  // rule 3: no chatty openers or apologies (TX2)
  ['TX2', 3, 'error', 'Sorry, the run failed.', 'Run failed.'],
  ['TX2', 3, 'toast', 'Saved successfully.', 'Saved.'],
  ['TX2', 3, 'body', "Let's run it again.", 'Run it again.'],
  // rule 4: hedge once or not at all, in an error, toast, banner or fix (TX3)
  ['TX3', 4, 'toast', 'The run may take 2 s.', 'The run takes 2 s.'],
  ['TX3', 4, 'error', 'Perhaps the net has no ground.', 'The net has no ground.'],
  ['TX3', 4, 'diag-fix', 'The result may be less accurate.', 'The result is less accurate.'],
  // rule 6: three words at most on a button or a menu row (TX5)
  ['TX5', 6, 'button', 'Currents on the voltage chart (right axis)', 'Hide trace'],
  ['TX5', 6, 'menu', 'Reset to the defaults', 'Reset'],
  // rule 7: a tooltip is two short sentences and under 120 characters (TX6)
  ['TX6', 7, 'tooltip', 'Click to open. Then pick a trace. It shows the value. It fits the axis.', 'Click to show the trace.'],
  ['TX6', 7, 'tooltip', 'Click to show the trace and then drag the axis to fit every picked signal of the run and all of its measurements in view and in place now', 'Click to show the trace.'],
  // rule 8: a toast is one sentence and 100 characters at most (TX6)
  ['TX6', 8, 'toast', 'Sit balanced. Simulate > Always kick oscillators turns it off.', 'Oscillators get a kick at start.'],
  ['TX6', 8, 'toast', 'Oscillators that sit balanced get the kick from now on and Simulate > Always kick oscillators turns it off again', 'Oscillators get a kick at start.'],
  // rule 13: the Analysis view, and net not node (TX10)
  ['TX10', 13, 'toast', 'Make the Analysis pane larger.', 'Make the Analysis view larger.'],
  ['TX10', 13, 'heading', 'Analysis window', 'Analysis view'],
  ['TX10', 13, 'label', 'Output node', 'Output net'],
  ['TX10', 13, 'error', 'The {x} analysis needs an output node: name the output net in the setup, for example OUT.', 'The {x} analysis needs an output net: name it in the setup, for example OUT.'],
  // rule 14: no "got", no "was not" in a message (TX11)
  ['TX11', 14, 'error', 'The number of runs must be between 1 and {x}, got {x}.', 'Runs must be 1 to {x}. You set {x}.'],
  ['TX11', 14, 'diag-message', 'Sheet {x} was not loaded: the circuit reads more than {x} sheet files.', 'Sheet {x} did not load.'],
  ['TX11', 14, 'toast', 'The file were not found.', 'The file was missing.'],
  // rule 15: a placeholder carries the unit the message has (TX12)
  ['TX12', 15, 'diag-message', 'Set the time to {x} and the stop to {x} V.', 'Set the time to {x} s and the stop to {x} V.'],
  ['TX12', 15, 'error', 'The range is {x} to {x} V.', 'The range is {x} V to {x} V.'],
];

for (const [id, rule, surface, bad, good] of CASES) {
  ok(rules.some(r => r.id === id && r.rule === rule), `${id} (rule ${rule}) is in TX_RULES`);
  ok(got(id, surface, bad), `${id} on a ${surface} finds "${bad}"`);
  ok(noHits(surface, good), `${id} leaves "${good}" alone`);
}

/* ---------------------------------------------------------------- good text of the other surfaces, and the surface filter */

for (const [surface, text] of [
  ['toast', 'Saved.'],
  ['toast', 'The run stopped at 10 s.'],
  ['tooltip', 'Click to show or hide. Shift or Ctrl click picks several.'],
  ['button', 'Run'],
  ['menu', 'Always kick oscillators'],
  ['error', 'AC start must be above 0 and below the stop frequency. You set {x} to {x}.'],
  ['diag-message', 'Held at 0 V by gmin (1e-12 S).'],
  ['diag-message', 'The unit is 1.2 V to 3.3 V over 0 s to 10 s.'],
]) ok(noHits(surface, text), `no TX hit on a ${surface}: "${text}"`);

// a hedge outside an error, toast, banner or fix is not TX3; four words on a body are not TX5; two tooltip sentences are fine
ok(!ids('body', 'The run may take 2 s.').includes('TX3'), 'a hedge in the body is not TX3');
ok(!ids('body', 'Currents on the voltage chart (right axis)').includes('TX5'), 'long body text is not TX5');
ok(noHits('tooltip', 'Click to show. Pick several.'), 'two tooltip sentences are fine');
ok(ids('label', 'Output node').includes('TX10'), 'a label is the UI surface for TX10');
ok(noHits('diag-message', 'Connect the node, or add a resistor.', 'rust'), 'TX10 does not rename a Rust engine message');
ok(noHits('label', 'Switch node'), 'the technical "switch node" stays');
ok(noHits('label', 'Stiff node'), 'the technical "stiff node" stays');

/* ---------------------------------------------------------------- planted in a source tree: the extractor and the surfaces */

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'bspice-tx-selftest-'));
try {
  const src = path.join(fixture, 'ui', 'src');
  const crates = path.join(fixture, 'crates');
  fs.mkdirSync(path.join(src, 'shell'), { recursive: true });
  fs.mkdirSync(path.join(crates, 'bs-x', 'src'), { recursive: true });
  fs.writeFileSync(path.join(src, 'shell', 'Planted.tsx'), `
import { showToast } from '@/state/ui';
const n = 3;
export function Planted() {
  showToast(\`Sorry, the run may take \${n} s.\`);
  return (
    <div class="panel">
      <button>Currents on the voltage chart (right axis)</button>
      <button title="Click to show the trace. Then pick another. It stays.">Trace</button>
      <button title="Make the Analysis pane larger.">Size</button>
      <label>Output node</label>
    </div>
  );
}
`);
  fs.writeFileSync(path.join(crates, 'bs-x', 'src', 'lib.rs'), `
fn build(n: usize) -> Vec<Diag> {
    vec![
        Diag::error(codes::E_LOAD, format!("Sheet {} was not loaded.", n), "Connect the node, or add a resistor."),
        Diag::error(codes::E_UNIT, format!("Set the time to {} and the stop to {} V.", n, n), "Fix it."),
    ]
}
`);
  if (typeof check.textHits !== 'function') {
    ok(false, 'check.mjs has the text area (textHits)');
  } else {
    let hits = [];
    try { hits = check.textHits({ src, crates }); } catch (e) { ok(false, 'the text area runs the text inventory', e.message); }
    const found = id => hits.filter(h => h.id === id);
    for (const id of ['TX2', 'TX3', 'TX5', 'TX6', 'TX10', 'TX11', 'TX12']) {
      ok(found(id).length > 0, `the planted source tree reports ${id}`, 'not reached through the inventory');
    }
    ok(found('TX2').every(h => h.surface === 'toast'), 'TX2 reached the toast surface');
    ok(found('TX5').every(h => h.surface === 'button'), 'TX5 reached the button surface');
    ok(found('TX6').every(h => h.surface === 'tooltip'), 'TX6 reached the tooltip surface');
    ok(!found('TX10').some(h => h.side === 'rust'), 'TX10 did not reach the Rust message');
    ok(found('TX12').length === 1, 'the two placeholders with one unit give one TX12 hit', `${found('TX12').length} hit(s)`);
  }
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}

console.log(failed ? `FAIL: ${failed} of ${checks} check(s)` : `PASS: ${checks} check(s)`);
process.exit(failed ? 1 : 0);
