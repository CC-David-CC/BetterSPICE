// The note tag on the schematic (ui/src/editor/diagtag.ts): white text on the muted colour must read at 4.5:1.
// Run: node --test ui/tests/diagtag.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whiteContrast, noteTagFill, diagTag } from '../src/editor/diagtag.ts';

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

// V6 (1.0.0): the tags say what happened at the part in plain words ("Gear where it rang" read cryptic), and a code with
// several messages gets the tag of the message it carries (W_TRAP_RINGING: re-run with Gear, or not; aids that failed)
test('the canvas tags say what happened, and follow the message they tag', () => {
  assert.equal(diagTag({ code: 'W_TRAP_GEAR', message: 'Trapezoidal ringing detected at 9.97 ns (first in D1): switched to Gear for 4 steps.' }), 'Solver ringing damped');
  assert.equal(diagTag({ code: 'W_TRAP_RINGING', message: "ngspice's trapezoidal integration rang at v(sw) (it reversed at every time step, 40 steps in a row: a numerical artefact, not the circuit), so Simulate ran it again with Gear integration. The result shown is from that run." }), 'Solver ringing, rerun with Gear');
  assert.equal(diagTag({ code: 'W_TRAP_RINGING', message: "ngspice's trapezoidal integration rang at v(sw) (it reversed at every time step, 40 steps in a row): that oscillation is numerical, not the circuit. A Gear re-run failed, so the result shown still has it." }), 'Solver ringing, not the circuit');
  assert.equal(diagTag({ code: 'W_CONVERGENCE_AIDS', message: 'ngspice stopped on the first run (timestep too small), so Simulate ran it again with convergence aids: gmin stepping. The result shown is from that second run.' }), 'Rerun with convergence aids');
  assert.equal(diagTag({ code: 'W_CONVERGENCE_AIDS', message: 'Simulate also ran it again with convergence aids (gmin stepping). ngspice stopped again: timestep too small.' }), 'Failed with convergence aids');
  assert.equal(diagTag({ code: 'W_SAVE_PROBES', message: 'Keep less: only the 3 probed signals were kept' }), 'Only probed signals kept');
  for (const code of ['W_TRAP_GEAR', 'W_TRAP_RINGING', 'W_CONVERGENCE_AIDS', 'W_SAVE_PROBES', 'W_LIVE_GENERIC', 'W_LIVE_SETUP', 'W_CONVERT'])
    assert.ok(diagTag({ code, message: '' }).length <= 32, code + ' fits a canvas badge');
});
