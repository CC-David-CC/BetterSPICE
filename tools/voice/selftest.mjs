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
  ['TX10', 13, 'error', 'The {x} analysis needs an output node: name the output net in the setup, for example OUT.', 'The {x} analysis needs an output net: name it in the setup.'],
  // rule 14: no "got", no "was not" in a message (TX11)
  ['TX11', 14, 'error', 'The number of runs must be between 1 and {x}, got {x}.', 'Runs must be 1 to {x}. You set {x}.'],
  ['TX11', 14, 'diag-message', 'Sheet {x} was not loaded: the circuit reads more than {x} sheet files.', 'Sheet {x} did not load.'],
  ['TX11', 14, 'toast', 'The file were not found.', 'The file was missing.'],
  // rule 15: a placeholder carries the unit the message has (TX12)
  ['TX12', 15, 'diag-message', 'Set the time to {x} and the stop to {x} V.', 'Set the time to {x} s and the stop to {x} V.'],
  ['TX12', 15, 'error', 'The range is {x} to {x} V.', 'The range is {x} V to {x} V.'],
  // rule 16: no text in brackets (TX13)
  ['TX13', 16, 'hint', 'The datasheet chart of on-resistance (the drain resistance coefficients).', 'The datasheet chart of on-resistance over temperature.'],
  ['TX13', 16, 'toast', '{x} can no longer be written (it was moved or deleted).', '{x} was moved or deleted.'],
  ['TX13', 16, 'body', 'Drag a trace here (for example V(OUT)) to give it a pane.', 'Drag a trace here to give it a pane.'],
  ['TX13', 16, 'diag-fix', 'Put {x} back in the circuit (Inspector, Simulation: In circuit).', 'Put {x} back in the circuit in the Inspector.'],
  // rule 17: no e.g. or for example (TX14)
  ['TX14', 17, 'body', 'The output of the transfer function, e.g. OUT.', 'The output net of the transfer function.'],
  ['TX14', 17, 'diag-fix', 'Set the temperature in degrees Celsius, for example 25.', 'Set the temperature in degrees Celsius.'],
  // rule 18: no semicolons (TX15)
  ['TX15', 18, 'error', 'No signal named {x} in the last run; signals: {x}.', 'No signal named {x} in the last run.'],
  ['TX15', 18, 'diag-fix', 'Restart the simulation; report it if it happens again.', 'Restart the simulation.'],
  // rule 19: at most 2 sentences and 140 characters (TX16)
  ['TX16', 19, 'hint', 'How far below V+ the inputs can go before the gain falls. The gain falls past it. A part with an input range of V+ - 1.5 V has 1.5 V here.', 'How far below V+ the inputs can go. Empty: rail-to-rail.'],
  ['TX16', 19, 'diag-message', 'The time step shrank below what the solver can use, because a near-instant edge or an ideal source on a gate leaves it nothing to work with at all.', 'The time step is too small. Usually a near-instant edge or an ideal source on a gate.'],
  // rule 20: no over-explaining (TX17)
  ['TX17', 20, 'body', 'Turn it off so that the run is faster.', 'Turn it off for a faster run.'],
  ['TX17', 20, 'prose', 'You can turn it off in Help.', 'Turn it off in Help.'],
  ['TX17', 20, 'body', 'Default 0.3 for slow fuses, 0 otherwise.', 'Default 0.3 for slow fuses.'],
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

// rules 16 to 20: what stays
for (const [surface, text, what] of [
  ['body', 'Run the transient (F5) to see it.', 'a key in brackets'],
  ['tooltip', 'Plot it on its own axis (Ctrl+Shift+P).', 'a chord in brackets'],
  ['diag-message', 'Held at 0 V by gmin (1e-12 S).', 'a figure with its unit in brackets'],
  ['body', 'Relax the tolerance (reltol) for this run.', 'one term in brackets'],
  ['body', 'Plot V(OUT, REF) against the input.', 'notation glued to a name'],
  ['hint', 'Write each net voltage on the schematic (View > Operating point).', 'a menu path in brackets'],
  ['label', 'Efficiency (class D)', 'a label (not a TX13 surface)'],
  ['prose', 'Efficiency (class D)', 'a name under 4 words'],
  ['body', 'Datasheet phase margin at unity gain, no load. Below 90° the amp can ring. Empty: 90°.', 'a short Empty note after 2 sentences'],
  ['body', 'Links made in this browser. Each is kept for a year. A deleted link stops working.', '3 short sentences within 120 characters'],
  ['prose', 'uniform vec4 uClip; uniform float uH; void main() { o = vec4(1.0); }', 'shader code'],
  ['body', 'Choose what the part simulates as before you go on.', '"as before you" is not "as before"'],
]) ok(noHits(surface, text), `rules 16 to 20 leave ${what} alone: "${text}"`);
// a tour step (ui/src/tutorial) has 3 sentences and 220 characters
const tourStep = 'Parts and models live here. Click a tile, then click the sheet to place it. The key beside a category picks up its main part, and My parts holds your own.';
ok(lintTx('body', tourStep, { where: 'ui/src/tutorial/steps-full.ts' }).length === 0, 'a tour step of 3 sentences and 160 characters passes');
ok(lintTx('body', tourStep, { where: 'ui/src/panels/x.ts' }).some(h => h.id === 'TX16'), 'the same text outside the tour is TX16');
// the example circuits may stay long and explanatory (owner, 11 Dec)
const exampleText = 'A 1 kHz square wave goes in and a sine comes out (the band-pass keeps only the fundamental); for example the 3rd harmonic is 40 dB down, so that you can see the filter work.';
ok(lintTx('body', exampleText, { where: 'ui/src/panels/examples/Examples.tsx' }).every(h => !/^TX1[3-7]$/.test(h.id)), 'the Examples dialog is exempt from rules 16 to 20');
ok(lintTx('body', exampleText, { where: 'examples/filters/mfb.bsc' }).every(h => !/^TX1[3-7]$/.test(h.id)), 'an example circuit description is exempt from rules 16 to 20');
ok(['TX13', 'TX14', 'TX15', 'TX16', 'TX17'].every(id => lintTx('body', exampleText, { where: 'ui/src/panels/x.tsx' }).some(h => h.id === id)), 'the same text elsewhere hits rules 16 to 20');
ok(!ids('label', 'Text in (brackets here) and e.g. this; you can').some(id => /^TX1[3-7]$/.test(id)), 'rules 16 to 20 do not read labels');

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
        Diag::error(codes::E_PATH, format!("Net {} has no path to ground at all, and a net without one has no defined voltage in the operating point or in any later transient run of the circuit.", n), "Add a resistor so that the net has a path (e.g. 1 MOhm to ground); then run it again."),
    ]
}
`);
  if (typeof check.textHits !== 'function') {
    ok(false, 'check.mjs has the text area (textHits)');
  } else {
    let hits = [];
    try { hits = check.textHits({ src, crates }); } catch (e) { ok(false, 'the text area runs the text inventory', e.message); }
    const found = id => hits.filter(h => h.id === id);
    for (const id of ['TX2', 'TX3', 'TX5', 'TX6', 'TX10', 'TX11', 'TX12', 'TX13', 'TX14', 'TX15', 'TX16', 'TX17']) {
      ok(found(id).length > 0, `the planted source tree reports ${id}`, 'not reached through the inventory');
    }
    ok(found('TX2').every(h => h.surface === 'toast'), 'TX2 reached the toast surface');
    ok(found('TX5').every(h => h.surface === 'button'), 'TX5 reached the button surface');
    ok(found('TX6').every(h => h.surface === 'tooltip'), 'TX6 reached the tooltip surface');
    ok(!found('TX10').some(h => h.side === 'rust'), 'TX10 did not reach the Rust message');
    ok(found('TX12').length === 1, 'the two placeholders with one unit give one TX12 hit', `${found('TX12').length} hit(s)`);
    ok(found('TX16').some(h => h.surface === 'diag-message' && h.side === 'rust'), 'TX16 reached the Rust diagnostic message');
    for (const id of ['TX13', 'TX14', 'TX15', 'TX17']) ok(found(id).some(h => h.surface === 'diag-fix'), `${id} reached the Rust diagnostic fix`);
  }
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}

console.log(failed ? `FAIL: ${failed} of ${checks} check(s)` : `PASS: ${checks} check(s)`);
process.exit(failed ? 1 : 0);
